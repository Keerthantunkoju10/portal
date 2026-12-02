const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'portal.db');

let pgPool = null;
let sqliteDb = null;
let initialized = false;
let initPromise = null;

function isPostgres() {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim());
}

function toPgSql(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function persistSqlite() {
  if (!sqliteDb) return;
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(DB_PATH, Buffer.from(sqliteDb.export()));
}

async function queryAll(sql, params = []) {
  await initDatabase();
  if (isPostgres()) {
    const res = await pgPool.query(toPgSql(sql), params);
    return res.rows;
  }
  const stmt = sqliteDb.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

async function queryOne(sql, params = []) {
  const rows = await queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

async function execute(sql, params = [], autoSave = true) {
  await initDatabase();
  if (isPostgres()) {
    const trimmed = sql.trim();
    const isInsert = /^INSERT\s+INTO/i.test(trimmed);
    const hasReturning = /\bRETURNING\b/i.test(trimmed);
    const finalSql = isInsert && !hasReturning ? `${trimmed} RETURNING id` : trimmed;
    const res = await pgPool.query(toPgSql(finalSql), params);
    if (isInsert && res.rows && res.rows[0]) {
      return res.rows[0].id;
    }
    return null;
  }

  sqliteDb.run(sql, params);
  const res = sqliteDb.exec('SELECT last_insert_rowid() AS id');
  const lastId = res.length > 0 && res[0].values.length > 0 ? res[0].values[0][0] : null;
  if (autoSave) {
    persistSqlite();
  }
  return lastId;
}

async function createSchema() {
  if (isPostgres()) {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        employee_id TEXT UNIQUE NOT NULL,
        username TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('team_leader', 'qc_employee')),
        section TEXT DEFAULT '',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id SERIAL PRIMARY KEY,
        section TEXT NOT NULL,
        dtr_name TEXT NOT NULL,
        dtr_code TEXT UNIQUE NOT NULL,
        allotted_date TEXT NOT NULL,
        finished_date TEXT DEFAULT '',
        work TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Assigned',
        poles_dashboard INTEGER NOT NULL DEFAULT 0,
        poles_final INTEGER NOT NULL DEFAULT 0,
        reason TEXT DEFAULT '',
        rejection_reason TEXT DEFAULT '',
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS task_assignments (
        id SERIAL PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        assigned_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(task_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS task_logs (
        id SERIAL PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        details TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    return;
  }

  sqliteDb.run('PRAGMA foreign_keys = ON;');
  sqliteDb.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT UNIQUE NOT NULL,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('team_leader', 'qc_employee')),
      section TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section TEXT NOT NULL,
      dtr_name TEXT NOT NULL,
      dtr_code TEXT UNIQUE NOT NULL,
      allotted_date TEXT NOT NULL,
      finished_date TEXT DEFAULT '',
      work TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Assigned',
      poles_dashboard INTEGER NOT NULL DEFAULT 0,
      poles_final INTEGER NOT NULL DEFAULT 0,
      reason TEXT DEFAULT '',
      rejection_reason TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS task_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(task_id, user_id),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      actor_id INTEGER,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
    );
  `);
}

async function rawQueryOne(sql, params = []) {
  if (isPostgres()) {
    const res = await pgPool.query(toPgSql(sql), params);
    return res.rows[0] || null;
  }
  const stmt = sqliteDb.prepare(sql);
  stmt.bind(params);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

async function rawInsertUser(empId, username, fullName, password, role, section) {
  const existing = await rawQueryOne('SELECT id FROM users WHERE username = ?', [username]);
  if (existing) return;
  const hash = bcrypt.hashSync(password, 10);
  if (isPostgres()) {
    await pgPool.query(
      `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (username) DO NOTHING`,
      [empId, username, fullName, hash, role, section || '']
    );
  } else {
    sqliteDb.run(
      `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [empId, username, fullName, hash, role, section || '']
    );
  }
}

async function bootstrapUsersFromEnv() {
  // Credentials come strictly from runtime environment variables (never hardcoded in source)
  const leaderUser = (process.env.BOOTSTRAP_LEADER_USERNAME || '').trim();
  const leaderPass = process.env.BOOTSTRAP_LEADER_PASSWORD || '';
  const leaderName = (process.env.BOOTSTRAP_LEADER_NAME || 'Team Leader').trim();
  const leaderSection = (process.env.BOOTSTRAP_LEADER_SECTION || 'North Feeder Zone').trim();

  if (leaderUser && leaderPass) {
    await rawInsertUser('EMP-101', leaderUser, leaderName, leaderPass, 'team_leader', leaderSection);
  }

  const seedJson = (process.env.SEED_USERS_JSON || '').trim();
  if (seedJson) {
    try {
      const list = JSON.parse(seedJson);
      if (Array.isArray(list)) {
        for (const u of list) {
          if (u.username && u.password && u.role) {
            await rawInsertUser(
              u.employee_id || `EMP-${u.username.toUpperCase()}`,
              String(u.username).trim(),
              String(u.full_name || u.username).trim(),
              String(u.password),
              u.role,
              u.section || ''
            );
          }
        }
      }
    } catch (err) {
      console.error('Invalid SEED_USERS_JSON environment variable:', err.message);
    }
  }

  if (!isPostgres()) {
    persistSqlite();
  }
}

async function initDatabase() {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (isPostgres()) {
      const { Pool } = require('pg');
      pgPool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.PG_SSL_DISABLE === 'true' ? false : { rejectUnauthorized: false },
      });
    } else {
      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs();
      if (fs.existsSync(DB_PATH)) {
        sqliteDb = new SQL.Database(fs.readFileSync(DB_PATH));
      } else {
        sqliteDb = new SQL.Database();
      }
    }

    await createSchema();
    await bootstrapUsersFromEnv();
    initialized = true;
  })();

  return initPromise;
}

module.exports = {
  initDatabase,
  queryAll,
  queryOne,
  execute,
  isPostgres,
};
