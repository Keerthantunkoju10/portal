const path = require('path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { initDatabase, queryAll, queryOne, execute, persistDatabase } = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'dtr-qc-portal-dev-secret-change-me';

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

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    name: 'dtr_portal_sid',
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 8 * 60 * 60 * 1000, // 8 hours
    },
  })
);
app.use(express.static(path.join(__dirname, 'public')));

// Auth & Role Middlewares
function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  return next();
}

function requireTeamLeader(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.session.user.role !== 'team_leader') {
    return res.status(403).json({ error: 'Only Team Leaders can perform this action.' });
  }
  return next();
}

function hydrateTasks(taskRows) {
  if (!taskRows.length) return [];
  const taskIds = taskRows.map((t) => t.id);
  const placeholders = taskIds.map(() => '?').join(',');
  const assignments = queryAll(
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

function getScopedTaskRows(user) {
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

function isEmployeeAssigned(taskId, userId) {
  const row = queryOne(
    `SELECT id FROM task_assignments WHERE task_id = ? AND user_id = ?`,
    [taskId, userId]
  );
  return Boolean(row);
}

function logTaskActivity(taskId, actorId, action, details) {
  execute(
    `INSERT INTO task_logs (task_id, actor_id, action, details) VALUES (?, ?, ?, ?)`,
    [taskId, actorId, action, details]
  );
}

// ---------------------------------------------------------------------------
// Auth Routes
// ---------------------------------------------------------------------------

app.post('/api/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  const user = queryOne(`SELECT * FROM users WHERE username = ?`, [username]);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  req.session.user = {
    id: user.id,
    employee_id: user.employee_id,
    username: user.username,
    full_name: user.full_name,
    role: user.role,
    section: user.section,
  };
  return res.json({ user: req.session.user });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('dtr_portal_sid');
    res.json({ ok: true });
  });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.session.user });
});

app.get('/api/employees', requireAuth, (req, res) => {
  const employees = queryAll(
    `SELECT id, employee_id, username, full_name, role, section
     FROM users
     WHERE role = 'qc_employee'
     ORDER BY employee_id`
  );
  res.json({ employees });
});

// ---------------------------------------------------------------------------
// Dashboard Metrics
// ---------------------------------------------------------------------------

app.get('/api/dashboard', requireAuth, (req, res) => {
  const rows = getScopedTaskRows(req.session.user);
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

app.get('/api/tasks', requireAuth, (req, res) => {
  const { q = '', status = '', section = '' } = req.query;
  let tasks = hydrateTasks(getScopedTaskRows(req.session.user));

  const search = String(q).trim().toLowerCase();
  if (search) {
    tasks = tasks.filter(
      (t) =>
        t.dtr_code.toLowerCase().includes(search) ||
        t.dtr_name.toLowerCase().includes(search) ||
        t.work.toLowerCase().includes(search)
    );
  }
  if (status) {
    tasks = tasks.filter((t) => t.status === status);
  }
  if (section) {
    tasks = tasks.filter((t) => t.section === section);
  }
  res.json({ tasks });
});

app.get('/api/tasks/:id', requireAuth, (req, res) => {
  const taskId = Number(req.params.id);
  const task = queryOne(
    `SELECT t.*, c.full_name AS created_by_name
     FROM tasks t
     LEFT JOIN users c ON c.id = t.created_by
     WHERE t.id = ?`,
    [taskId]
  );
  if (!task) return res.status(404).json({ error: 'Task not found.' });

  if (req.session.user.role !== 'team_leader' && !isEmployeeAssigned(taskId, req.session.user.id)) {
    return res.status(403).json({ error: 'Access denied to this task.' });
  }

  const [hydrated] = hydrateTasks([task]);
  const logs = queryAll(
    `SELECT l.*, u.full_name AS actor_name, u.role AS actor_role
     FROM task_logs l
     LEFT JOIN users u ON u.id = l.actor_id
     WHERE l.task_id = ?
     ORDER BY l.id DESC`,
    [taskId]
  );
  res.json({ task: hydrated, logs });
});

app.post('/api/tasks', requireTeamLeader, (req, res) => {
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

  const existing = queryOne(`SELECT id FROM tasks WHERE UPPER(dtr_code) = ?`, [cleanCode]);
  if (existing) {
    return res.status(409).json({ error: `DTR CODE "${cleanCode}" already exists.` });
  }

  const empIds = Array.isArray(employee_ids) ? employee_ids.map(Number).filter(Boolean) : [];
  if (status === 'Assigned' && empIds.length === 0) {
    return res.status(400).json({ error: 'Select at least one QC Employee when status is Assigned.' });
  }

  const taskId = execute(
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
      req.session.user.id,
    ],
    false
  );

  for (const uid of empIds) {
    execute(`INSERT OR IGNORE INTO task_assignments (task_id, user_id) VALUES (?, ?)`, [taskId, uid], false);
  }
  logTaskActivity(taskId, req.session.user.id, 'CREATED', `Assigned task ${cleanCode} (${status}) to ${empIds.length} employee(s).`);
  persistDatabase();

  const created = hydrateTasks([queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])])[0];
  res.status(201).json({ task: created });
});

app.put('/api/tasks/:id', requireTeamLeader, (req, res) => {
  const taskId = Number(req.params.id);
  const current = queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId]);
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
  const dup = queryOne(`SELECT id FROM tasks WHERE UPPER(dtr_code) = ? AND id != ?`, [cleanCode, taskId]);
  if (dup) {
    return res.status(409).json({ error: `DTR CODE "${cleanCode}" is already used.` });
  }

  execute(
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
    ],
    false
  );

  if (Array.isArray(employee_ids)) {
    execute(`DELETE FROM task_assignments WHERE task_id = ?`, [taskId], false);
    for (const uid of employee_ids.map(Number).filter(Boolean)) {
      execute(`INSERT OR IGNORE INTO task_assignments (task_id, user_id) VALUES (?, ?)`, [taskId, uid], false);
    }
  }

  logTaskActivity(taskId, req.session.user.id, 'UPDATED', `Team Leader updated task (${status}).`);
  persistDatabase();
  const updated = hydrateTasks([queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])])[0];
  res.json({ task: updated });
});

app.delete('/api/tasks/:id', requireTeamLeader, (req, res) => {
  const taskId = Number(req.params.id);
  const existing = queryOne(`SELECT id FROM tasks WHERE id = ?`, [taskId]);
  if (!existing) return res.status(404).json({ error: 'Task not found.' });
  execute(`DELETE FROM tasks WHERE id = ?`, [taskId]);
  res.json({ ok: true });
});

// QC Employee Progress & Submission
app.patch('/api/tasks/:id/progress', requireAuth, (req, res) => {
  const taskId = Number(req.params.id);
  const current = queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId]);
  if (!current) return res.status(404).json({ error: 'Task not found.' });

  if (req.session.user.role !== 'team_leader' && !isEmployeeAssigned(taskId, req.session.user.id)) {
    return res.status(403).json({ error: 'You cannot update tasks assigned to other employees.' });
  }
  if (current.status === 'Completed' && req.session.user.role !== 'team_leader') {
    return res.status(400).json({ error: 'Completed tasks cannot be modified.' });
  }

  const allowedEmpStatuses = ['Assigned', 'In Progress', 'Pending', 'On Hold', 'Submitted for QC'];
  const nextStatus = String(req.body.status || current.status);
  if (req.session.user.role === 'qc_employee' && !allowedEmpStatuses.includes(nextStatus)) {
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

  execute(
    `UPDATE tasks
     SET status = ?, finished_date = ?, work = ?, poles_dashboard = ?, poles_final = ?, reason = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [nextStatus, finishedDate, work, dashPoles, finalPoles, reason, taskId],
    false
  );

  logTaskActivity(
    taskId,
    req.session.user.id,
    nextStatus === 'Submitted for QC' ? 'SUBMITTED_QC' : 'PROGRESS_UPDATED',
    `Status: ${nextStatus} | Dashboard Poles: ${dashPoles}, Final Poles: ${finalPoles}`
  );
  persistDatabase();

  const updated = hydrateTasks([queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])])[0];
  res.json({ task: updated });
});

// Team Leader QC Verification (Approve / Reject)
app.post('/api/tasks/:id/verify', requireTeamLeader, (req, res) => {
  const taskId = Number(req.params.id);
  const current = queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId]);
  if (!current) return res.status(404).json({ error: 'Task not found.' });

  const decision = String(req.body.decision || '').toUpperCase();
  const rejectionReason = String(req.body.rejection_reason || '').trim();

  if (decision === 'APPROVE') {
    const finDate = current.finished_date || new Date().toISOString().slice(0, 10);
    execute(
      `UPDATE tasks SET status = 'Completed', finished_date = ?, rejection_reason = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [finDate, taskId],
      false
    );
    logTaskActivity(taskId, req.session.user.id, 'APPROVED', 'Team Leader approved task and marked Completed.');
  } else if (decision === 'REJECT') {
    if (!rejectionReason) {
      return res.status(400).json({ error: 'Rejection reason is mandatory when rejecting a task.' });
    }
    execute(
      `UPDATE tasks SET status = 'Rejected', rejection_reason = ?, reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [rejectionReason, rejectionReason, taskId],
      false
    );
    logTaskActivity(taskId, req.session.user.id, 'REJECTED', `Rejected by Team Leader: ${rejectionReason}`);
  } else {
    return res.status(400).json({ error: 'Decision must be APPROVE or REJECT.' });
  }

  persistDatabase();
  const updated = hydrateTasks([queryOne(`SELECT * FROM tasks WHERE id = ?`, [taskId])])[0];
  res.json({ task: updated });
});

initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`DTR QC Task Portal running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
