const crypto = require('crypto');

const VALID_ROLES = new Set(['admin', 'team_leader', 'qc_employee']);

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
  const base = process.env.ADMIN_PASSWORD || process.env.APPS_SCRIPT_SECRET || 'ephemeral-fallback';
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
    isActive: Boolean(row.is_active !== undefined ? row.is_active : row.isActive),
    mustChangePassword: Boolean(row.must_change_password !== undefined ? row.must_change_password : row.mustChangePassword),
    createdAt: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt,
    lastLoginAt: row.last_login_at || row.lastLoginAt || null
  };
}

class CloudUserStore {
  constructor() {
    this.isCloud = true;
    this.scriptUrl = (process.env.GOOGLE_APPS_SCRIPT_URL || '').trim();
    this.secret = (process.env.APPS_SCRIPT_SECRET || '').trim();
  }

  isConfigured() {
    return Boolean(this.scriptUrl && this.secret);
  }

  async callAppsScript(payload) {
    if (!this.isConfigured()) {
      throw new Error('Cloud user DB requires GOOGLE_APPS_SCRIPT_URL and APPS_SCRIPT_SECRET environment variables.');
    }
    const res = await fetch(this.scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, secret: this.secret }),
      redirect: 'follow'
    });
    const text = await res.text();
    let json = {};
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Apps Script returned non-JSON response (HTTP ${res.status}).`);
    }
    if (!json.ok) {
      if (json.error === 'Unknown action') {
        throw new Error('Google Apps Script is running an older Code.gs. Please paste the updated google-apps-script/Code.gs, redeploy a new Web App version, set API_SECRET in Script Properties, and run npm run sync-cloud.');
      }
      throw new Error(json.error || 'Apps Script user store error.');
    }
    return json;
  }

  async loadState() {
    const data = await this.callAppsScript({ action: 'userStoreGet' });
    let users = Array.isArray(data.users) ? data.users : [];
    const logs = Array.isArray(data.logs) ? data.logs : [];
    const passwordAudit = Array.isArray(data.passwordAudit) ? data.passwordAudit : [];

    // Bootstrap Admin from Vercel Environment Variables if cloud store is empty
    if (users.length === 0 && process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
      const now = new Date().toISOString();
      const { salt, hash } = hashPassword(process.env.ADMIN_PASSWORD);
      users = [{
        id: 1,
        name: process.env.ADMIN_USERNAME.trim(),
        email: (process.env.ADMIN_EMAIL || 'admin@company.com').trim().toLowerCase(),
        username: process.env.ADMIN_USERNAME.trim(),
        role: 'admin',
        password_hash: hash,
        password_salt: salt,
        is_active: 1,
        must_change_password: 0,
        created_at: now,
        updated_at: now,
        last_login_at: null
      }];
      await this.saveState({ users, logs, passwordAudit });
    }

    return { users, logs, passwordAudit };
  }

  async saveState({ users, logs, passwordAudit }) {
    const payload = { action: 'userStoreSave' };
    if (users !== undefined) payload.users = users;
    if (logs !== undefined) payload.logs = logs.slice(0, 150);
    if (passwordAudit !== undefined) payload.passwordAudit = passwordAudit.slice(0, 80);
    await this.callAppsScript(payload);
  }

  async findUserById(id) {
    const { users } = await this.loadState();
    return users.find((u) => Number(u.id) === Number(id)) || null;
  }

  findUserInList(users, identifier) {
    const raw = String(identifier || '').trim().toLowerCase();
    if (!raw) return null;
    const found = users.find((u) =>
      String(u.email || '').toLowerCase() === raw ||
      String(u.username || '').toLowerCase() === raw ||
      String(u.name || '').toLowerCase() === raw
    );
    if (found) return found;
    if (raw === 'admin') {
      return users.find((u) => u.role === 'admin' && Boolean(u.is_active)) || null;
    }
    return null;
  }

  async authenticate(identifier, password, expectedRole = null) {
    const state = await this.loadState();
    if (!state.users || state.users.length === 0) {
      return {
        ok: false,
        error: 'Cloud User Database is empty. Run "npm run sync-cloud" locally to push database users to Google Apps Script.'
      };
    }
    const user = this.findUserInList(state.users, identifier);
    if (!user) return { ok: false, error: 'Invalid credentials. User not found.' };
    if (!user.is_active) return { ok: false, error: 'This account has been deactivated by an Administrator.' };
    if (!verifyPassword(password, user.password_salt, user.password_hash)) {
      return { ok: false, error: 'Invalid password. Please check your password and try again.' };
    }
    if (expectedRole && expectedRole !== 'any' && user.role !== expectedRole) {
      const labels = { admin: 'Admin', team_leader: 'Team Leader', qc_employee: 'QC Employee' };
      return {
        ok: false,
        error: `This account is registered as "${labels[user.role] || user.role}". Please select the ${labels[user.role] || user.role} login tab.`
      };
    }

    const now = new Date().toISOString();
    user.last_login_at = now;
    state.logs.unshift({
      id: Date.now(),
      actor_name: user.name,
      actor_email: user.email,
      actor_role: user.role,
      action: 'LOGIN',
      target: user.email,
      details: `Signed in as ${user.role}`,
      created_at: now
    });
    await this.saveState({ users: state.users, logs: state.logs });

    const safe = sanitizeUser(user);
    const token = signToken({
      userId: safe.id,
      name: safe.name,
      email: safe.email,
      username: safe.username,
      role: safe.role
    });
    return { ok: true, user: safe, token };
  }

  async listUsers({ role = null } = {}) {
    const { users } = await this.loadState();
    const filtered = role && VALID_ROLES.has(role) ? users.filter((u) => u.role === role) : users;
    const rank = { admin: 1, team_leader: 2, qc_employee: 3 };
    return [...filtered]
      .sort((a, b) => (rank[a.role] || 9) - (rank[b.role] || 9) || String(a.name).localeCompare(String(b.name)))
      .map(sanitizeUser);
  }

  async listAssignableEmployees() {
    const { users } = await this.loadState();
    return users
      .filter((u) => ['qc_employee', 'team_leader'].includes(u.role) && Boolean(u.is_active))
      .sort((a, b) => (a.role === 'qc_employee' ? -1 : 1) - (b.role === 'qc_employee' ? -1 : 1) || String(a.name).localeCompare(String(b.name)))
      .map((r) => ({ id: r.id, name: r.name, email: r.email, username: r.username, role: r.role }));
  }

  async changePassword({ userId, currentPassword, newPassword, actorName }) {
    if (!newPassword || String(newPassword).length < 4) {
      return { ok: false, error: 'New password must be at least 4 characters long.' };
    }
    const state = await this.loadState();
    const user = state.users.find((u) => Number(u.id) === Number(userId));
    if (!user) return { ok: false, error: 'User account not found.' };
    if (!verifyPassword(currentPassword, user.password_salt, user.password_hash)) {
      return { ok: false, error: 'Current password is incorrect.' };
    }

    const { salt, hash } = hashPassword(newPassword);
    const now = new Date().toISOString();
    user.password_hash = hash;
    user.password_salt = salt;
    user.must_change_password = 0;
    user.updated_at = now;

    state.passwordAudit.unshift({
      id: Date.now(),
      user_id: user.id,
      user_name: user.name,
      user_email: user.email,
      user_role: user.role,
      changed_by: actorName || user.email,
      change_type: 'self_change',
      changed_at: now
    });
    state.logs.unshift({
      id: Date.now(),
      actor_name: user.name,
      actor_email: user.email,
      actor_role: user.role,
      action: 'PASSWORD_CHANGE',
      target: user.email,
      details: 'User updated their account password in database.',
      created_at: now
    });

    await this.saveState(state);
    return { ok: true, user: sanitizeUser(user) };
  }

  async adminResetPassword({ targetUserId, newPassword, adminActor }) {
    if (!newPassword || String(newPassword).length < 4) {
      return { ok: false, error: 'Password must be at least 4 characters long.' };
    }
    const state = await this.loadState();
    const user = state.users.find((u) => Number(u.id) === Number(targetUserId));
    if (!user) return { ok: false, error: 'Target user not found.' };

    const { salt, hash } = hashPassword(newPassword);
    const now = new Date().toISOString();
    user.password_hash = hash;
    user.password_salt = salt;
    user.must_change_password = 1;
    user.updated_at = now;

    state.passwordAudit.unshift({
      id: Date.now(),
      user_id: user.id,
      user_name: user.name,
      user_email: user.email,
      user_role: user.role,
      changed_by: adminActor.email || adminActor.name,
      change_type: 'admin_reset',
      changed_at: now
    });
    state.logs.unshift({
      id: Date.now(),
      actor_name: adminActor.name,
      actor_email: adminActor.email,
      actor_role: adminActor.role,
      action: 'ADMIN_PASSWORD_RESET',
      target: user.email,
      details: `Admin reset password for ${user.name} (${user.email})`,
      created_at: now
    });

    await this.saveState(state);
    return { ok: true, user: sanitizeUser(user) };
  }

  async createUser({ name, email, username, role, password, adminActor }) {
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanRole = String(role || 'qc_employee').trim();
    if (!cleanName || !cleanEmail) return { ok: false, error: 'Name and Email are required.' };
    if (!VALID_ROLES.has(cleanRole)) return { ok: false, error: 'Invalid role specified.' };
    if (!password || String(password).length < 4) return { ok: false, error: 'Initial password must be at least 4 characters.' };

    const cleanUsername = String(username || cleanEmail.split('@')[0]).trim();
    const state = await this.loadState();
    const dup = state.users.find((u) =>
      String(u.email || '').toLowerCase() === cleanEmail ||
      String(u.username || '').toLowerCase() === cleanUsername.toLowerCase()
    );
    if (dup) return { ok: false, error: 'A user with that email or username already exists.' };

    const now = new Date().toISOString();
    const { salt, hash } = hashPassword(password);
    const nextId = state.users.reduce((m, u) => Math.max(m, Number(u.id) || 0), 0) + 1;
    const newUser = {
      id: nextId,
      name: cleanName,
      email: cleanEmail,
      username: cleanUsername,
      role: cleanRole,
      password_hash: hash,
      password_salt: salt,
      is_active: 1,
      must_change_password: 1,
      created_at: now,
      updated_at: now,
      last_login_at: null
    };
    state.users.push(newUser);
    state.passwordAudit.unshift({
      id: Date.now(),
      user_id: newUser.id,
      user_name: newUser.name,
      user_email: newUser.email,
      user_role: newUser.role,
      changed_by: adminActor.email || adminActor.name,
      change_type: 'admin_create',
      changed_at: now
    });
    state.logs.unshift({
      id: Date.now(),
      actor_name: adminActor.name,
      actor_email: adminActor.email,
      actor_role: adminActor.role,
      action: 'CREATE_USER',
      target: cleanEmail,
      details: `Created user ${cleanName} with role ${cleanRole}`,
      created_at: now
    });

    await this.saveState(state);
    return { ok: true, user: sanitizeUser(newUser) };
  }

  async updateUser({ targetUserId, name, email, username, role, isActive, adminActor }) {
    const state = await this.loadState();
    const user = state.users.find((u) => Number(u.id) === Number(targetUserId));
    if (!user) return { ok: false, error: 'User not found.' };

    const nextName = name !== undefined ? String(name).trim() : user.name;
    const nextEmail = email !== undefined ? String(email).trim().toLowerCase() : user.email;
    const nextUsername = username !== undefined ? String(username).trim() : user.username;
    const nextRole = role !== undefined ? String(role).trim() : user.role;
    const nextActive = isActive !== undefined ? (isActive ? 1 : 0) : user.is_active;

    if (!nextName || !nextEmail || !nextUsername) return { ok: false, error: 'Name, email, and username cannot be empty.' };
    if (!VALID_ROLES.has(nextRole)) return { ok: false, error: 'Invalid role.' };

    const dup = state.users.find((u) =>
      Number(u.id) !== Number(user.id) &&
      (String(u.email || '').toLowerCase() === nextEmail || String(u.username || '').toLowerCase() === nextUsername.toLowerCase())
    );
    if (dup) return { ok: false, error: 'Another user already uses that email or username.' };

    const now = new Date().toISOString();
    user.name = nextName;
    user.email = nextEmail;
    user.username = nextUsername;
    user.role = nextRole;
    user.is_active = nextActive;
    user.updated_at = now;

    state.logs.unshift({
      id: Date.now(),
      actor_name: adminActor.name,
      actor_email: adminActor.email,
      actor_role: adminActor.role,
      action: 'UPDATE_USER',
      target: nextEmail,
      details: `Updated ${nextName}: role=${nextRole}, active=${Boolean(nextActive)}`,
      created_at: now
    });

    await this.saveState(state);
    return { ok: true, user: sanitizeUser(user) };
  }

  async deleteUser({ targetUserId, adminActor }) {
    const state = await this.loadState();
    const idx = state.users.findIndex((u) => Number(u.id) === Number(targetUserId));
    if (idx === -1) return { ok: false, error: 'User not found.' };
    const user = state.users[idx];
    if (Number(user.id) === Number(adminActor.userId)) {
      return { ok: false, error: 'You cannot delete your own active Admin account.' };
    }
    state.users.splice(idx, 1);
    state.logs.unshift({
      id: Date.now(),
      actor_name: adminActor.name,
      actor_email: adminActor.email,
      actor_role: adminActor.role,
      action: 'DELETE_USER',
      target: user.email,
      details: `Deleted user ${user.name} (${user.email})`,
      created_at: new Date().toISOString()
    });
    await this.saveState(state);
    return { ok: true };
  }

  async getPasswordAudit(limit = 50) {
    const { passwordAudit } = await this.loadState();
    return passwordAudit.slice(0, Number(limit) || 50);
  }

  async getActivityLogs(limit = 100) {
    const { logs } = await this.loadState();
    return logs.slice(0, Number(limit) || 100);
  }

  async logActivity({ actorName, actorEmail = '', actorRole, action, target = '', details = '' }) {
    const state = await this.loadState();
    state.logs.unshift({
      id: Date.now(),
      actor_name: actorName || 'Unknown',
      actor_email: actorEmail || '',
      actor_role: actorRole || 'unknown',
      action,
      target: target || '',
      details: details || '',
      created_at: new Date().toISOString()
    });
    await this.saveState({ logs: state.logs });
  }

  // In cloud mode, DTR tasks live directly in Google Sheets
  async getAllLocalDtrs() { return []; }
  async upsertLocalDtr() {}
  async markLocalDtrDeleted() {}
  async clearSyncedLocalDtr() {}
  async clearAllLocalDtrs() {}
}

module.exports = {
  CloudUserStore,
  verifyToken,
  signToken,
  hashPassword,
  verifyPassword,
  VALID_ROLES
};
