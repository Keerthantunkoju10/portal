const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'portal.db');
let db = null;

function persistDatabase() {
  if (!db) return;
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const binary = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(binary));
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function execute(sql, params = [], autoSave = true) {
  db.run(sql, params);
  const res = db.exec('SELECT last_insert_rowid() AS id');
  const lastId = res.length > 0 && res[0].values.length > 0 ? res[0].values[0][0] : null;
  if (autoSave) {
    persistDatabase();
  }
  return lastId;
}

async function initDatabase() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run('PRAGMA foreign_keys = ON;');

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT UNIQUE NOT NULL,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('team_leader', 'qc_employee')),
      section TEXT DEFAULT '',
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

  seedSampleData();
  persistDatabase();
  return db;
}

function seedSampleData() {
  const existingUsers = queryOne('SELECT COUNT(*) AS cnt FROM users');
  if (existingUsers && existingUsers.cnt > 0) return;

  const leaderPass = bcrypt.hashSync('Leader@123', 10);
  const empPass = bcrypt.hashSync('Employee@123', 10);

  const tl1Id = execute(
    `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ['EMP-101', 'leader1', 'Arun Sharma', leaderPass, 'team_leader', 'North Feeder Zone'],
    false
  );
  const tl2Id = execute(
    `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ['EMP-102', 'leader2', 'Priya Nair', leaderPass, 'team_leader', 'South Industrial Zone'],
    false
  );

  const emp1Id = execute(
    `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ['EMP-201', 'emp1', 'Rahul Verma', empPass, 'qc_employee', 'North Feeder Zone'],
    false
  );
  const emp2Id = execute(
    `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ['EMP-202', 'emp2', 'Sneha Patel', empPass, 'qc_employee', 'South Industrial Zone'],
    false
  );
  const emp3Id = execute(
    `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ['EMP-203', 'emp3', 'Vikram Rao', empPass, 'qc_employee', 'East Urban Circle'],
    false
  );

  const today = new Date().toISOString().slice(0, 10);

  const sampleTasks = [
    {
      section: 'North Feeder Zone',
      dtr_name: 'Sector-4 Substation 250kVA',
      dtr_code: 'DTR-N01-1001',
      allotted_date: today,
      finished_date: today,
      work: 'Complete LT pole tagging, GPS validation, and transformer load check.',
      status: 'Completed',
      poles_dashboard: 42,
      poles_final: 42,
      reason: '',
      rejection_reason: '',
      created_by: tl1Id,
      assignees: [emp1Id],
    },
    {
      section: 'South Industrial Zone',
      dtr_name: 'MIDC Phase-II 500kVA Unit',
      dtr_code: 'DTR-S02-1002',
      allotted_date: today,
      finished_date: today,
      work: 'Industrial feeder pole count verification and earthing check.',
      status: 'Submitted for QC',
      poles_dashboard: 60,
      poles_final: 57,
      reason: '3 poles dismantled during road expansion.',
      rejection_reason: '',
      created_by: tl2Id,
      assignees: [emp2Id, emp3Id],
    },
    {
      section: 'East Urban Circle',
      dtr_name: 'Lakeview Colony 160kVA',
      dtr_code: 'DTR-E03-1003',
      allotted_date: today,
      finished_date: '',
      work: 'Pole-to-pole continuity and meter box sealing inspection.',
      status: 'In Progress',
      poles_dashboard: 32,
      poles_final: 20,
      reason: 'Lanes 1-4 verified; remaining lanes underway.',
      rejection_reason: '',
      created_by: tl1Id,
      assignees: [emp3Id],
    },
    {
      section: 'North Feeder Zone',
      dtr_name: 'Civic Center 250kVA',
      dtr_code: 'DTR-N01-1004',
      allotted_date: today,
      finished_date: '',
      work: 'Full DTR QC inspection and pole count verification.',
      status: 'Assigned',
      poles_dashboard: 35,
      poles_final: 0,
      reason: '',
      rejection_reason: '',
      created_by: tl1Id,
      assignees: [emp1Id],
    },
    {
      section: 'South Industrial Zone',
      dtr_name: 'Textile Park Feeder-B 400kVA',
      dtr_code: 'DTR-S02-1005',
      allotted_date: today,
      finished_date: '',
      work: 'Re-verify pole count along southern boundary wall.',
      status: 'Rejected',
      poles_dashboard: 48,
      poles_final: 44,
      reason: 'Missing photo proof for 4 boundary poles.',
      rejection_reason: 'Please upload site photo proof for poles 45-48 before resubmitting.',
      created_by: tl2Id,
      assignees: [emp2Id],
    },
  ];

  for (const t of sampleTasks) {
    const taskId = execute(
      `INSERT INTO tasks (section, dtr_name, dtr_code, allotted_date, finished_date, work, status, poles_dashboard, poles_final, reason, rejection_reason, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        t.section, t.dtr_name, t.dtr_code, t.allotted_date, t.finished_date,
        t.work, t.status, t.poles_dashboard, t.poles_final, t.reason, t.rejection_reason, t.created_by,
      ],
      false
    );
    for (const uid of t.assignees) {
      execute(
        `INSERT INTO task_assignments (task_id, user_id) VALUES (?, ?)`,
        [taskId, uid],
        false
      );
    }
    execute(
      `INSERT INTO task_logs (task_id, actor_id, action, details) VALUES (?, ?, ?, ?)`,
      [taskId, t.created_by, 'CREATED', `Seeded DTR task ${t.dtr_code} (${t.status}).`],
      false
    );
  }
}

module.exports = {
  initDatabase,
  queryAll,
  queryOne,
  execute,
  persistDatabase,
};
