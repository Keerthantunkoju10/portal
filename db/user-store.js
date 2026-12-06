const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function loadEmployeesSeed() {
  try {
    const seedPath = path.resolve(__dirname, '..', 'data', 'employees-seed.json');
    if (fs.existsSync(seedPath)) {
      return JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    }
  } catch { /* ignore */ }
  try {
    if (process.env.SEED_USERS_JSON) {
      return JSON.parse(process.env.SEED_USERS_JSON);
    }
  } catch { /* ignore */ }
  return [];
}

const EMPLOYEES_SEED = loadEmployeesSeed();

const VALID_ROLES = new Set(['admin', 'team_leader', 'qc_employee']);

function getDatabaseSync() {
  try {
    // Load built-in Node SQLite (Node 22.5+ / 24+ / 26+)
    const sqlite = require('node:sqlite');
    return sqlite.DatabaseSync || null;
  } catch {
    return null;
  }
}

function resolveDbPath() {
  const envPath = (process.env.USER_DB_PATH || '').trim();
  if (envPath) return envPath;

  const projectDataDir = path.resolve(__dirname, '..', 'data');
  try {
    if (!fs.existsSync(projectDataDir)) {
      fs.mkdirSync(projectDataDir, { recursive: true });
    }
    fs.accessSync(projectDataDir, fs.constants.W_OK);
    return path.join(projectDataDir, 'users.db');
  } catch {
    // Fallback for read-only serverless filesystems
    return path.join('/tmp', 'neogeo-gis-users.db');
  }
}

function hashPassword(password, existingSalt = null) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  if (!password || !salt || !expectedHash) return false;
  try {
    const derived = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function getAuthSecret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim()) {
    return process.env.AUTH_SECRET.trim();
  }
  const base = process.env.ADMIN_PASSWORD || 'neogeo-default-secret-key';
  return crypto.createHash('sha256').update(`neogeo-gis-v2:${base}`).digest('hex');
}

function signToken(payload, ttlSeconds = 60 * 60 * 12) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds })).toString('base64url');
  const sig = crypto.createHmac('sha256', getAuthSecret()).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getAuthSecret()).update(`${header}.${body}`).digest('base64url');
  const bufA = Buffer.from(sig);
  const bufB = Buffer.from(expectedSig);
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    username: row.username,
    role: row.role,
    isActive: Boolean(row.is_active),
    mustChangePassword: Boolean(row.must_change_password),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at || null
  };
}

function makeUsernameFromEmail(email, name, existingSet) {
  const local = String(email || '').split('@')[0].trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  let base = local || String(name || 'user').trim().toLowerCase().replace(/[^a-z0-9]+/g, '.');
  if (!base) base = 'user';
  let candidate = base;
  let counter = 1;
  while (existingSet.has(candidate.toLowerCase())) {
    candidate = `${base}${counter++}`;
  }
  existingSet.add(candidate.toLowerCase());
  return candidate;
}

class UserStore {
  constructor() {
    this.db = null;
    this.dbPath = resolveDbPath();
    this.init();
  }

  init() {
    const DatabaseSync = getDatabaseSync();
    if (!DatabaseSync) {
      throw new Error('Built-in node:sqlite is required (Node 22.5+).');
    }

    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        role TEXT NOT NULL CHECK(role IN ('admin', 'team_leader', 'qc_employee')),
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS password_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        changed_by TEXT NOT NULL,
        change_type TEXT NOT NULL,
        changed_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_name TEXT NOT NULL,
        actor_email TEXT,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT,
        details TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dtr_local_store (
        row_key TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        pending_sync INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        updated_by TEXT
      );
    `);

    this.seedInitialUsers();
  }

  seedInitialUsers() {
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get();
    if (countRow && countRow.cnt > 0) return;

    const now = new Date().toISOString();
    const adminNameEnv = (process.env.ADMIN_USERNAME || 'Admin').trim();
    const adminPassEnv = process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('hex');
    const defaultTlPass = process.env.DEFAULT_TL_PASSWORD || crypto.randomBytes(12).toString('hex');
    const defaultQcPass = process.env.DEFAULT_QC_PASSWORD || crypto.randomBytes(12).toString('hex');

    const insertUser = this.db.prepare(`
      INSERT INTO users (name, email, username, role, password_hash, password_salt, is_active, must_change_password, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);
    const insertAudit = this.db.prepare(`
      INSERT INTO password_audit (user_id, changed_by, change_type, changed_at)
      VALUES (?, ?, 'seed', ?)
    `);

    const usedUsernames = new Set();
    let seededAdmin = false;

    for (const emp of EMPLOYEES_SEED) {
      const name = String(emp.name || '').trim();
      const email = String(emp.email || '').trim().toLowerCase();
      if (!name || !email) continue;

      const isEnvAdmin =
        name.toLowerCase() === adminNameEnv.toLowerCase() ||
        email === adminNameEnv.toLowerCase();

      const role = isEnvAdmin ? 'admin' : 'qc_employee';
      const initialPass = isEnvAdmin ? adminPassEnv : defaultQcPass;
      const mustChange = isEnvAdmin ? 0 : 1;
      const username = isEnvAdmin
        ? name
        : makeUsernameFromEmail(email, name, usedUsernames);

      if (isEnvAdmin) {
        usedUsernames.add(username.toLowerCase());
        seededAdmin = true;
      }

      const { salt, hash } = hashPassword(initialPass);
      const res = insertUser.run(name, email, username, role, hash, salt, mustChange, now, now);
      insertAudit.run(res.lastInsertRowid, 'system-seed', now);
    }

    if (!seededAdmin) {
      const { salt, hash } = hashPassword(adminPassEnv);
      const res = insertUser.run(
        adminNameEnv || 'Admin',
        'admin@neogeoinfo.com',
        adminNameEnv || 'admin',
        'admin',
        hash,
        salt,
        0,
        now,
        now
      );
      insertAudit.run(res.lastInsertRowid, 'system-seed', now);
    }

    // Seed a dedicated default Team Leader account if none exists
    const tlExists = this.db.prepare("SELECT id FROM users WHERE role = 'team_leader' LIMIT 1").get();
    if (!tlExists) {
      const { salt, hash } = hashPassword(defaultTlPass);
      const res = insertUser.run(
        'Team Leader',
        'teamleader@neogeoinfo.com',
        'teamleader',
        'team_leader',
        hash,
        salt,
        1,
        now,
        now
      );
      insertAudit.run(res.lastInsertRowid, 'system-seed', now);
    }

    this.logActivity({
      actorName: 'System',
      actorEmail: '',
      actorRole: 'system',
      action: 'SEED_DATABASE',
      target: 'users',
      details: `Seeded ${EMPLOYEES_SEED.length} employees from KSEB Assessment Excel report + Team Leader account.`
    });
  }

  findUserByIdentifier(identifier) {
    const raw = String(identifier || '').trim();
    if (!raw) return null;
    const row = this.db.prepare(`
      SELECT * FROM users
      WHERE LOWER(email) = LOWER(?)
         OR LOWER(username) = LOWER(?)
         OR LOWER(name) = LOWER(?)
      LIMIT 1
    `).get(raw, raw, raw);
    if (row) return row;

    // Allow 'admin' login alias when uniquely resolving the primary admin
    if (raw.toLowerCase() === 'admin') {
      return this.db.prepare("SELECT * FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY id ASC LIMIT 1").get() || null;
    }
    return null;
  }

  findUserById(id) {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)) || null;
  }

  authenticate(identifier, password, expectedRole = null) {
    const user = this.findUserByIdentifier(identifier);
    if (!user) return { ok: false, error: 'Invalid credentials. User not found.' };
    if (!user.is_active) return { ok: false, error: 'This account has been deactivated by an Administrator.' };
    if (!verifyPassword(password, user.password_salt, user.password_hash)) {
      return { ok: false, error: 'Invalid password. Please check your password and try again.' };
    }
    if (expectedRole && expectedRole !== 'any' && user.role !== expectedRole) {
      const labels = {
        admin: 'Admin',
        team_leader: 'Team Leader',
        qc_employee: 'QC Employee'
      };
      return {
        ok: false,
        error: `This account is registered as "${labels[user.role] || user.role}". Please select the ${labels[user.role] || user.role} login tab.`
      };
    }

    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, user.id);
    this.logActivity({
      actorName: user.name,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'LOGIN',
      target: user.email,
      details: `Signed in as ${user.role}`
    });

    const refreshed = this.findUserById(user.id);
    const safe = sanitizeUser(refreshed);
    const token = signToken({
      userId: safe.id,
      name: safe.name,
      email: safe.email,
      username: safe.username,
      role: safe.role
    });
    return { ok: true, user: safe, token };
  }

  listUsers({ role = null } = {}) {
    let rows;
    if (role && VALID_ROLES.has(role)) {
      rows = this.db.prepare('SELECT * FROM users WHERE role = ? ORDER BY name ASC').all(role);
    } else {
      rows = this.db.prepare("SELECT * FROM users ORDER BY CASE role WHEN 'admin' THEN 1 WHEN 'team_leader' THEN 2 ELSE 3 END, name ASC").all();
    }
    return rows.map(sanitizeUser);
  }

  listAssignableEmployees() {
    const rows = this.db.prepare(`
      SELECT id, name, email, username, role, is_active
      FROM users
      WHERE role IN ('qc_employee', 'team_leader') AND is_active = 1
      ORDER BY CASE role WHEN 'qc_employee' THEN 1 ELSE 2 END, name ASC
    `).all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      username: r.username,
      role: r.role
    }));
  }

  changePassword({ userId, currentPassword, newPassword, actorName }) {
    if (!newPassword || String(newPassword).length < 4) {
      return { ok: false, error: 'New password must be at least 4 characters long.' };
    }
    const user = this.findUserById(userId);
    if (!user) return { ok: false, error: 'User account not found.' };

    if (!verifyPassword(currentPassword, user.password_salt, user.password_hash)) {
      return { ok: false, error: 'Current password is incorrect.' };
    }

    const { salt, hash } = hashPassword(newPassword);
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE users
      SET password_hash = ?, password_salt = ?, must_change_password = 0, updated_at = ?
      WHERE id = ?
    `).run(hash, salt, now, user.id);

    this.db.prepare(`
      INSERT INTO password_audit (user_id, changed_by, change_type, changed_at)
      VALUES (?, ?, 'self_change', ?)
    `).run(user.id, actorName || user.email, now);

    this.logActivity({
      actorName: user.name,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'PASSWORD_CHANGE',
      target: user.email,
      details: 'User updated their account password in database.'
    });

    return { ok: true, user: sanitizeUser(this.findUserById(user.id)) };
  }

  adminResetPassword({ targetUserId, newPassword, adminActor }) {
    if (!newPassword || String(newPassword).length < 4) {
      return { ok: false, error: 'Password must be at least 4 characters long.' };
    }
    const user = this.findUserById(targetUserId);
    if (!user) return { ok: false, error: 'Target user not found.' };

    const { salt, hash } = hashPassword(newPassword);
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE users
      SET password_hash = ?, password_salt = ?, must_change_password = 1, updated_at = ?
      WHERE id = ?
    `).run(hash, salt, now, user.id);

    this.db.prepare(`
      INSERT INTO password_audit (user_id, changed_by, change_type, changed_at)
      VALUES (?, ?, 'admin_reset', ?)
    `).run(user.id, adminActor.email || adminActor.name, now);

    this.logActivity({
      actorName: adminActor.name,
      actorEmail: adminActor.email,
      actorRole: adminActor.role,
      action: 'ADMIN_PASSWORD_RESET',
      target: user.email,
      details: `Admin reset password for ${user.name} (${user.email})`
    });

    return { ok: true, user: sanitizeUser(this.findUserById(user.id)) };
  }

  createUser({ name, email, username, role, password, adminActor }) {
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanRole = String(role || 'qc_employee').trim();
    if (!cleanName || !cleanEmail) return { ok: false, error: 'Name and Email are required.' };
    if (!VALID_ROLES.has(cleanRole)) return { ok: false, error: 'Invalid role specified.' };
    if (!password || String(password).length < 4) return { ok: false, error: 'Initial password must be at least 4 characters.' };

    const cleanUsername = String(username || cleanEmail.split('@')[0]).trim();
    const dup = this.db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)').get(cleanEmail, cleanUsername);
    if (dup) return { ok: false, error: 'A user with that email or username already exists.' };

    const now = new Date().toISOString();
    const { salt, hash } = hashPassword(password);
    const res = this.db.prepare(`
      INSERT INTO users (name, email, username, role, password_hash, password_salt, is_active, must_change_password, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
    `).run(cleanName, cleanEmail, cleanUsername, cleanRole, hash, salt, now, now);

    this.db.prepare(`
      INSERT INTO password_audit (user_id, changed_by, change_type, changed_at)
      VALUES (?, ?, 'admin_create', ?)
    `).run(res.lastInsertRowid, adminActor.email || adminActor.name, now);

    this.logActivity({
      actorName: adminActor.name,
      actorEmail: adminActor.email,
      actorRole: adminActor.role,
      action: 'CREATE_USER',
      target: cleanEmail,
      details: `Created user ${cleanName} with role ${cleanRole}`
    });

    return { ok: true, user: sanitizeUser(this.findUserById(res.lastInsertRowid)) };
  }

  updateUser({ targetUserId, name, email, username, role, isActive, adminActor }) {
    const user = this.findUserById(targetUserId);
    if (!user) return { ok: false, error: 'User not found.' };

    const nextName = name !== undefined ? String(name).trim() : user.name;
    const nextEmail = email !== undefined ? String(email).trim().toLowerCase() : user.email;
    const nextUsername = username !== undefined ? String(username).trim() : user.username;
    const nextRole = role !== undefined ? String(role).trim() : user.role;
    const nextActive = isActive !== undefined ? (isActive ? 1 : 0) : user.is_active;

    if (!nextName || !nextEmail || !nextUsername) {
      return { ok: false, error: 'Name, email, and username cannot be empty.' };
    }
    if (!VALID_ROLES.has(nextRole)) {
      return { ok: false, error: 'Invalid role.' };
    }

    const dup = this.db.prepare(`
      SELECT id FROM users
      WHERE (LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)) AND id != ?
    `).get(nextEmail, nextUsername, user.id);
    if (dup) return { ok: false, error: 'Another user already uses that email or username.' };

    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE users
      SET name = ?, email = ?, username = ?, role = ?, is_active = ?, updated_at = ?
      WHERE id = ?
    `).run(nextName, nextEmail, nextUsername, nextRole, nextActive, now, user.id);

    this.logActivity({
      actorName: adminActor.name,
      actorEmail: adminActor.email,
      actorRole: adminActor.role,
      action: 'UPDATE_USER',
      target: nextEmail,
      details: `Updated ${nextName}: role=${nextRole}, active=${Boolean(nextActive)}`
    });

    return { ok: true, user: sanitizeUser(this.findUserById(user.id)) };
  }

  deleteUser({ targetUserId, adminActor }) {
    const user = this.findUserById(targetUserId);
    if (!user) return { ok: false, error: 'User not found.' };
    if (Number(user.id) === Number(adminActor.userId)) {
      return { ok: false, error: 'You cannot delete your own active Admin account.' };
    }
    this.db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    this.logActivity({
      actorName: adminActor.name,
      actorEmail: adminActor.email,
      actorRole: adminActor.role,
      action: 'DELETE_USER',
      target: user.email,
      details: `Deleted user ${user.name} (${user.email})`
    });
    return { ok: true };
  }

  getPasswordAudit(limit = 50) {
    return this.db.prepare(`
      SELECT pa.id, pa.user_id, u.name AS user_name, u.email AS user_email, u.role AS user_role,
             pa.changed_by, pa.change_type, pa.changed_at
      FROM password_audit pa
      JOIN users u ON u.id = pa.user_id
      ORDER BY pa.id DESC
      LIMIT ?
    `).all(Number(limit) || 50);
  }

  logActivity({ actorName, actorEmail = '', actorRole, action, target = '', details = '' }) {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO activity_logs (actor_name, actor_email, actor_role, action, target, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(actorName || 'Unknown', actorEmail || '', actorRole || 'unknown', action, target || '', details || '', now);
  }

  getActivityLogs(limit = 100) {
    return this.db.prepare(`
      SELECT id, actor_name, actor_email, actor_role, action, target, details, created_at
      FROM activity_logs
      ORDER BY id DESC
      LIMIT ?
    `).all(Number(limit) || 100);
  }

  // Local DTR store methods (multi-user shared local persistence when Apps Script write-back is not yet configured)
  upsertLocalDtr(record, actorName, pendingSync = true) {
    const key = String(record.row);
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO dtr_local_store (row_key, data_json, deleted, pending_sync, updated_at, updated_by)
      VALUES (?, ?, 0, ?, ?, ?)
      ON CONFLICT(row_key) DO UPDATE SET
        data_json = excluded.data_json,
        deleted = 0,
        pending_sync = excluded.pending_sync,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
    `).run(key, JSON.stringify(record), pendingSync ? 1 : 0, now, actorName || 'system');
  }

  markLocalDtrDeleted(rowKey, actorName) {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO dtr_local_store (row_key, data_json, deleted, pending_sync, updated_at, updated_by)
      VALUES (?, '{}', 1, 1, ?, ?)
      ON CONFLICT(row_key) DO UPDATE SET
        deleted = 1,
        pending_sync = 1,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
    `).run(String(rowKey), now, actorName || 'system');
  }

  clearSyncedLocalDtr(rowKey) {
    this.db.prepare('DELETE FROM dtr_local_store WHERE row_key = ?').run(String(rowKey));
  }

  clearAllLocalDtrs() {
    this.db.prepare('DELETE FROM dtr_local_store').run();
  }

  getAllLocalDtrs() {
    const rows = this.db.prepare('SELECT row_key, data_json, deleted, pending_sync, updated_at, updated_by FROM dtr_local_store').all();
    return rows.map((r) => {
      let data = {};
      try { data = JSON.parse(r.data_json); } catch { /* ignore */ }
      return {
        rowKey: r.row_key,
        data,
        deleted: Boolean(r.deleted),
        pendingSync: Boolean(r.pending_sync),
        updatedAt: r.updated_at,
        updatedBy: r.updated_by
      };
    });
  }
}

let singletonStore = null;

function getUserStore() {
  if (!singletonStore) {
    singletonStore = new UserStore();
  }
  return singletonStore;
}

module.exports = {
  getUserStore,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  VALID_ROLES
};
