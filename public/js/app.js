let currentUser = null;
let employeesList = [];
let currentTasks = [];

const $ = (id) => document.getElementById(id);

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    credentials: 'same-origin',
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

function showToast(msg) {
  const toast = $('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => toast.classList.add('hidden'), 3200);
}

function openModal(id) {
  $(id).classList.remove('hidden');
}

function closeModal(id) {
  $(id).classList.add('hidden');
}

function statusClass(status) {
  return 'status-' + String(status || '').toLowerCase().replace(/\s+/g, '-');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function updatePoleBanner(dashInputId, finalInputId, bannerId) {
  const dash = Math.max(0, parseInt($(dashInputId).value || '0', 10) || 0);
  const fin = Math.max(0, parseInt($(finalInputId).value || '0', 10) || 0);
  const diff = dash - fin;
  const pct = dash > 0 ? ((Math.abs(diff) / dash) * 100).toFixed(2) : (fin > 0 ? '100.00' : '0.00');
  const banner = $(bannerId);
  banner.classList.remove('mismatch', 'matched');
  if (diff !== 0) {
    banner.classList.add('mismatch');
    banner.textContent = `Pole Count Difference: ${diff} (${pct}%) — Discrepancy detected, REASON required.`;
  } else if (dash > 0 || fin > 0) {
    banner.classList.add('matched');
    banner.textContent = `Pole Count Difference: 0 (0.00%) — Counts matched & verified.`;
  } else {
    banner.textContent = 'Pole Count Difference: 0 (0.00%)';
  }
}

async function initSession() {
  try {
    const { user } = await api('/api/me');
    await onAuthenticated(user);
  } catch {
    $('loginView').classList.remove('hidden');
    $('appShell').classList.add('hidden');
  }
}

async function onAuthenticated(user) {
  currentUser = user;
  $('loginView').classList.add('hidden');
  $('appShell').classList.remove('hidden');

  const isLeader = user.role === 'team_leader';
  const roleLabel = isLeader ? 'Team Leader' : 'QC Employee';
  $('userFullName').textContent = `${user.full_name} (${user.employee_id})`;
  $('userRoleBadge').textContent = roleLabel;
  $('sidebarRoleLabel').textContent = roleLabel;
  $('topbarTitle').textContent = isLeader ? 'Team Leader Assignment Dashboard' : 'My Assigned QC Tasks';

  document.querySelectorAll('.leader-only').forEach((el) => {
    el.classList.toggle('hidden', !isLeader);
  });

  if (isLeader) {
    await loadEmployees();
  }
  await refreshAll();
}

async function loadEmployees() {
  const data = await api('/api/employees');
  employeesList = data.employees || [];
  renderEmployeeOptions();
}

function renderEmployeeOptions() {
  const select = $('fieldEmployees');
  select.innerHTML = employeesList
    .map(
      (e) =>
        `<option value="${e.id}">${escapeHtml(e.employee_id)} | ${escapeHtml(e.full_name)} (${escapeHtml(e.section)})</option>`
    )
    .join('');
}

async function loadAllEmployeesTable() {
  const { employees } = await api('/api/employees?all=1');
  const tbody = $('employeesTableBody');
  tbody.innerHTML = employees
    .map((e) => {
      const active = Boolean(e.is_active);
      const isSelf = e.id === currentUser.id;
      return `
        <tr>
          <td><strong>${escapeHtml(e.employee_id)}</strong></td>
          <td>${escapeHtml(e.full_name)}</td>
          <td><code>${escapeHtml(e.username)}</code></td>
          <td>${e.role === 'team_leader' ? 'Team Leader' : 'QC Employee'}</td>
          <td>${escapeHtml(e.section || '—')}</td>
          <td><span class="status-badge ${active ? 'status-completed' : 'status-rejected'}">${active ? 'Active' : 'Inactive'}</span></td>
          <td class="text-right">
            ${
              isSelf
                ? '<span style="color:#64748b;font-size:0.78rem;">Current</span>'
                : `<button type="button" class="btn btn-sm ${active ? 'btn-danger' : 'btn-success'} js-toggle-emp" data-id="${e.id}">${active ? 'Deactivate' : 'Activate'}</button>`
            }
          </td>
        </tr>
      `;
    })
    .join('');
}

async function refreshAll() {
  await Promise.all([loadDashboard(), loadTasks()]);
}

async function loadDashboard() {
  const { summary } = await api('/api/dashboard');
  $('kpiTotal').textContent = summary.total;
  $('kpiAssigned').textContent = summary.assigned;
  $('kpiInProgress').textContent = summary.in_progress;
  $('kpiSubmittedQc').textContent = summary.submitted_qc;
  $('kpiCompleted').textContent = summary.completed;
  $('kpiRejected').textContent = summary.rejected;
  $('kpiDashPoles').textContent = summary.dashboard_poles;
  $('kpiFinalPoles').textContent = summary.final_poles;
  $('kpiPoleDiff').textContent = summary.pole_difference;
}

async function loadTasks() {
  const params = new URLSearchParams({
    q: $('searchInput').value.trim(),
    section: $('sectionFilter').value,
    status: $('statusFilter').value,
  });
  const { tasks } = await api(`/api/tasks?${params.toString()}`);
  currentTasks = tasks;
  renderTasksTable();
}

function renderTasksTable() {
  const tbody = $('tasksTableBody');
  $('tableCountBadge').textContent = `${currentTasks.length} task(s)`;

  if (!currentTasks.length) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:#64748b;padding:1.5rem;">No matching tasks found.</td></tr>`;
    return;
  }

  const isLeader = currentUser.role === 'team_leader';

  tbody.innerHTML = currentTasks
    .map((t) => {
      const empHtml =
        t.employees && t.employees.length
          ? t.employees.map((e) => `<span class="emp-chip">${escapeHtml(e.full_name)}</span>`).join('')
          : '<span style="color:#94a3b8;">Unassigned</span>';

      const poleBadge = t.has_pole_discrepancy
        ? `<span style="color:#b45309;font-weight:700;">${t.pole_difference} (${t.pole_difference_pct}%)</span>`
        : `<span style="color:#15803d;font-weight:700;">0</span>`;

      let actions = `<button type="button" class="btn btn-outline btn-sm js-view" data-id="${t.id}">Details</button> `;

      if (isLeader) {
        actions += `<button type="button" class="btn btn-outline btn-sm js-edit" data-id="${t.id}">Edit</button> `;
        if (t.status === 'Submitted for QC' || t.status === 'QC Verification') {
          actions += `<button type="button" class="btn btn-warning btn-sm js-verify" data-id="${t.id}">Verify QC</button> `;
        }
        actions += `<button type="button" class="btn btn-danger btn-sm js-delete" data-id="${t.id}">Delete</button>`;
      } else {
        if (['Assigned', 'Not Started', 'Rejected', 'Pending', 'On Hold'].includes(t.status)) {
          actions += `<button type="button" class="btn btn-outline btn-sm js-start" data-id="${t.id}">Start</button> `;
        }
        if (t.status !== 'Completed') {
          actions += `<button type="button" class="btn btn-primary btn-sm js-progress" data-id="${t.id}">Update / Submit</button>`;
        }
      }

      const rejectionLine =
        t.status === 'Rejected' && t.rejection_reason
          ? `<div style="color:#b91c1c;font-size:0.76rem;margin-top:2px;">Rejected: ${escapeHtml(t.rejection_reason)}</div>`
          : '';

      return `
        <tr>
          <td><strong>${escapeHtml(t.dtr_code)}</strong></td>
          <td>${escapeHtml(t.dtr_name)}${rejectionLine}</td>
          <td>${escapeHtml(t.section)}</td>
          <td>${escapeHtml(t.allotted_date)}</td>
          <td>${escapeHtml(t.finished_date || '—')}</td>
          <td>${empHtml}</td>
          <td><span class="status-badge ${statusClass(t.status)}">${escapeHtml(t.status)}</span></td>
          <td>${t.poles_dashboard} / ${t.poles_final} / ${poleBadge}</td>
          <td class="text-right" style="white-space:nowrap;">${actions}</td>
        </tr>
      `;
    })
    .join('');
}

document.addEventListener('DOMContentLoaded', () => {
  initSession();

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').classList.add('hidden');
    try {
      const { user } = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          username: $('loginUsername').value.trim(),
          password: $('loginPassword').value,
        }),
      });
      await onAuthenticated(user);
    } catch (err) {
      $('loginError').textContent = err.message;
      $('loginError').classList.remove('hidden');
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' });
    currentUser = null;
    $('appShell').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    $('loginPassword').value = '';
  });

  $('sidebarToggle').addEventListener('click', () => {
    $('sidebar').classList.toggle('collapsed');
  });

  document.querySelectorAll('.sidebar-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sidebar-nav .nav-item').forEach((n) => n.classList.remove('active'));
      btn.classList.add('active');
      $('statusFilter').value = btn.dataset.filter === 'all' ? '' : btn.dataset.filter;
      loadTasks();
    });
  });

  ['searchInput', 'sectionFilter', 'statusFilter'].forEach((id) => {
    $(id).addEventListener(id === 'searchInput' ? 'input' : 'change', loadTasks);
  });

  $('resetFiltersBtn').addEventListener('click', () => {
    $('searchInput').value = '';
    $('sectionFilter').value = '';
    $('statusFilter').value = '';
    loadTasks();
  });

  document.querySelectorAll('.js-close-modal').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.modal));
  });

  $('fieldPolesDash').addEventListener('input', () => updatePoleBanner('fieldPolesDash', 'fieldPolesFinal', 'leaderPoleBanner'));
  $('fieldPolesFinal').addEventListener('input', () => updatePoleBanner('fieldPolesDash', 'fieldPolesFinal', 'leaderPoleBanner'));
  $('progPolesDash').addEventListener('input', () => updatePoleBanner('progPolesDash', 'progPolesFinal', 'empPoleBanner'));
  $('progPolesFinal').addEventListener('input', () => updatePoleBanner('progPolesDash', 'progPolesFinal', 'empPoleBanner'));

  // Open Manage Employees Modal
  $('manageEmployeesBtn').addEventListener('click', async () => {
    $('empFormError').classList.add('hidden');
    $('createEmployeeForm').reset();
    await loadAllEmployeesTable();
    openModal('employeesModal');
  });

  $('createEmployeeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('empFormError').classList.add('hidden');
    try {
      await api('/api/employees', {
        method: 'POST',
        body: JSON.stringify({
          employee_id: $('empIdInput').value.trim(),
          full_name: $('empFullNameInput').value.trim(),
          username: $('empUsernameInput').value.trim(),
          password: $('empPasswordInput').value,
          role: $('empRoleInput').value,
          section: $('empSectionInput').value,
        }),
      });
      $('createEmployeeForm').reset();
      showToast('Account created securely.');
      await Promise.all([loadEmployees(), loadAllEmployeesTable()]);
    } catch (err) {
      $('empFormError').textContent = err.message;
      $('empFormError').classList.remove('hidden');
    }
  });

  $('employeesTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('.js-toggle-emp');
    if (!btn) return;
    await api(`/api/employees/${btn.dataset.id}/toggle`, { method: 'PATCH' });
    showToast('Account status updated.');
    await Promise.all([loadEmployees(), loadAllEmployeesTable()]);
  });

  // Open New Task Modal
  $('addTaskBtn').addEventListener('click', () => {
    $('taskModalTitle').textContent = 'Assign New DTR Task';
    $('taskEditId').value = '';
    $('taskForm').reset();
    $('fieldAllottedDate').value = new Date().toISOString().slice(0, 10);
    $('fieldStatus').value = 'Assigned';
    $('taskFormError').classList.add('hidden');
    Array.from($('fieldEmployees').options).forEach((o) => (o.selected = false));
    updatePoleBanner('fieldPolesDash', 'fieldPolesFinal', 'leaderPoleBanner');
    openModal('taskModal');
  });

  $('taskForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('taskFormError').classList.add('hidden');
    const editId = $('taskEditId').value;
    const selectedEmpIds = Array.from($('fieldEmployees').selectedOptions).map((o) => Number(o.value));
    const payload = {
      section: $('fieldSection').value,
      dtr_name: $('fieldDtrName').value.trim(),
      dtr_code: $('fieldDtrCode').value.trim(),
      allotted_date: $('fieldAllottedDate').value,
      finished_date: $('fieldFinishedDate').value,
      work: $('fieldWork').value.trim(),
      status: $('fieldStatus').value,
      employee_ids: selectedEmpIds,
      poles_dashboard: Number($('fieldPolesDash').value || 0),
      poles_final: Number($('fieldPolesFinal').value || 0),
      reason: $('fieldReason').value.trim(),
    };

    try {
      if (editId) {
        await api(`/api/tasks/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        showToast('Task updated successfully.');
      } else {
        await api('/api/tasks', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Task assigned successfully.');
      }
      closeModal('taskModal');
      await refreshAll();
    } catch (err) {
      $('taskFormError').textContent = err.message;
      $('taskFormError').classList.remove('hidden');
    }
  });

  $('progressForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('progressFormError').classList.add('hidden');
    const taskId = $('progressTaskId').value;
    const payload = {
      status: $('progStatus').value,
      finished_date: $('progFinishedDate').value,
      work: $('progWork').value.trim(),
      poles_dashboard: Number($('progPolesDash').value || 0),
      poles_final: Number($('progPolesFinal').value || 0),
      reason: $('progReason').value.trim(),
    };
    try {
      await api(`/api/tasks/${taskId}/progress`, { method: 'PATCH', body: JSON.stringify(payload) });
      closeModal('progressModal');
      showToast('Task progress saved.');
      await refreshAll();
    } catch (err) {
      $('progressFormError').textContent = err.message;
      $('progressFormError').classList.remove('hidden');
    }
  });

  $('verifyDecision').addEventListener('change', () => {
    $('verifyRejectGroup').classList.toggle('hidden', $('verifyDecision').value !== 'REJECT');
  });

  $('verifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('verifyFormError').classList.add('hidden');
    const taskId = $('verifyTaskId').value;
    try {
      await api(`/api/tasks/${taskId}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          decision: $('verifyDecision').value,
          rejection_reason: $('verifyRejectReason').value.trim(),
        }),
      });
      closeModal('verifyModal');
      showToast('QC verification recorded.');
      await refreshAll();
    } catch (err) {
      $('verifyFormError').textContent = err.message;
      $('verifyFormError').classList.remove('hidden');
    }
  });

  $('tasksTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const task = currentTasks.find((t) => t.id === id);

    if (btn.classList.contains('js-view')) {
      const { task: fullTask, logs } = await api(`/api/tasks/${id}`);
      $('detailModalTitle').textContent = `DTR Task: ${fullTask.dtr_code}`;
      const logsHtml = logs.length
        ? logs
            .map(
              (l) =>
                `<div class="log-item"><strong>${escapeHtml(l.action)}</strong> &bull; ${escapeHtml(l.actor_name || 'System')} (${escapeHtml(l.created_at)})<br>${escapeHtml(l.details)}</div>`
            )
            .join('')
        : '<div class="log-item">No activity history yet.</div>';

      $('detailModalBody').innerHTML = `
        <div><strong>DTR NAME:</strong> ${escapeHtml(fullTask.dtr_name)}</div>
        <div><strong>SECTION:</strong> ${escapeHtml(fullTask.section)} | <strong>STATUS:</strong> ${escapeHtml(fullTask.status)}</div>
        <div><strong>ALLOTED DATE:</strong> ${escapeHtml(fullTask.allotted_date)} | <strong>FINISHED DATE:</strong> ${escapeHtml(fullTask.finished_date || '—')}</div>
        <div><strong>WORK:</strong> ${escapeHtml(fullTask.work)}</div>
        <div><strong>POLES (Dashboard / Final / Diff):</strong> ${fullTask.poles_dashboard} / ${fullTask.poles_final} / ${fullTask.pole_difference} (${fullTask.pole_difference_pct}%)</div>
        <div><strong>REASON:</strong> ${escapeHtml(fullTask.reason || '—')}</div>
        <h4 style="margin-top:0.5rem;">Activity History</h4>
        ${logsHtml}
      `;
      openModal('detailModal');
    } else if (btn.classList.contains('js-edit') && task) {
      $('taskModalTitle').textContent = `Edit DTR Task: ${task.dtr_code}`;
      $('taskEditId').value = task.id;
      $('fieldSection').value = task.section;
      $('fieldDtrName').value = task.dtr_name;
      $('fieldDtrCode').value = task.dtr_code;
      $('fieldAllottedDate').value = task.allotted_date;
      $('fieldFinishedDate').value = task.finished_date || '';
      $('fieldStatus').value = task.status;
      $('fieldWork').value = task.work;
      $('fieldPolesDash').value = task.poles_dashboard;
      $('fieldPolesFinal').value = task.poles_final;
      $('fieldReason').value = task.reason || '';
      $('taskFormError').classList.add('hidden');
      const assignedIds = new Set((task.employees || []).map((emp) => emp.id));
      Array.from($('fieldEmployees').options).forEach((o) => {
        o.selected = assignedIds.has(Number(o.value));
      });
      updatePoleBanner('fieldPolesDash', 'fieldPolesFinal', 'leaderPoleBanner');
      openModal('taskModal');
    } else if (btn.classList.contains('js-delete')) {
      if (!confirm('Delete this task permanently?')) return;
      await api(`/api/tasks/${id}`, { method: 'DELETE' });
      showToast('Task deleted.');
      await refreshAll();
    } else if (btn.classList.contains('js-start')) {
      await api(`/api/tasks/${id}/progress`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'In Progress' }),
      });
      showToast('Task moved to In Progress.');
      await refreshAll();
    } else if (btn.classList.contains('js-progress') && task) {
      $('progressModalTitle').textContent = `Update Progress: ${task.dtr_code}`;
      $('progressTaskId').value = task.id;
      $('progStatus').value = ['Assigned', 'Not Started', 'Rejected'].includes(task.status) ? 'In Progress' : task.status;
      $('progFinishedDate').value = task.finished_date || '';
      $('progWork').value = task.work;
      $('progPolesDash').value = task.poles_dashboard;
      $('progPolesFinal').value = task.poles_final;
      $('progReason').value = task.reason || '';
      $('progressFormError').classList.add('hidden');

      if (task.status === 'Rejected' && task.rejection_reason) {
        $('progressRejectionBanner').textContent = `Rejected by Team Leader: ${task.rejection_reason}`;
        $('progressRejectionBanner').classList.remove('hidden');
      } else {
        $('progressRejectionBanner').classList.add('hidden');
      }
      updatePoleBanner('progPolesDash', 'progPolesFinal', 'empPoleBanner');
      openModal('progressModal');
    } else if (btn.classList.contains('js-verify') && task) {
      $('verifyModalTitle').textContent = `QC Review: ${task.dtr_code}`;
      $('verifyTaskId').value = task.id;
      $('verifyDecision').value = 'APPROVE';
      $('verifyRejectGroup').classList.add('hidden');
      $('verifyRejectReason').value = '';
      $('verifyFormError').classList.add('hidden');
      $('verifySummary').innerHTML = `
        <div><strong>DTR NAME:</strong> ${escapeHtml(task.dtr_name)}</div>
        <div><strong>WORK:</strong> ${escapeHtml(task.work)}</div>
        <div><strong>POLES:</strong> Dashboard ${task.poles_dashboard} | Final ${task.poles_final} | Difference ${task.pole_difference} (${task.pole_difference_pct}%)</div>
        <div><strong>EMPLOYEE REASON:</strong> ${escapeHtml(task.reason || 'None')}</div>
      `;
      openModal('verifyModal');
    }
  });
});
