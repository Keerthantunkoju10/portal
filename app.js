const crypto = require('crypto');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { initDatabase, queryAll, queryOne, execute } = require('./database');

const app = express();

const VALID_STATUSES = [
  'Not Started',
  'Assigned',
  'In Progress',
  'Pending',
  'Submitted for QC',
  'QC Verification',
  'Completed',
  'Rejected',
  'On Hold',
];

const COOKIE_NAME = 'dtr_auth_token';
let devFallbackSecret = null;

function getJwtSecret() {
  const envSecret = (process.env.JWT_SECRET || '').trim();
  if (envSecret) return envSecret;

  const isProd = process.env.NODE_ENV === 'production' || process.env.NETLIFY === 'true';
  if (isProd) {
    throw new Error('JWT_SECRET environment variable must be configured in production.');
  }
  if (!devFallbackSecret) {
    devFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return devFallbackSecret;
}

function isSecureCookie(req) {
  return (
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NETLIFY === 'true' ||
    process.env.NODE_ENV === 'production'
  );
}

// Normalize Netlify Function path so routes always resolve under /api/*
app.use((req, _res, next) => {
  if (req.url.startsWith('/.netlify/functions/api')) {
    req.url = req.url.replace(/^\/\.netlify\/functions\/api/, '') || '/';
    if (!req.url.startsWith('/api')) {
      req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
    }
  }
  next();
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure database is initialized before handling API requests
app.use('/api', async (_req, res, next) => {
  try {
    await initDatabase();
    return next();
  } catch (err) {
    console.error('Database initialization failed:', err);
    return res.status(500).json({ error: 'Database connection error.' });
  }
});

// Auth & Role Middlewares
async function requireAuth(req, res, next) {
  try {
    const token = req.cookies && req.cookies[COOKIE_NAME];
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const payload = jwt.verify(token, getJwtSecret());
    const user = await queryOne(
      `SELECT id, employee_id, username, full_name, role, section, is_active FROM users WHERE id = ?`,
      [payload.sub]
    );
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Account inactive or invalid session.' });
    }
    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }
}

function requireTeamLeader(req, res, next) {
  return requireAuth(req, res, () => {
    if (req.user.role !== 'team_leader') {
      return res.status(403).json({ error: 'Only Team Leaders can perform this action.' });
    }
    return next();
  });
}

async function hydrateTasks(taskRows) {
  if (!taskRows.length) return [];
  const taskIds = taskRows.map((t) => t.id);
  const placeholders = taskIds.map(() => '?').join(',');
  const assignments = await queryAll(
    `SELECT ta.task_id, u.id AS user_id, u.employee_id, u.username, u.full_name, u.section
     FROM task_assignments ta
     JOIN users u ON u.id = ta.user_id
     WHERE ta.task_id IN (${placeholders})
     ORDER BY u.full_name`,
    taskIds
  );

  const assignMap = {};
  for (const row of assignments) {
    if (!assignMap[row.task_id]) assignMap[row.task_id] = [];
    assignMap[row.task_id].push({
      id: row.user_id,
      employee_id: row.employee_id,
      username: row.username,
      full_name: row.full_name,
      section: row.section,
    });
  }

  return taskRows.map((t) => {
    const diff = (t.poles_dashboard || 0) - (t.poles_final || 0);
    const diffPct =
      t.poles_dashboard > 0
        ? Number(((Math.abs(diff) / t.poles_dashboard) * 100).toFixed(2))
        : t.poles_final > 0
          ? 100
          : 0;
    return {
      ...t,
      employees: assignMap[t.id] || [],
      pole_difference: diff,
      pole_difference_pct: diffPct,
      has_pole_discrepancy: diff !== 0,
    };
  });
}

async function getScopedTaskRows(user) {
  if (user.role === 'team_leader') {
    return queryAll(
      `SELECT t.*, c.full_name AS created_by_name
       FROM tasks t
       LEFT JOIN users c ON c.id = t.created_by
       ORDER BY t.allotted_date DESC, t.id DESC`
    );
  }
  return queryAll(
    `SELECT DISTINCT t.*, c.full_name AS created_by_name
     FROM tasks t
     JOIN task_assignments ta ON ta.task_id = t.id
     LEFT JOIN users c ON c.id = t.created_by
     WHERE ta.user_id = ?
     ORDER BY t.allotted_date DESC, t.id DESC`,
    [user.id]
  );
}

async function isEmployeeAssigned(taskId, userId) {
  const row = await queryOne(
    `SELECT id FROM task_assignments WHERE task_id = ? AND user_id = ?`,
    [taskId, userId]
  );
  return Boolean(row);
}

async function logTaskActivity(taskId, actorId, action, details) {
  await execute(
    `INSERT INTO task_logs (task_id, actor_id, action, details) VALUES (?, ?, ?, ?)`,
    [taskId, actorId, action, details]
  );
}

// ---------------------------------------------------------------------------
// Auth Routes
// ---------------------------------------------------------------------------

app.post('/api/login', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const user = await queryOne(`SELECT * FROM users WHERE username = ?`, [username]);
    if (!user || !user.is_active || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const token = jwt.sign(
      { sub: user.id, role: user.role },
      getJwtSecret(),
      { expiresIn: '8h' }
    );

    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: isSecureCookie(req),
      sameSite: 'lax',
      path: '/',
      maxAge: 8 * 60 * 60 * 1000,
    });

    return res.json({
      user: {
        id: user.id,
        employee_id: user.employee_id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
        section: user.section,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Authentication service error.' });
  }
});

app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: isSecureCookie(req),
    sameSite: 'lax',
    path: '/',
  });
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ---------------------------------------------------------------------------
// Employee Management (Team Leader manages QC Employees; never exposes passwords)
// ---------------------------------------------------------------------------

app.get('/api/employees', requireAuth, async (req, res) => {
  const includeAll = req.query.all === '1' && req.user.role === 'team_leader';
  const employees = await queryAll(
    includeAll
      ? `SELECT id, employee_id, username, full_name, role, section, is_active, created_at
         FROM users
         ORDER BY role, employee_id`
      : `SELECT id, employee_id, username, full_name, role, section, is_active
         FROM users
         WHERE role = 'qc_employee' AND is_active = ?
         ORDER BY employee_id`,
    includeAll ? [] : [true]
  );
  res.json({ employees });
});

app.post('/api/employees', requireTeamLeader, async (req, res) => {
  const {
    employee_id = '',
    username = '',
    full_name = '',
    password = '',
    role = 'qc_employee',
    section = '',
  } = req.body;

  const cleanEmpId = String(employee_id).trim().toUpperCase();
  const cleanUser = String(username).trim();
  const cleanName = String(full_name).trim();
  const cleanPass = String(password);
  const cleanRole = role === 'team_leader' ? 'team_leader' : 'qc_employee';

  if (!cleanEmpId || !cleanUser || !cleanName || cleanPass.length < 8) {
    return res.status(400).json({
      error: 'Employee ID, Username, Full Name, and a Password (min 8 chars) are required.',
    });
  }

  const existing = await queryOne(
    `SELECT id FROM users WHERE username = ? OR employee_id = ?`,
    [cleanUser, cleanEmpId]
  );
  if (existing) {
    return res.status(409).json({ error: 'Username or Employee ID already exists.' });
  }

  const hash = bcrypt.hashSync(cleanPass, 10);
  const id = await execute(
    `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [cleanEmpId, cleanUser, cleanName, hash, cleanRole, String(section).trim()]
  );

  const created = await queryOne(
    `SELECT id, employee_id, username, full_name, role, section, is_active FROM users WHERE id = ?`,
    [id]
  );
  return res.status(201).json({ employee: created });
});

app.patch('/api/employees/:id/toggle', requireTeamLeader, async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  }
  const target = await queryOne(`SELECT id, is_active FROM users WHERE id = ?`, [targetId]);
  if (!target) return res.status(404).json({ error: 'User not found.' });

  const nextState = !target.is_active;
  await execute(`UPDATE users SET is_active = ? WHERE id = ?`, [nextState, targetId]);
  return res.json({ ok: true, is_active: nextState });
});

// ---------------------------------------------------------------------------
// Dashboard Metrics
// ---------------------------------------------------------------------------

app.get('/api/dashboard', requireAuth, async (req, res) => {
  const rows = await getScopedTaskRows(req.user);
  const summary = {
    total: rows.length,
    not_started: 0,
    assigned: 0,
    in_progress: 0,
    pending: 0,
    submitted_qc: 0,
    completed: 0,
    rejected: 0,
    on_hold: 0,
    dashboard_poles: 0,
    final_poles: 0,
    pole_difference: 0,
  };

  for (const r of rows) {
    summary.dashboard_poles += Number(r.poles_dashboard || 0);
    summary.final_poles += Number(r.poles_final || 0);
    if (r.status === 'Not Started') summary.not_started += 1;
    else if (r.status === 'Assigned') summary.assigned += 1;
    else if (r.status === 'In Progress') summary.in_progress += 1;
    else if (r.status === 'Pending') summary.pending += 1;
    else if (r.status === 'Submitted for QC' || r.status === 'QC Verification') summary.submitted_qc += 1;
    else if (r.status === 'Completed') summary.completed += 1;
    else if (r.status === 'Rejected') summary.rejected += 1;
    else if (r.status === 'On Hold') summary.on_hold += 1;
  }
  summary.pole_difference = summary.dashboard_poles - summary.final_poles;

  res.json({ summary });
});

// ---------------------------------------------------------------------------
// Task Routes
// ---------------------------------------------------------------------------

app.get('/api/tasks', requireAuth, async (req, res) => {
  const { q = '', status = '', section = '' } = req.query;
  let tasks = await hydrateTasks(await getScopedTaskRows(req.user));

  const search = String(q).trim().toLowerCase();
  if (search) {
    tasks = tasks.filter(
      (t) =>
        t.dtr_code.toLowerCase().includes(search) ||
        t.dtr_name.toLowerCase().includes(search) ||
        t.work.toLowerCase().includes(search)
    );
  }
  if (status) tasks = tasks.filter((t) => t.status === status);
  if (section) tasks = tasks.filter((t) => t.section === section);
  res.json({ tasks });
});

app.get('/api/tasks/:id', requireAuth, async (req, res) => {
  const taskId = Number(req.params.id);
  const task = await queryOne(
    `SELECT t.*, c.full_name AS created_by_name
     FROM tasks t
     LEFT JOIN users c ON c.id = t.created_by
     WHERE t.id = ?`,
    [taskId]
  );
  if (!task) return res.status(404).json({ error: 'Task not found.' });

  if (req.user.role !== 'team_leader' && !(await isEmployeeAssigned(taskId, req.user.id))) {
    return res.status(403).json({ error: 'Access denied to this task.' });
  }

  const [hydrated] = await hydrateTasks([task]);
  const logs = await queryAll(
    `SELECT l.*, u.full_name AS actor_name, u.role AS actor_role
     FROM task_logs l
     LEFT JOIN users u ON u.id = l.actor_id
     WHERE l.task_id = ?
     ORDER BY l.id DESC`,
    [taskId]
  );
  res.json({ task: hydrated, logs });
});

app.post('/api/tasks', requireTeamLeader, async (req, res) => {
  const {
    section = '',
    dtr_name = '',
    dtr_code = '',
    allotted_date = '',
    finished_date = '',
    work = '',
    status = 'Assigned',
    employee_ids = [],
    poles_dashboard = 0,
    poles_final = 0,
    reason = '',
  } = req.body;

  const cleanSection = String(section).trim();
  const cleanName = String(dtr_name).trim();
  const cleanCode = String(dtr_code).trim().toUpperCase();
  const cleanWork = String(work).trim();
  const cleanReason = String(reason).trim();
  const dashPoles = Number(poles_dashboard || 0);
  const finalPoles = Number(poles_final || 0);

  if (!cleanSection || !cleanName || !cleanCode || !allotted_date || !cleanWork) {
    return res.status(400).json({ error: 'SECTION, DTR NAME, DTR CODE, ALLOTED DATE, and WORK are required.' });
  }
  if (!VALID_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Invalid status selected.' });
  }
  if (dashPoles < 0 || finalPoles < 0 || !Number.isInteger(dashPoles) || !Number.isInteger(finalPoles)) {
    return res.status(400).json({ error: 'Pole counts must be non-negative integers.' });
  }
  if (finished_date && finished_date < allotted_date) {
    return res.status(400).json({ error: 'FINISHED DATE cannot be earlier than ALLOTED DATE.' });
  }
  if (dashPoles !== finalPoles && !cleanReason) {
    return res.status(400).json({ error: 'REASON is required when Dashboard and Final pole counts differ.' });
  }

  const existing = await queryOne(`SELECT id FROM tasks WHERE UPPER(dtr_code) = ?`, [cleanCode]);
  if (existing) {
    return res.status(409).json({ error: `DTR CODE "${cleanCode}" already exists.` });
  }

  const empIds = Array.isArray(employee_ids) ? employee_ids.map(Number).filter(Boolean) : [];
  if (status === 'Assigned' && empIds.length === 0) {
    return res.status(400).json({ error: 'Select at least one QC Employee when status is Assigned.' });
  }

  const taskId = await execute(
    `INSERT INTO tasks (section, dtr_name, dtr_code, allotted_date, finished_date, work, status, poles_dashboard, poles_final, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      cleanSection,
      cleanName,
      cleanCode,
      allotted_date,
      finished_date || '',
      cleanWork,
      status,
      dashPoles,
      finalPoles,
      cleanReason,
      req.user.id,
    ]
  );

  for (const uid of empIds) {
    await execute(
      `INSERT INTO task_assignments (task_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING`,
      [taskId, uid]
    );
  }
  await logTaskActivity(taskId, req.user.id, 'CREATED', `Assigned task ${cleanCode} (${status}) to ${empIds.length} employee(s).`);

  const created = (await hydrateTasks([await queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])]))[0];
  res.status(201).json({ task: created });
});

app.put('/api/tasks/:id', requireTeamLeader, async (req, res) => {
  const taskId = Number(req.params.id);
  const current = await queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId]);
  if (!current) return res.status(404).json({ error: 'Task not found.' });

  const {
    section = current.section,
    dtr_name = current.dtr_name,
    dtr_code = current.dtr_code,
    allotted_date = current.allotted_date,
    finished_date = current.finished_date,
    work = current.work,
    status = current.status,
    employee_ids,
    poles_dashboard = current.poles_dashboard,
    poles_final = current.poles_final,
    reason = current.reason,
  } = req.body;

  const cleanCode = String(dtr_code).trim().toUpperCase();
  const dashPoles = Number(poles_dashboard || 0);
  const finalPoles = Number(poles_final || 0);

  if (dashPoles < 0 || finalPoles < 0) {
    return res.status(400).json({ error: 'Pole counts cannot be negative.' });
  }
  if (dashPoles !== finalPoles && !String(reason || '').trim()) {
    return res.status(400).json({ error: 'REASON is required when pole counts differ.' });
  }
  const dup = await queryOne(`SELECT id FROM tasks WHERE UPPER(dtr_code) = ? AND id != ?`, [cleanCode, taskId]);
  if (dup) {
    return res.status(409).json({ error: `DTR CODE "${cleanCode}" is already used.` });
  }

  await execute(
    `UPDATE tasks
     SET section = ?, dtr_name = ?, dtr_code = ?, allotted_date = ?, finished_date = ?,
         work = ?, status = ?, poles_dashboard = ?, poles_final = ?, reason = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [
      String(section).trim(),
      String(dtr_name).trim(),
      cleanCode,
      allotted_date,
      finished_date || '',
      String(work).trim(),
      status,
      dashPoles,
      finalPoles,
      String(reason || '').trim(),
      taskId,
    ]
  );

  if (Array.isArray(employee_ids)) {
    await execute(`DELETE FROM task_assignments WHERE task_id = ?`, [taskId]);
    for (const uid of employee_ids.map(Number).filter(Boolean)) {
      await execute(
        `INSERT INTO task_assignments (task_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING`,
        [taskId, uid]
      );
    }
  }

  await logTaskActivity(taskId, req.user.id, 'UPDATED', `Team Leader updated task (${status}).`);
  const updated = (await hydrateTasks([await queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])]))[0];
  res.json({ task: updated });
});

app.delete('/api/tasks/:id', requireTeamLeader, async (req, res) => {
  const taskId = Number(req.params.id);
  const existing = await queryOne(`SELECT id FROM tasks WHERE id = ?`, [taskId]);
  if (!existing) return res.status(404).json({ error: 'Task not found.' });
  await execute(`DELETE FROM tasks WHERE id = ?`, [taskId]);
  res.json({ ok: true });
});

app.patch('/api/tasks/:id/progress', requireAuth, async (req, res) => {
  const taskId = Number(req.params.id);
  const current = await queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId]);
  if (!current) return res.status(404).json({ error: 'Task not found.' });

  if (req.user.role !== 'team_leader' && !(await isEmployeeAssigned(taskId, req.user.id))) {
    return res.status(403).json({ error: 'You cannot update tasks assigned to other employees.' });
  }
  if (current.status === 'Completed' && req.user.role !== 'team_leader') {
    return res.status(400).json({ error: 'Completed tasks cannot be modified.' });
  }

  const allowedEmpStatuses = ['Assigned', 'In Progress', 'Pending', 'On Hold', 'Submitted for QC'];
  const nextStatus = String(req.body.status || current.status);
  if (req.user.role === 'qc_employee' && !allowedEmpStatuses.includes(nextStatus)) {
    return res.status(400).json({ error: 'QC Employees cannot directly set this status.' });
  }

  const finishedDate = String(req.body.finished_date ?? current.finished_date ?? '').trim();
  const dashPoles = Number(req.body.poles_dashboard ?? current.poles_dashboard ?? 0);
  const finalPoles = Number(req.body.poles_final ?? current.poles_final ?? 0);
  const work = String(req.body.work ?? current.work).trim();
  const reason = String(req.body.reason ?? current.reason ?? '').trim();

  if (dashPoles < 0 || finalPoles < 0 || !Number.isInteger(dashPoles) || !Number.isInteger(finalPoles)) {
    return res.status(400).json({ error: 'Pole counts must be non-negative integers.' });
  }
  if (finishedDate && finishedDate < current.allotted_date) {
    return res.status(400).json({ error: 'FINISHED DATE cannot be earlier than ALLOTED DATE.' });
  }
  if (nextStatus === 'Submitted for QC' && !finishedDate) {
    return res.status(400).json({ error: 'FINISHED DATE is required when submitting for QC.' });
  }
  if (dashPoles !== finalPoles && !reason) {
    return res.status(400).json({ error: 'REASON is required when Dashboard and Final pole counts differ.' });
  }
  if ((nextStatus === 'Pending' || nextStatus === 'On Hold') && !reason) {
    return res.status(400).json({ error: `REASON is required when marking a task ${nextStatus}.` });
  }

  await execute(
    `UPDATE tasks
     SET status = ?, finished_date = ?, work = ?, poles_dashboard = ?, poles_final = ?, reason = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [nextStatus, finishedDate, work, dashPoles, finalPoles, reason, taskId]
  );

  await logTaskActivity(
    taskId,
    req.user.id,
    nextStatus === 'Submitted for QC' ? 'SUBMITTED_QC' : 'PROGRESS_UPDATED',
    `Status: ${nextStatus} | Dashboard Poles: ${dashPoles}, Final Poles: ${finalPoles}`
  );

  const updated = (await hydrateTasks([await queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])]))[0];
  res.json({ task: updated });
});

app.post('/api/tasks/:id/verify', requireTeamLeader, async (req, res) => {
  const taskId = Number(req.params.id);
  const current = await queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId]);
  if (!current) return res.status(404).json({ error: 'Task not found.' });

  const decision = String(req.body.decision || '').toUpperCase();
  const rejectionReason = String(req.body.rejection_reason || '').trim();

  if (decision === 'APPROVE') {
    const finDate = current.finished_date || new Date().toISOString().slice(0, 10);
    await execute(
      `UPDATE tasks SET status = 'Completed', finished_date = ?, rejection_reason = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [finDate, taskId]
    );
    await logTaskActivity(taskId, req.user.id, 'APPROVED', 'Team Leader approved task and marked Completed.');
  } else if (decision === 'REJECT') {
    if (!rejectionReason) {
      return res.status(400).json({ error: 'Rejection reason is mandatory when rejecting a task.' });
    }
    await execute(
      `UPDATE tasks SET status = 'Rejected', rejection_reason = ?, reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [rejectionReason, rejectionReason, taskId]
    );
    await logTaskActivity(taskId, req.user.id, 'REJECTED', `Rejected by Team Leader: ${rejectionReason}`);
  } else {
    return res.status(400).json({ error: 'Decision must be APPROVE or REJECT.' });
  }

  const updated = (await hydrateTasks([await queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])]))[0];
  res.json({ task: updated });
});

module.exports = app;
