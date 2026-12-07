/**
 * NeoGeo — GIS Networks Multi-User Project Performance Management Dashboard
 * Roles: Admin (Monitor + User/Password DB) | Team Leader (CRUD + QC Assign) | QC Employee (Final Date & Pole Count)
 * Linked Google Sheet: https://docs.google.com/spreadsheets/d/1_FQit1XPpG3UpVK8lTit-WvD1MDf8ZtpPTM3tFVfKdU/edit?usp=sharing
 */

(function () {
  'use strict';

  const CONFIG = {
    sheetId: '1_FQit1XPpG3UpVK8lTit-WvD1MDf8ZtpPTM3tFVfKdU',
    sheetName: 'Sheet1',
    sheetGids: {
      colonies: '0',
      ltModel: '531222138',
      htModel: '181799417'
    },
    sheetUrl: 'https://docs.google.com/spreadsheets/d/1_FQit1XPpG3UpVK8lTit-WvD1MDf8ZtpPTM3tFVfKdU/edit?usp=sharing',
    defaultScriptUrl: '',
    apiSheetEndpoint: '/api/sheet-sync',
    apiAuthEndpoint: '/api/auth-login',
    apiUsersEndpoint: '/api/users',
    autoSyncMs: 30000,
    storageKeys: {
      scriptUrl: 'GISNET_APPS_SCRIPT_URL_V2',
      session: 'GISNET_MULTIUSER_SESSION_V2',
      pendingEdits: 'GISNET_PENDING_EDITS_V2',
      theme: 'GISNET_THEME_V1'
    }
  };

  const state = {
    allRecords: [],
    assignableEmployees: [],
    allUsers: [],
    activityLogs: [],
    passwordAudit: [],
    activeSource: 'all', // all | lt | ht | migration
    activeView: 'overview',
    activeAdminSubTab: 'monitor',
    selectedLoginRole: 'admin',
    isAuthenticated: false,
    currentUser: null,
    authToken: '',
    theme: localStorage.getItem(CONFIG.storageKeys.theme) || 'light',
    scriptUrl: localStorage.getItem(CONFIG.storageKeys.scriptUrl) || CONFIG.defaultScriptUrl,
    envWriteConfigured: false,
    syncMode: 'unlinked',
    lastSyncedAt: null,
    autoSyncTimer: null,
    adminSort: { key: 'row', dir: 'desc' },
    adminFilters: { search: '', work: 'ALL', status: 'ALL', section: 'ALL', employee: 'ALL' },
    selectedTlRows: new Set(),
    dtrsDirSort: { key: 'row', dir: 'desc' },
    dtrsDirFilters: { search: '', section: 'ALL', work: 'ALL', status: 'ALL', employee: 'ALL' },
    qcFilters: { scope: 'MINE', search: '', status: 'ALL' },
    tmFilters: { search: '', mode: 'ALL' },
    selectedTmEmployee: null,
    usersFilters: { search: '', role: 'ALL' },
    dateWiseSelected: 'LATEST',
    sectionSearch: '',
    sectionFilter: 'ALL',
    selectedDrilldownSection: null,
    pendingEdits: loadPendingEdits(),
    dataModel: {
      activeTab: 'lt',
      ltRows: null,
      htRows: null,
      loading: false,
      search: '',
      asset: 'ALL',
      geom: 'ALL',
      mo: 'ALL',
      showAll: false
    },
    charts: {
      daily: null,
      section: null,
      month: null,
      week: null
    }
  };

  const APPS_SCRIPT_SNIPPET = `var SPREADSHEET_ID = '${CONFIG.sheetId}';
var SHEET_NAME = '${CONFIG.sheetName}';
var COL_COUNT = 12;

function getTargetSheet() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  return ss.getSheetByName(SHEET_NAME) || ss.getSheets()[0];
}

function formatDateCell(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function parseDateInput(str) {
  if (!str) return '';
  var s = String(str).trim();
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) {
    var p = s.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }
  return s;
}

function parseNumeric(val) {
  if (val === null || val === undefined) return 0;
  var s = String(val).trim();
  if (!s || s === '-' || s === 'None' || s === 'N/A') return 0;
  var cleaned = s.replace(/,/g, '');
  var num = Number(cleaned);
  if (!isNaN(num)) return Math.round(num);
  var m = cleaned.match(/\\d+/);
  return m ? parseInt(m[0], 10) : 0;
}

function normalizeCell(v) {
  if (v === null || v === undefined) return '';
  var s = String(v).trim();
  if (s === '') return '';
  return /^\\d+$/.test(s) ? Number(s) : s;
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    if (e && e.parameter && e.parameter.action === 'ping') {
      return jsonOut({ ok: true, connected: true, spreadsheetId: SPREADSHEET_ID, sheetName: SHEET_NAME });
    }
    var sheet = getTargetSheet();
    var lastRow = sheet.getLastRow();
    var values = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, COL_COUNT).getValues() : [];
    var records = [];
    for (var i = 0; i < values.length; i++) {
      var r = values[i];
      var hasData = false;
      for (var c = 1; c < COL_COUNT; c++) {
        if (r[c] !== null && r[c] !== undefined && String(r[c]).trim() !== '') { hasData = true; break; }
      }
      if (!hasData) continue;
      records.push({
        row: i + 2,
        sno: r[0] != null ? String(r[0]).trim() : '',
        section: r[1] != null ? String(r[1]).trim() : '',
        dtrName: r[2] != null ? String(r[2]).trim() : '',
        dtrCode: r[3] != null ? String(r[3]).trim() : '',
        allotedDate: formatDateCell(r[4]),
        finishedDate: formatDateCell(r[5]),
        work: (r[6] != null ? String(r[6]).trim().toUpperCase() : '') || 'LT NETWORK',
        status: (r[7] != null ? String(r[7]).trim().toUpperCase() : '') || 'PROGRESS',
        employees: r[8] != null ? String(r[8]).trim() : '',
        dashboardRaw: r[9] != null ? String(r[9]).trim() : '',
        finalRaw: r[10] != null ? String(r[10]).trim() : '',
        dashboardCount: parseNumeric(r[9]),
        finalCount: parseNumeric(r[10]),
        reason: r[11] != null ? String(r[11]).trim() : ''
      });
    }
    return jsonOut({ ok: true, source: 'apps-script', count: records.length, updatedAt: new Date().toISOString(), records: records });
  } catch (err) {
    return jsonOut({ ok: false, error: err.message });
  }
}

function findNextEmptyRow(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return { row: 2, sno: 1 };
  var values = sheet.getRange(2, 1, lastRow - 1, COL_COUNT).getValues();
  var maxSno = 0;
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var hasData = false;
    for (var c = 1; c < COL_COUNT; c++) {
      if (r[c] !== null && r[c] !== undefined && String(r[c]).trim() !== '') { hasData = true; break; }
    }
    if (hasData) {
      var n = parseInt(String(r[0] || ''), 10);
      if (!isNaN(n) && n > maxSno) maxSno = n;
    } else {
      return { row: i + 2, sno: r[0] ? r[0] : maxSno + 1 };
    }
  }
  return { row: lastRow + 1, sno: maxSno + 1 };
}

function applyUpdate(sheet, d) {
  var rowNum = parseInt(d.row, 10);
  var ex = sheet.getRange(rowNum, 1, 1, COL_COUNT).getValues()[0];
  var upd = [
    d.sno !== undefined && d.sno !== '' ? normalizeCell(d.sno) : ex[0],
    d.section !== undefined ? String(d.section).trim() : ex[1],
    d.dtrName !== undefined ? String(d.dtrName).trim() : ex[2],
    d.dtrCode !== undefined ? normalizeCell(d.dtrCode) : ex[3],
    d.allotedDate !== undefined && d.allotedDate !== '' ? parseDateInput(d.allotedDate) : ex[4],
    d.finishedDate !== undefined ? parseDateInput(d.finishedDate) : ex[5],
    d.work !== undefined ? String(d.work).trim().toUpperCase() : ex[6],
    d.status !== undefined ? String(d.status).trim().toUpperCase() : ex[7],
    d.employees !== undefined ? String(d.employees).trim() : ex[8],
    d.dashboardCount !== undefined ? normalizeCell(d.dashboardCount) : ex[9],
    d.finalCount !== undefined ? normalizeCell(d.finalCount) : ex[10],
    d.reason !== undefined ? String(d.reason).trim() : ex[11]
  ];
  sheet.getRange(rowNum, 1, 1, COL_COUNT).setValues([upd]);
  if (upd[4] instanceof Date) sheet.getRange(rowNum, 5).setNumberFormat('dd-mmm-yyyy');
  if (upd[5] instanceof Date) sheet.getRange(rowNum, 6).setNumberFormat('dd-mmm-yyyy');
  return rowNum;
}

function applyQcUpdate(sheet, d) {
  var rowNum = parseInt(d.row, 10);
  if (d.finishedDate !== undefined) {
    var parsedDate = parseDateInput(d.finishedDate);
    sheet.getRange(rowNum, 6).setValue(parsedDate);
    if (parsedDate instanceof Date) sheet.getRange(rowNum, 6).setNumberFormat('dd-mmm-yyyy');
  }
  if (d.finalCount !== undefined) {
    sheet.getRange(rowNum, 11).setValue(normalizeCell(d.finalCount));
  }
  if (d.reason !== undefined) {
    sheet.getRange(rowNum, 12).setValue(String(d.reason).trim());
  }
  return rowNum;
}

function verifyApiSecret(body) {
  var expected = PropertiesService.getScriptProperties().getProperty('API_SECRET') || '';
  if (!expected) return false;
  var provided = body && body.secret ? String(body.secret) : '';
  return provided === expected;
}

function readChunkedProp(props, prefix, fallback) {
  var countStr = props.getProperty(prefix + '_COUNT');
  var count = parseInt(countStr || '0', 10);
  if (!count || count <= 0) return fallback;
  var combined = '';
  for (var i = 0; i < count; i++) {
    combined += (props.getProperty(prefix + '_' + i) || '');
  }
  if (!combined) return fallback;
  try {
    return JSON.parse(combined);
  } catch (e) {
    return fallback;
  }
}

function saveChunkedProp(props, prefix, obj) {
  var json = JSON.stringify(obj);
  var chunkSize = 6000;
  var oldCount = parseInt(props.getProperty(prefix + '_COUNT') || '0', 10);
  var newCount = Math.ceil(json.length / chunkSize) || 1;
  for (var i = 0; i < newCount; i++) {
    props.setProperty(prefix + '_' + i, json.slice(i * chunkSize, (i + 1) * chunkSize));
  }
  props.setProperty(prefix + '_COUNT', String(newCount));
  for (var j = newCount; j < oldCount; j++) {
    props.deleteProperty(prefix + '_' + j);
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');
    if (body.action === 'userStoreGet') {
      if (!verifyApiSecret(body)) return jsonOut({ ok: false, error: 'Unauthorized: invalid API_SECRET' });
      var props = PropertiesService.getScriptProperties();
      return jsonOut({
        ok: true,
        users: readChunkedProp(props, 'USERS_DB', []),
        logs: readChunkedProp(props, 'AUDIT_LOGS', []),
        passwordAudit: readChunkedProp(props, 'PWD_AUDIT', [])
      });
    }
    if (body.action === 'userStoreSave') {
      if (!verifyApiSecret(body)) return jsonOut({ ok: false, error: 'Unauthorized: invalid API_SECRET' });
      var props = PropertiesService.getScriptProperties();
      if (Array.isArray(body.users)) saveChunkedProp(props, 'USERS_DB', body.users);
      if (Array.isArray(body.logs)) saveChunkedProp(props, 'AUDIT_LOGS', body.logs.slice(0, 150));
      if (Array.isArray(body.passwordAudit)) saveChunkedProp(props, 'PWD_AUDIT', body.passwordAudit.slice(0, 80));
      return jsonOut({ ok: true, count: Array.isArray(body.users) ? body.users.length : undefined });
    }
    var sheet = getTargetSheet();
    if (body.action === 'ping') return jsonOut({ ok: true, connected: true, sheetName: sheet.getName() });
    if (body.action === 'qcUpdateRow') {
      var qr = applyQcUpdate(sheet, body.data || body);
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, row: qr });
    }
    if (body.action === 'updateRow') {
      var r = applyUpdate(sheet, body.data || body);
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, row: r });
    }
    if (body.action === 'addRow') {
      var d = body.data || body;
      var slot = findNextEmptyRow(sheet);
      var vals = [
        slot.sno,
        String(d.section || '').trim(),
        String(d.dtrName || '').trim(),
        normalizeCell(d.dtrCode),
        parseDateInput(d.allotedDate),
        parseDateInput(d.finishedDate),
        String(d.work || 'LT NETWORK').trim().toUpperCase(),
        String(d.status || 'PROGRESS').trim().toUpperCase(),
        String(d.employees || '').trim(),
        normalizeCell(d.dashboardCount),
        normalizeCell(d.finalCount),
        String(d.reason || '').trim()
      ];
      sheet.getRange(slot.row, 1, 1, COL_COUNT).setValues([vals]);
      if (vals[4] instanceof Date) sheet.getRange(slot.row, 5).setNumberFormat('dd-mmm-yyyy');
      if (vals[5] instanceof Date) sheet.getRange(slot.row, 6).setNumberFormat('dd-mmm-yyyy');
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, row: slot.row, sno: String(slot.sno) });
    }
    if (body.action === 'bulkUpdate' || body.action === 'assignTasks') {
      var items = body.items || [];
      for (var i = 0; i < items.length; i++) applyUpdate(sheet, items[i]);
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, count: items.length });
    }
    if (body.action === 'deleteRow') {
      var rNum = parseInt(body.row || (body.data && body.data.row), 10);
      if (!isNaN(rNum) && rNum >= 2 && rNum <= sheet.getLastRow()) {
        sheet.deleteRow(rNum);
        SpreadsheetApp.flush();
        return jsonOut({ ok: true, row: rNum });
      }
      return jsonOut({ ok: false, error: 'Invalid row to delete' });
    }
    return jsonOut({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return jsonOut({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}`;

  /* ==========================================================================
     Role & Auth Helpers
     ========================================================================== */

  function getUserRole() {
    return state.currentUser ? state.currentUser.role : null;
  }

  function isAdmin() {
    return Boolean(state.isAuthenticated && getUserRole() === 'admin');
  }

  function isTeamLeader() {
    return Boolean(state.isAuthenticated && getUserRole() === 'team_leader');
  }

  function isQcEmployee() {
    return Boolean(state.isAuthenticated && getUserRole() === 'qc_employee');
  }

  function roleDisplayName(role) {
    if (role === 'admin') return 'Admin';
    if (role === 'team_leader') return 'Team Leader';
    if (role === 'qc_employee') return 'QC Employee';
    return role || 'User';
  }

  function isTaskAssignedToUser(record, user) {
    if (!record || !user) return false;
    const raw = String(record.employees || '').trim();
    if (!raw) return false;
    const tokens = raw.split(/[,;|]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
    const uName = String(user.name || '').trim().toLowerCase();
    const uEmail = String(user.email || '').trim().toLowerCase();
    const uUser = String(user.username || '').trim().toLowerCase();
    return tokens.some((tok) => tok === uName || tok === uEmail || tok === uUser);
  }

  function isTaskAssignedToCurrentUser(record) {
    return isTaskAssignedToUser(record, state.currentUser);
  }

  function authHeaders(extra = {}) {
    const headers = { ...extra };
    if (state.authToken) {
      headers.Authorization = `Bearer ${state.authToken}`;
    }
    return headers;
  }

  /* ==========================================================================
     Utility & Storage Helpers
     ========================================================================== */

  function loadPendingEdits() {
    try {
      const raw = localStorage.getItem(CONFIG.storageKeys.pendingEdits);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function savePendingEdits() {
    localStorage.setItem(CONFIG.storageKeys.pendingEdits, JSON.stringify(state.pendingEdits));
  }

  function formatIndianNumber(n) {
    return (Number(n) || 0).toLocaleString('en-IN');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseNumeric(val) {
    if (val === null || val === undefined) return 0;
    const s = String(val).trim();
    if (!s || s === '-' || s === 'None' || s === 'N/A') return 0;
    if (s.includes(',')) {
      if (/^\d{1,3}(,\d{2,3})+$/.test(s)) {
        return parseInt(s.replace(/,/g, ''), 10) || 0;
      }
      const parts = s.split(',').map((p) => parseInt(p.trim(), 10)).filter((n) => !Number.isNaN(n));
      if (parts.length > 1) return parts.reduce((a, b) => a + b, 0);
    }
    const cleaned = s.replace(/,/g, '');
    const n = Number(cleaned);
    if (!Number.isNaN(n)) return Math.round(n);
    const m = cleaned.match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  }

  function normalizeSectionKey(section) {
    const raw = String(section || '').trim();
    if (!raw || raw === '-') return 'UNASSIGNED';
    return raw.replace(/\s+/g, ' ');
  }

  function formatDisplayDate(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '—';
    const [y, m, d] = isoDate.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${String(d).padStart(2, '0')}-${months[m - 1]}-${y}`;
  }

  function formatShortDate(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
    const [, m, d] = isoDate.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${String(d).padStart(2, '0')} ${months[m - 1]}`;
  }

  function formatTimestamp(isoStr) {
    if (!isoStr) return '—';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    return d.toLocaleString([], {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatMonthLabel(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || 'Unknown';
    const [y, m] = ym.split('-').map(Number);
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${months[m - 1]} ${y}`;
  }

  function getWeekStart(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const day = dt.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    dt.setDate(dt.getDate() + diff);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function addDays(isoDate, days) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + days);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\r' && next === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
        else if (ch === '\n' || ch === '\r') { row.push(field); rows.push(row); row = []; field = ''; }
        else field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function normalizeCsvDate(raw) {
    if (!raw) return '';
    const s = String(raw).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

    const dmyMon = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,})[-\s](\d{2,4})$/);
    if (dmyMon) {
      const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
      const mon = months[dmyMon[2].slice(0, 3).toLowerCase()];
      if (mon) {
        const y = dmyMon[3].length === 2 ? `20${dmyMon[3]}` : dmyMon[3];
        return `${y}-${String(mon).padStart(2, '0')}-${String(dmyMon[1]).padStart(2, '0')}`;
      }
    }

    const slashNum = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (slashNum) {
      const p1 = parseInt(slashNum[1], 10);
      const p2 = parseInt(slashNum[2], 10);
      const y = slashNum[3];
      let m = p1;
      let d = p2;
      if (p1 > 12 && p2 <= 12) {
        d = p1;
        m = p2;
      }
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }

    const dt = new Date(s);
    if (!Number.isNaN(dt.getTime())) {
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    }
    return s;
  }

  function workBadgeHtml(work) {
    const w = (work || 'LT NETWORK').toUpperCase();
    const cls = w.includes('LT') ? 'lt' : w.includes('HT') ? 'ht' : w.includes('MIGRATION') ? 'migration' : 'other';
    return `<span class="work-badge ${cls}">${escapeHtml(w)}</span>`;
  }

  function employeeBadgeHtml(empName) {
    const name = String(empName || '').trim();
    if (!name) {
      return `<span class="emp-assign-pill unassigned"><i class="fa-regular fa-user"></i> Unassigned</span>`;
    }
    return `<span class="emp-assign-pill" title="${escapeHtml(name)}"><i class="fa-solid fa-user-check"></i> ${escapeHtml(name)}</span>`;
  }

  function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const icon = type === 'success' ? 'fa-circle-check' : type === 'error' ? 'fa-circle-exclamation' : type === 'warn' ? 'fa-triangle-exclamation' : 'fa-circle-info';
    el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${escapeHtml(msg)}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(14px)';
      el.style.transition = 'all 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 4200);
  }

  /* ==========================================================================
     Primary Work Stream Filtering
     ========================================================================== */

  function filterBySource(records, source) {
    if (source === 'lt') {
      return records.filter((r) => (r.work || '').toUpperCase().includes('LT'));
    }
    if (source === 'ht') {
      return records.filter((r) => (r.work || '').toUpperCase().includes('HT'));
    }
    if (source === 'migration') {
      return records.filter((r) => (r.work || '').toUpperCase().includes('MIGRATION'));
    }
    return records;
  }

  function getActiveRecords() {
    return filterBySource(state.allRecords, state.activeSource);
  }

  /* ==========================================================================
     Users, Assignable Employees & Activity Logs API
     ========================================================================== */

  async function fetchAssignableEmployees() {
    if (!isAdmin() && !isTeamLeader()) return;
    try {
      const res = await fetch(`${CONFIG.apiUsersEndpoint}?scope=assignable`, {
        headers: authHeaders(),
        cache: 'no-store'
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok && Array.isArray(data.employees)) {
          state.assignableEmployees = data.employees;
          populateEmployeeSelectOptions();
        }
      }
    } catch { /* ignore */ }
  }

  async function fetchUsersDb() {
    if (!isAdmin()) return;
    try {
      const res = await fetch(`${CONFIG.apiUsersEndpoint}?scope=all`, {
        headers: authHeaders(),
        cache: 'no-store'
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok && Array.isArray(data.users)) {
          state.allUsers = data.users;
          renderUsersDbTable();
        }
      }
    } catch { /* ignore */ }
  }

  async function fetchActivityAndAuditLogs() {
    if (!isAdmin()) return;
    try {
      const res = await fetch(`${CONFIG.apiUsersEndpoint}?scope=logs`, {
        headers: authHeaders(),
        cache: 'no-store'
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok) {
          state.activityLogs = data.logs || [];
          state.passwordAudit = data.passwordAudit || [];
          renderActivityLogs();
          renderPasswordAudit();
        }
      }
    } catch { /* ignore */ }
  }

  function buildEmployeeOptionsHtml(selectedValue = '') {
    const sel = String(selectedValue || '').trim();
    const list = state.assignableEmployees || [];
    const options = ['<option value="">-- Unassigned --</option>'];
    const seen = new Set();

    list.forEach((emp) => {
      const label = `${emp.name} (${emp.email})`;
      seen.add(emp.name.toLowerCase());
      const isSelected = sel && (sel.toLowerCase() === emp.name.toLowerCase() || sel.toLowerCase() === emp.email.toLowerCase());
      options.push(`<option value="${escapeHtml(emp.name)}" ${isSelected ? 'selected' : ''}>${escapeHtml(label)}</option>`);
    });

    if (sel && !seen.has(sel.toLowerCase())) {
      options.push(`<option value="${escapeHtml(sel)}" selected>${escapeHtml(sel)}</option>`);
    }
    return options.join('');
  }

  function populateEmployeeSelectOptions() {
    const newSel = document.getElementById('newEmployees');
    if (newSel) newSel.innerHTML = buildEmployeeOptionsHtml(newSel.value);

    const editSel = document.getElementById('editEmployees');
    if (editSel) editSel.innerHTML = buildEmployeeOptionsHtml(editSel.value);

    const bulkSel = document.getElementById('bulkAssignEmployeeSelect');
    if (bulkSel) {
      const prev = bulkSel.value;
      bulkSel.innerHTML = '<option value="">-- Select QC Employee to Assign --</option>' +
        (state.assignableEmployees || []).map((emp) =>
          `<option value="${escapeHtml(emp.name)}">${escapeHtml(emp.name)} (${escapeHtml(emp.email)})</option>`
        ).join('');
      if (prev) bulkSel.value = prev;
    }
  }

  /* ==========================================================================
     Live Google Sheets Sync (Read & Write)
     ========================================================================== */

  function isWriteConnected() {
    return Boolean(state.envWriteConfigured || (state.scriptUrl && state.scriptUrl.startsWith('https://script.google.com/')));
  }

  async function fetchLiveSheetData(silent = false) {
    const refreshIcon = document.getElementById('refreshIcon');
    if (refreshIcon) refreshIcon.classList.add('fa-spin');

    let fetched = null;
    let sourceLabel = 'unlinked';

    try {
      const qs = state.scriptUrl ? `?scriptUrl=${encodeURIComponent(state.scriptUrl)}` : '';
      const res = await fetch(`${CONFIG.apiSheetEndpoint}${qs}`, {
        headers: authHeaders(),
        cache: 'no-store'
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        const list = data && (data.records || data.colonies);
        if (data && data.ok && Array.isArray(list)) {
          fetched = list;
          sourceLabel = data.source || 'gviz-csv';
          state.envWriteConfigured = Boolean(data.envConfigured);
        }
      }
    } catch {
      // Fallback below
    }

    if (fetched === null && state.scriptUrl && state.scriptUrl.startsWith('https://script.google.com/')) {
      try {
        const res = await fetch(`${state.scriptUrl}${state.scriptUrl.includes('?') ? '&' : '?'}action=read`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          const list = data && (data.records || data.colonies);
          if (data && data.ok && Array.isArray(list)) {
            fetched = list;
            sourceLabel = 'apps-script';
          }
        }
      } catch {
        // Fallback to GViz CSV
      }
    }

    if (fetched === null) {
      try {
        const csvUrl = `https://docs.google.com/spreadsheets/d/${CONFIG.sheetId}/gviz/tq?tqx=out:csv&gid=${CONFIG.sheetGids.colonies}&_=${Date.now()}`;
        const res = await fetch(csvUrl, { cache: 'no-store' });
        if (res.ok) {
          const text = await res.text();
          const parsed = parseCSV(text);
          const rows = [];
          for (let i = 1; i < parsed.length; i++) {
            const cols = parsed[i];
            const hasData = cols.slice(1, 12).some((v) => v !== undefined && String(v).trim() !== '');
            if (!hasData) continue;
            rows.push({
              row: i + 1,
              sno: String(cols[0] || '').trim(),
              section: String(cols[1] || '').trim(),
              dtrName: String(cols[2] || '').trim(),
              dtrCode: String(cols[3] || '').trim(),
              allotedDate: normalizeCsvDate(cols[4]),
              finishedDate: normalizeCsvDate(cols[5]),
              work: (String(cols[6] || 'LT NETWORK').trim().toUpperCase()) || 'LT NETWORK',
              status: (String(cols[7] || 'PROGRESS').trim().toUpperCase()) || 'PROGRESS',
              employees: String(cols[8] || '').trim(),
              dashboardRaw: String(cols[9] || '').trim(),
              finalRaw: String(cols[10] || '').trim(),
              dashboardCount: parseNumeric(cols[9]),
              finalCount: parseNumeric(cols[10]),
              reason: String(cols[11] || '').trim()
            });
          }
          fetched = rows;
          sourceLabel = 'gviz-csv';
        }
      } catch {
        // Network error handled below
      }
    }

    if (Array.isArray(fetched)) {
      state.allRecords = fetched.sort((a, b) => (Number(a.row) || 0) - (Number(b.row) || 0));
      state.syncMode = sourceLabel;
      state.lastSyncedAt = new Date();
      if (!silent) {
        showToast(`Synced ${state.allRecords.length} record(s) from Google Sheet (${CONFIG.sheetName})`, 'success');
      }
    } else {
      state.syncMode = 'unlinked';
      if (!silent) {
        showToast('Unable to retrieve records from Google Sheet.', 'warn');
      }
    }

    if (refreshIcon) refreshIcon.classList.remove('fa-spin');
    updateSyncStatusUI();
    renderAll();
  }

  async function writeToGoogleSheet(action, payload) {
    try {
      const res = await fetch(CONFIG.apiSheetEndpoint, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action,
          scriptUrl: state.scriptUrl || undefined,
          data: payload.data,
          items: payload.items,
          row: payload.row
        })
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const json = await res.json();
        if (!res.ok) {
          return { ok: false, error: json.error || `HTTP ${res.status}` };
        }
        return json;
      }
    } catch (err) {
      return { ok: false, error: err.message };
    }

    return {
      ok: false,
      error: 'Unable to reach server API.'
    };
  }

  function updateSyncStatusUI() {
    const count = state.allRecords.length;
    const writeReady = isWriteConnected();
    const pendingServerCount = state.allRecords.filter((r) => r._pendingSync).length;

    const headerDot = document.getElementById('headerSyncDot');
    const headerText = document.getElementById('headerSyncText');
    const syncPillText = document.getElementById('syncPillText');
    const syncPillDot = document.getElementById('syncPillDot');
    const lastSyncTimeText = document.getElementById('lastSyncTimeText');

    if (headerText) {
      headerText.textContent = writeReady
        ? '2-Way Sheet Sync Active'
        : `Google Sheet Linked (${count} Rows)`;
    }
    if (headerDot) headerDot.classList.toggle('amber', state.syncMode === 'unlinked');
    if (syncPillText) syncPillText.textContent = `Live Sheet: ${count} Rows`;
    if (syncPillDot) syncPillDot.classList.toggle('amber', state.syncMode === 'unlinked');
    if (lastSyncTimeText && state.lastSyncedAt) {
      lastSyncTimeText.textContent = `Updated ${state.lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    }

    const banner = document.getElementById('adminSyncStatusBanner');
    const msg = document.getElementById('adminSyncStatusMsg');
    const pushBtn = document.getElementById('btnPushPendingAll');
    const pushText = document.getElementById('btnPushPendingText');
    const pushMonitorBtn = document.getElementById('btnAdminPushPendingMonitor');
    const syncBtnLabel = document.getElementById('adminSyncBtnLabel');

    if (banner && msg) {
      if (writeReady) {
        banner.className = 'sync-banner connected';
        msg.innerHTML = `<i class="fa-solid fa-circle-check"></i> <strong>Two-Way Google Sheets Sync Active!</strong> Changes immediately update Google Sheet <strong>${CONFIG.sheetName}</strong> and all user views.`;
      } else {
        banner.className = 'sync-banner setup-needed';
        msg.innerHTML = `<i class="fa-solid fa-circle-info"></i> <strong>Shared Database + Live Sheet Read Active${pendingServerCount ? ` (${pendingServerCount} change${pendingServerCount > 1 ? 's' : ''} queued for Sheet)` : ''}:</strong> Changes are saved to the shared database immediately for all users. Connect Apps Script URL in <em>Google Sheet 2-Way Sync</em> to push directly to Google Sheets.`;
      }
    }

    if (pushBtn && pushText) {
      if (pendingServerCount > 0) {
        pushBtn.style.display = 'inline-flex';
        pushText.textContent = `Push ${pendingServerCount} Queued to Sheet`;
      } else {
        pushBtn.style.display = 'none';
      }
    }

    if (pushMonitorBtn) {
      pushMonitorBtn.style.display = pendingServerCount > 0 && writeReady ? 'inline-flex' : 'none';
    }

    if (syncBtnLabel) {
      syncBtnLabel.textContent = writeReady ? '2-Way Sync: ON' : 'Google Sheet Sync';
    }
  }

  /* ==========================================================================
     Rendering All Dashboard Sections
     ========================================================================== */

  function renderAll() {
    renderPrimaryTabCounts();
    renderExecutiveKPIs();
    renderOverview();
    renderDtrsDirectory();
    renderMonthWise();
    renderWeekWise();
    renderDateWise();
    renderSectionWise();
    if (isQcEmployee()) renderQcTasksView();
    if (isAdmin() || isTeamLeader()) renderTeamMonitorView();
    if (isTeamLeader()) renderAdminTable();
    if (isAdmin()) {
      renderAdminMonitorStats();
      renderUsersDbTable();
      renderActivityLogs();
      renderPasswordAudit();
    }
  }

  function renderPrimaryTabCounts() {
    document.getElementById('countAll').textContent = filterBySource(state.allRecords, 'all').length;
    document.getElementById('countLt').textContent = filterBySource(state.allRecords, 'lt').length;
    document.getElementById('countHt').textContent = filterBySource(state.allRecords, 'ht').length;
    document.getElementById('countMigration').textContent = filterBySource(state.allRecords, 'migration').length;
  }

  function renderExecutiveKPIs() {
    const records = getActiveRecords();
    const totalDash = records.reduce((s, r) => s + (Number(r.dashboardCount) || 0), 0);
    const totalFinal = records.reduce((s, r) => s + (Number(r.finalCount) || 0), 0);
    const completedRows = records.filter((r) => (r.status || '').toUpperCase() === 'COMPLETED');
    const completedFinalPoles = completedRows.reduce((s, r) => s + (Number(r.finalCount) || 0), 0);

    const validDates = records
      .flatMap((r) => [r.finishedDate, r.allotedDate])
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    const lastDate = validDates.length ? validDates[validDates.length - 1] : '';

    document.getElementById('kpiTotalPoles').textContent = formatIndianNumber(totalDash);
    document.getElementById('kpiTotalPolesSub').textContent = `Across ${formatIndianNumber(records.length)} DTR records`;
    document.getElementById('kpiFinalPoles').textContent = formatIndianNumber(totalFinal);
    const pct = totalDash > 0 ? ((totalFinal / totalDash) * 100).toFixed(1) : '0.0';
    document.getElementById('kpiFinalPolesSub').textContent = `${pct}% of dashboard target verified`;
    document.getElementById('kpiLastDate').textContent = formatDisplayDate(lastDate);
    document.getElementById('kpiCompletedDtrs').textContent = formatIndianNumber(completedRows.length);
    document.getElementById('kpiCompletedSub').textContent = `${formatIndianNumber(completedFinalPoles)} finalized poles verified`;
  }

  function computeSectionAggregates(records) {
    const map = new Map();
    records.forEach((r) => {
      const key = normalizeSectionKey(r.section);
      if (key === 'UNASSIGNED') return;
      if (!map.has(key)) {
        map.set(key, {
          section: key,
          total: 0,
          completed: 0,
          hold: 0,
          progress: 0,
          target: 0,
          finalized: 0,
          rows: []
        });
      }
      const agg = map.get(key);
      agg.total += 1;
      const st = (r.status || '').toUpperCase();
      if (st === 'COMPLETED') agg.completed += 1;
      else if (st === 'PROGRESS') agg.progress += 1;
      else agg.hold += 1;
      agg.target += Number(r.dashboardCount) || 0;
      agg.finalized += Number(r.finalCount) || 0;
      agg.rows.push(r);
    });

    return Array.from(map.values()).map((s) => {
      const achievement = s.target > 0
        ? (s.finalized / s.target) * 100
        : (s.total > 0 ? (s.completed / s.total) * 100 : 0);
      return { ...s, achievement };
    });
  }

  function renderOverview() {
    const records = getActiveRecords();
    const totalDash = records.reduce((s, r) => s + (Number(r.dashboardCount) || 0), 0);
    const totalFinal = records.reduce((s, r) => s + (Number(r.finalCount) || 0), 0);
    const completedCount = records.filter((r) => (r.status || '').toUpperCase() === 'COMPLETED').length;
    const holdCount = records.filter((r) => (r.status || '').toUpperCase() === 'HOLD').length;
    const progressCount = records.filter((r) => (r.status || '').toUpperCase() === 'PROGRESS').length;
    const rejectedCount = records.filter((r) => (r.status || '').toUpperCase() === 'REJECTED').length;

    const sections = new Set(records.map((r) => normalizeSectionKey(r.section)).filter((c) => c !== 'UNASSIGNED'));
    const dates = records.map((r) => r.allotedDate).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    const uniqueDays = new Set(dates).size;
    const minDate = dates[0] || '';
    const maxDate = dates[dates.length - 1] || '';

    const overallAch = totalDash > 0 ? Math.round((totalFinal / totalDash) * 100) : 0;
    const taskComp = records.length > 0 ? ((completedCount / records.length) * 100).toFixed(1) : '0.0';

    const streamLabels = {
      all: 'OVERALL PERFORMANCE — ALL GIS NETWORKS',
      lt: 'LT NETWORK PERFORMANCE STREAM',
      ht: 'HT NETWORK PERFORMANCE STREAM',
      migration: 'MIGRATION WORK PERFORMANCE STREAM'
    };

    document.getElementById('overviewStreamBadge').textContent = streamLabels[state.activeSource];
    document.getElementById('overviewHeading').textContent = minDate
      ? `Output Performance From ${formatDisplayDate(minDate)}`
      : 'GIS Network Poles & DTR Output Performance';
    document.getElementById('overviewSubtext').textContent = minDate
      ? `Overall DTR & pole performance calculated live from Google Sheet Sheet1 records (${formatDisplayDate(minDate)} to ${formatDisplayDate(maxDate)})`
      : 'Overall DTR & pole performance calculated live from Google Sheet DAILY UPDATE (Sheet1) records';

    document.getElementById('overviewStatusChips').innerHTML = `
      <span class="summary-chip green"><i class="fa-solid fa-check"></i> Completed: ${completedCount}</span>
      <span class="summary-chip blue"><i class="fa-solid fa-spinner"></i> Progress: ${progressCount}</span>
      <span class="summary-chip amber"><i class="fa-solid fa-pause"></i> Hold: ${holdCount + rejectedCount}</span>
    `;

    document.getElementById('mkTarget').textContent = formatIndianNumber(totalDash);
    document.getElementById('mkFinalized').textContent = formatIndianNumber(totalFinal);
    document.getElementById('mkSections').textContent = formatIndianNumber(sections.size);
    document.getElementById('mkDays').textContent = formatIndianNumber(uniqueDays);
    document.getElementById('mkCompleted').textContent = formatIndianNumber(completedCount);
    document.getElementById('mkAchievement').textContent = `${overallAch}%`;
    document.getElementById('mkPending').textContent = formatIndianNumber(holdCount + progressCount + rejectedCount);
    document.getElementById('mkTaskCompletion').textContent = `${taskComp}%`;
    document.getElementById('mkTaskProgressBar').style.width = `${Math.min(100, Number(taskComp))}%`;

    const quickBtnLabel = document.getElementById('btnQuickGoAdminLabel');
    if (quickBtnLabel) {
      if (isQcEmployee()) quickBtnLabel.textContent = 'Open My QC Tasks';
      else if (isTeamLeader()) quickBtnLabel.textContent = 'Open TL Task Manager';
      else quickBtnLabel.textContent = 'Open Admin Monitor & DB';
    }

    const sectionAggs = computeSectionAggregates(records);
    const rankedPool = sectionAggs.filter((c) => c.target > 0);
    const pool = rankedPool.length >= 3 ? rankedPool : sectionAggs;

    const top3 = [...pool].sort((a, b) => b.achievement - a.achievement || b.finalized - a.finalized).slice(0, 3);
    const least3 = [...pool].sort((a, b) => a.achievement - b.achievement || a.finalized - b.finalized).slice(0, 3);

    const renderPerfRows = (list) => {
      if (!list.length) {
        return `<tr><td colspan="4" style="color: var(--text-muted); padding: 14px;">No section records in this view</td></tr>`;
      }
      return list.map((s) => `
        <tr>
          <td><span class="perf-link" data-drill-section="${escapeHtml(s.section)}">${escapeHtml(s.section)}</span></td>
          <td>${formatIndianNumber(s.target)}</td>
          <td>${formatIndianNumber(s.finalized)}</td>
          <td><strong>${s.achievement.toFixed(1)}%</strong></td>
        </tr>
      `).join('');
    };

    document.getElementById('topPerformersBody').innerHTML = renderPerfRows(top3);
    document.getElementById('leastPerformersBody').innerHTML = renderPerfRows(least3);

    document.querySelectorAll('.perf-link[data-drill-section]').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedDrilldownSection = el.getAttribute('data-drill-section');
        switchView('section');
      });
    });

    renderOverviewCharts(records, sectionAggs);
  }

  function adjustColorBrightness(hex, percent) {
    if (!hex || !hex.startsWith('#')) return hex;
    const num = parseInt(hex.slice(1), 16);
    const amt = Math.round(2.55 * percent);
    const R = Math.min(255, Math.max(0, (num >> 16) + amt));
    const G = Math.min(255, Math.max(0, ((num >> 8) & 0x00FF) + amt));
    const B = Math.min(255, Math.max(0, (num & 0x0000FF) + amt));
    return `#${(0x1000000 + (R << 16) + (G << 8) + B).toString(16).slice(1)}`;
  }

  function renderOverviewCharts(records, sectionAggs) {
    const isDark = state.theme === 'dark';
    const gridColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)';

    const byDate = new Map();
    records.forEach((r) => {
      if (!r.allotedDate) return;
      if (!byDate.has(r.allotedDate)) byDate.set(r.allotedDate, { target: 0, finalized: 0 });
      const entry = byDate.get(r.allotedDate);
      entry.target += Number(r.dashboardCount) || 0;
      entry.finalized += Number(r.finalCount) || 0;
    });

    const sortedDates = Array.from(byDate.keys()).sort();
    const displayDates = sortedDates.slice(-36);
    const labelsDaily = displayDates.map(formatShortDate);
    const targetData = displayDates.map((d) => byDate.get(d).target);
    const finalData = displayDates.map((d) => byDate.get(d).finalized);

    const ctxDaily = document.getElementById('dailyTargetChart').getContext('2d');
    if (state.charts.daily) state.charts.daily.destroy();
    state.charts.daily = new Chart(ctxDaily, {
      type: 'bar',
      data: {
        labels: labelsDaily,
        datasets: [
          {
            label: 'Dashboard Poles',
            data: targetData,
            backgroundColor: '#3b6fd4',
            hoverBackgroundColor: '#2352ac',
            borderColor: '#2b58b2',
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: 46
          },
          {
            label: 'Finalized Poles',
            data: finalData,
            backgroundColor: '#0e9f6e',
            hoverBackgroundColor: '#057a55',
            borderColor: '#0b825a',
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: 46
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            labels: { boxWidth: 12, font: { size: 11, weight: '600' }, usePointStyle: true, pointStyle: 'circle' }
          },
          tooltip: {
            backgroundColor: 'rgba(15, 23, 42, 0.94)',
            padding: 12,
            callbacks: {
              title: (items) => items.length ? `Allotted Date: ${formatDisplayDate(displayDates[items[0].dataIndex])}` : '',
              label: (ctx) => `  ${ctx.dataset.label}: ${formatIndianNumber(ctx.parsed.y)} poles`
            }
          }
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 10 }, maxRotation: 45, minRotation: 0 } },
          y: { beginAtZero: true, grid: { color: gridColor }, ticks: { font: { size: 10.5 }, callback: (v) => formatIndianNumber(v) } }
        }
      }
    });

    const sortedSections = [...sectionAggs].sort((a, b) => b.achievement - a.achievement).slice(0, 18);
    const sectionLabels = sortedSections.map((s) => s.section);
    const sectionVals = sortedSections.map((s) => Number(s.achievement.toFixed(1)));
    const sectionColors = sectionVals.map((v) => (v >= 90 ? '#059669' : v >= 65 ? '#f59e0b' : v >= 35 ? '#f97316' : '#ef4444'));

    const ctxSec = document.getElementById('sectionAchievementChart').getContext('2d');
    if (state.charts.section) state.charts.section.destroy();
    state.charts.section = new Chart(ctxSec, {
      type: 'bar',
      data: {
        labels: sectionLabels,
        datasets: [
          {
            label: 'Achievement %',
            data: sectionVals,
            backgroundColor: sectionColors,
            hoverBackgroundColor: sectionColors.map((c) => adjustColorBrightness(c, -12)),
            borderColor: sectionColors.map((c) => adjustColorBrightness(c, -22)),
            borderWidth: 1,
            borderRadius: 6,
            maxBarThickness: 46
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(15, 23, 42, 0.94)',
            padding: 12,
            callbacks: {
              title: (items) => items.length ? `Section: ${sortedSections[items[0].dataIndex].section}` : '',
              label: (ctx) => {
                const s = sortedSections[ctx.dataIndex];
                return [
                  `  Achievement: ${s.achievement.toFixed(1)}%`,
                  `  Finalized Poles: ${formatIndianNumber(s.finalized)}`,
                  `  Dashboard Poles: ${formatIndianNumber(s.target)}`,
                  `  DTRs Completed: ${s.completed} of ${s.total}`
                ];
              }
            }
          }
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 10 }, maxRotation: 35, minRotation: 0 } },
          y: { beginAtZero: true, suggestedMax: 100, grid: { color: gridColor }, ticks: { callback: (v) => `${v}%`, font: { size: 10.5 } } }
        }
      }
    });
  }

  /* ==========================================================================
     QC Employee Workspace (My QC Tasks — Edit Final Date & Pole Count Only)
     ========================================================================== */

  function renderQcTasksView() {
    const tbody = document.getElementById('qcTasksTableBody');
    if (!tbody || !state.currentUser) return;

    const all = state.allRecords;
    const myTasks = all.filter((r) => isTaskAssignedToCurrentUser(r));

    const completed = myTasks.filter((r) => (r.status || '').toUpperCase() === 'COMPLETED').length;
    const pending = myTasks.length - completed;
    const finalPoles = myTasks.reduce((s, r) => s + (Number(r.finalCount) || 0), 0);

    document.getElementById('qcStatAssigned').textContent = formatIndianNumber(myTasks.length);
    document.getElementById('qcStatCompleted').textContent = formatIndianNumber(completed);
    document.getElementById('qcStatPending').textContent = formatIndianNumber(pending);
    document.getElementById('qcStatFinalPoles').textContent = formatIndianNumber(finalPoles);
    document.getElementById('qcWorkspaceSubtitle').textContent =
      `Signed in as ${state.currentUser.name} (${state.currentUser.email}) • You can update Final Date, Poles Count (Final), and Reason on your assigned tasks.`;

    const pool = state.qcFilters.scope === 'ALL' ? all : myTasks;
    const q = (state.qcFilters.search || '').toLowerCase();
    const stFilter = state.qcFilters.status;

    const filtered = pool.filter((r) => {
      if (stFilter !== 'ALL' && (r.status || '').toUpperCase() !== stFilter) return false;
      if (!q) return true;
      return `${r.sno} ${r.section} ${r.dtrName} ${r.dtrCode} ${r.work} ${r.status} ${r.employees} ${r.reason}`.toLowerCase().includes(q);
    });

    document.getElementById('qcCountBadge').textContent = `Showing ${filtered.length} task(s)`;

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="13" class="center" style="padding:28px; color:var(--text-muted);">
        ${state.qcFilters.scope === 'MINE' ? 'No tasks are currently assigned to you by a Team Leader.' : 'No matching DTR records found.'}
      </td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((r) => {
      const assignedToMe = isTaskAssignedToCurrentUser(r);
      const st = (r.status || 'PROGRESS').toUpperCase();
      const validSt = ['COMPLETED', 'PROGRESS', 'HOLD', 'REJECTED'].includes(st) ? st : 'PROGRESS';
      return `
        <tr data-row="${escapeHtml(r.row)}">
          <td><strong>${escapeHtml(r.sno || r.row)}</strong></td>
          <td><strong>${escapeHtml(r.section || '-')}</strong></td>
          <td><strong>${escapeHtml(r.dtrName || '-')}</strong></td>
          <td><code>${escapeHtml(r.dtrCode || '-')}</code></td>
          <td>${escapeHtml(formatDisplayDate(r.allotedDate))}</td>
          <td class="qc-editable-cell">
            ${assignedToMe
              ? `<input type="date" class="inline-date-input js-qc-finished" value="${escapeHtml(r.finishedDate || '')}" aria-label="Final Date" />`
              : escapeHtml(formatDisplayDate(r.finishedDate))}
          </td>
          <td class="center">${workBadgeHtml(r.work)}</td>
          <td class="center"><span class="status-badge ${validSt.toLowerCase()}">${validSt}</span></td>
          <td>${employeeBadgeHtml(r.employees)}</td>
          <td class="num">${formatIndianNumber(r.dashboardCount || 0)}</td>
          <td class="num qc-editable-cell">
            ${assignedToMe
              ? `<input type="number" class="inline-num-input js-qc-final" value="${Number(r.finalCount) || 0}" min="0" aria-label="Poles Count Final" />`
              : `<strong>${formatIndianNumber(r.finalCount || 0)}</strong>`}
          </td>
          <td class="qc-editable-cell">
            ${assignedToMe
              ? `<input type="text" class="inline-text-input js-qc-reason" value="${escapeHtml(r.reason || '')}" placeholder="Reason / remarks" aria-label="Reason" />`
              : `<span style="display:inline-block;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(r.reason || '')}">${escapeHtml(r.reason || '—')}</span>`}
          </td>
          <td class="center">
            ${assignedToMe
              ? `<button type="button" class="row-save-btn js-qc-save-row"><i class="fa-solid fa-check"></i> Update</button>`
              : `<span style="color:var(--text-muted); font-size:11px;">Read-Only</span>`}
          </td>
        </tr>
      `;
    }).join('');
  }

  async function handleQcInlineSave(tr, btn) {
    if (!isQcEmployee()) return;
    const rowId = tr.getAttribute('data-row');
    const record = state.allRecords.find((r) => String(r.row) === String(rowId));
    if (!record || !isTaskAssignedToCurrentUser(record)) {
      showToast('You can only update tasks assigned to you.', 'error');
      return;
    }

    const finishedDate = tr.querySelector('.js-qc-finished').value;
    const finalCount = parseNumeric(tr.querySelector('.js-qc-final').value);
    const reason = tr.querySelector('.js-qc-reason').value.trim();

    btn.disabled = true;
    btn.textContent = 'Saving...';

    const res = await writeToGoogleSheet('qcUpdateRow', {
      data: { row: record.row, finishedDate, finalCount, reason }
    });

    if (res && res.ok) {
      record.finishedDate = finishedDate;
      record.finalCount = finalCount;
      record.reason = reason;
      record._pendingSync = Boolean(res.localSaved);
      showToast(
        res.localSaved
          ? `QC update saved for "${record.dtrName}" (Final Date: ${finishedDate || '—'}, Final Poles: ${finalCount}).`
          : `QC update synced to Google Sheet for "${record.dtrName}"!`,
        'success'
      );
    } else {
      showToast((res && res.error) || 'Failed to save QC update.', 'error');
    }

    tr.classList.remove('row-dirty');
    btn.classList.remove('dirty');
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-check"></i> Update';
    updateSyncStatusUI();
    renderAll();
  }

  function openQcUpdateModal(rowId) {
    if (!isQcEmployee()) return;
    const record = state.allRecords.find((r) => String(r.row) === String(rowId));
    if (!record || !isTaskAssignedToCurrentUser(record)) {
      showToast('You can only update Final Date, Pole Count & Reason on tasks assigned to you.', 'warn');
      return;
    }
    document.getElementById('qcModalRowId').value = record.row;
    document.getElementById('qcModalFinishedDate').value = record.finishedDate || '';
    document.getElementById('qcModalFinalCount').value = record.finalCount || 0;
    document.getElementById('qcModalReason').value = record.reason || '';
    document.getElementById('qcModalReadonlyInfo').innerHTML = `
      <div><span>Section</span><strong>${escapeHtml(record.section || '-')}</strong></div>
      <div><span>DTR Code</span><strong>${escapeHtml(record.dtrCode || '-')}</strong></div>
      <div><span>DTR Name</span><strong>${escapeHtml(record.dtrName || '-')}</strong></div>
      <div><span>Work / Status</span><strong>${escapeHtml(record.work)} &bull; ${escapeHtml(record.status)}</strong></div>
      <div><span>Allotted Date</span><strong>${escapeHtml(formatDisplayDate(record.allotedDate))}</strong></div>
      <div><span>Dashboard Target Poles</span><strong>${formatIndianNumber(record.dashboardCount || 0)}</strong></div>
    `;
    document.getElementById('qcUpdateModal').classList.add('open');
  }

  /* ==========================================================================
     Team & QC Performance Monitor (Admin & Team Leader)
     ========================================================================== */

  function renderTeamMonitorView() {
    const tbody = document.getElementById('tmEmployeeSummaryBody');
    if (!tbody) return;

    const records = getActiveRecords();
    const staff = state.assignableEmployees || [];

    const staffMap = new Map();
    staff.forEach((emp) => {
      staffMap.set(emp.name.toLowerCase(), {
        name: emp.name,
        email: emp.email,
        role: emp.role,
        rows: [],
        completed: 0,
        pending: 0,
        target: 0,
        finalized: 0
      });
    });

    let assignedTaskCount = 0;
    let unassignedTaskCount = 0;

    records.forEach((r) => {
      const empStr = String(r.employees || '').trim();
      if (!empStr) {
        unassignedTaskCount++;
        return;
      }
      assignedTaskCount++;
      const tokens = empStr.split(/[,;|]+/).map((t) => t.trim()).filter(Boolean);
      tokens.forEach((tok) => {
        const key = tok.toLowerCase();
        let entry = staffMap.get(key);
        if (!entry) {
          // Match by email if needed
          for (const val of staffMap.values()) {
            if (val.email.toLowerCase() === key) {
              entry = val;
              break;
            }
          }
        }
        if (!entry) {
          entry = {
            name: tok,
            email: '',
            role: 'qc_employee',
            rows: [],
            completed: 0,
            pending: 0,
            target: 0,
            finalized: 0
          };
          staffMap.set(key, entry);
        }
        entry.rows.push(r);
        if ((r.status || '').toUpperCase() === 'COMPLETED') entry.completed++;
        else entry.pending++;
        entry.target += Number(r.dashboardCount) || 0;
        entry.finalized += Number(r.finalCount) || 0;
      });
    });

    const list = Array.from(staffMap.values());
    const activeStaffCount = list.filter((e) => e.rows.length > 0).length;

    document.getElementById('tmStatEmployees').textContent = formatIndianNumber(list.length);
    document.getElementById('tmStatActiveStaff').textContent = formatIndianNumber(activeStaffCount);
    document.getElementById('tmStatAssignedTasks').textContent = formatIndianNumber(assignedTaskCount);
    document.getElementById('tmStatUnassignedTasks').textContent = formatIndianNumber(unassignedTaskCount);

    const q = (state.tmFilters.search || '').toLowerCase();
    const mode = state.tmFilters.mode;

    const visible = list
      .filter((e) => {
        if (mode === 'ASSIGNED' && e.rows.length === 0) return false;
        if (mode === 'IDLE' && e.rows.length > 0) return false;
        if (!q) return true;
        return `${e.name} ${e.email}`.toLowerCase().includes(q);
      })
      .sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));

    tbody.innerHTML = visible.map((e) => {
      const ach = e.target > 0 ? ((e.finalized / e.target) * 100).toFixed(1) : (e.rows.length > 0 ? ((e.completed / e.rows.length) * 100).toFixed(1) : '0.0');
      return `
        <tr>
          <td><strong>${escapeHtml(e.name)}</strong></td>
          <td>${escapeHtml(e.email || '—')}</td>
          <td class="center"><span class="role-pill ${escapeHtml(e.role)}">${escapeHtml(roleDisplayName(e.role))}</span></td>
          <td class="center"><strong>${e.rows.length}</strong></td>
          <td class="center"><span class="status-badge completed">${e.completed}</span></td>
          <td class="center"><span class="status-badge progress">${e.pending}</span></td>
          <td class="num">${formatIndianNumber(e.target)}</td>
          <td class="num"><strong>${formatIndianNumber(e.finalized)}</strong></td>
          <td class="center"><strong>${ach}%</strong></td>
          <td class="center">
            <button type="button" class="row-save-btn js-tm-drill" data-emp="${escapeHtml(e.name)}">View Tasks</button>
          </td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="10" class="center">No matching employees found</td></tr>`;

    tbody.querySelectorAll('.js-tm-drill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedTmEmployee = btn.getAttribute('data-emp');
        renderTmDrilldown(list);
      });
    });

    renderTmDrilldown(list);
  }

  function renderTmDrilldown(list) {
    const panel = document.getElementById('tmDrilldownPanel');
    if (!panel) return;
    if (!state.selectedTmEmployee) {
      panel.style.display = 'none';
      return;
    }
    const found = list.find((e) => e.name === state.selectedTmEmployee);
    if (!found) {
      panel.style.display = 'none';
      return;
    }
    panel.style.display = 'block';
    document.getElementById('tmDrilldownTitle').textContent = `${found.name} — ${found.rows.length} Assigned DTR Task(s)`;
    document.getElementById('tmDrilldownBody').innerHTML = found.rows.map((r) => `
      <tr>
        <td>${escapeHtml(r.sno || r.row)}</td>
        <td><strong>${escapeHtml(r.section)}</strong></td>
        <td><strong>${escapeHtml(r.dtrName)}</strong></td>
        <td><code>${escapeHtml(r.dtrCode)}</code></td>
        <td class="center">${workBadgeHtml(r.work)}</td>
        <td>${escapeHtml(formatDisplayDate(r.allotedDate))}</td>
        <td>${escapeHtml(formatDisplayDate(r.finishedDate))}</td>
        <td class="center"><span class="status-badge ${(r.status || 'progress').toLowerCase()}">${escapeHtml(r.status)}</span></td>
        <td class="num">${formatIndianNumber(r.dashboardCount)}</td>
        <td class="num"><strong>${formatIndianNumber(r.finalCount)}</strong></td>
        <td>${escapeHtml(r.reason || '—')}</td>
      </tr>
    `).join('') || `<tr><td colspan="11" class="center">No tasks assigned to ${escapeHtml(found.name)}</td></tr>`;
  }

  /* ==========================================================================
     Full DTR Details Directory View
     ========================================================================== */

  function renderDtrsDirectory() {
    const all = state.allRecords;
    const tableBody = document.getElementById('dtrsDirectoryBody');
    if (!tableBody) return;

    const uniqueSections = Array.from(new Set(all.map((r) => r.section).filter((c) => c && c !== '-'))).sort();
    const secFilterEl = document.getElementById('dtrsDirSectionFilter');
    if (secFilterEl) {
      const curr = state.dtrsDirFilters.section;
      secFilterEl.innerHTML = `<option value="ALL">All Sections (${uniqueSections.length})</option>` +
        uniqueSections.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      secFilterEl.value = uniqueSections.includes(curr) ? curr : 'ALL';
    }

    const uniqueEmps = Array.from(new Set(all.map((r) => r.employees).filter(Boolean))).sort();
    const empFilterEl = document.getElementById('dtrsDirEmployeeFilter');
    if (empFilterEl) {
      const currEmp = state.dtrsDirFilters.employee;
      empFilterEl.innerHTML = `<option value="ALL">All Employees</option><option value="UNASSIGNED">Unassigned Only</option>` +
        uniqueEmps.map((e) => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join('');
      empFilterEl.value = (currEmp === 'UNASSIGNED' || uniqueEmps.includes(currEmp)) ? currEmp : 'ALL';
    }

    const q = (state.dtrsDirFilters.search || '').toLowerCase();
    const secFilter = state.dtrsDirFilters.section;
    const empFilter = state.dtrsDirFilters.employee;
    const workFilter = state.dtrsDirFilters.work;
    const stFilter = state.dtrsDirFilters.status;

    let filtered = all.filter((r) => {
      if (secFilter !== 'ALL' && r.section !== secFilter) return false;
      if (empFilter === 'UNASSIGNED' && String(r.employees || '').trim() !== '') return false;
      if (empFilter !== 'ALL' && empFilter !== 'UNASSIGNED' && r.employees !== empFilter) return false;
      if (workFilter !== 'ALL' && (r.work || '').toUpperCase() !== workFilter) return false;
      if (stFilter !== 'ALL' && (r.status || '').toUpperCase() !== stFilter) return false;
      if (!q) return true;
      return `${r.sno} ${r.section} ${r.dtrName} ${r.dtrCode} ${r.work} ${r.status} ${r.employees} ${r.reason} ${r.allotedDate} ${r.finishedDate}`.toLowerCase().includes(q);
    });

    const { key, dir } = state.dtrsDirSort;
    const mult = dir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (key === 'sno' || key === 'row' || key === 'dashboardCount' || key === 'finalCount') {
        return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * mult;
      }
      return String(a[key] || '').localeCompare(String(b[key]) || '') * mult;
    });

    const countBadge = document.getElementById('dtrsDirCountBadge');
    if (countBadge) countBadge.textContent = `Showing ${filtered.length} of ${all.length} DTR records`;

    if (filtered.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="13" style="text-align:center; padding:30px; color:var(--text-muted); font-size:13px;">No DTR records match your search / filter criteria.</td></tr>`;
      return;
    }

    tableBody.innerHTML = filtered.map((r) => {
      const st = (r.status || 'PROGRESS').toUpperCase();
      const validSt = ['COMPLETED', 'PROGRESS', 'HOLD', 'REJECTED'].includes(st) ? st : 'PROGRESS';
      const pendingTag = r._pendingSync ? ' <span title="Queued for Google Sheet sync" style="color:#d97706;font-size:11px;">●</span>' : '';

      let actionCell = `<span style="color:var(--text-muted); font-size:12px;">Monitor</span>`;
      if (isTeamLeader()) {
        actionCell = `<button type="button" class="action-btn-pill edit-btn js-open-edit" data-row="${escapeHtml(r.row)}" title="Edit / Assign DTR">
          <i class="fa-solid fa-pen-to-square"></i> Edit
        </button>`;
      } else if (isQcEmployee()) {
        actionCell = isTaskAssignedToCurrentUser(r)
          ? `<button type="button" class="action-btn-pill edit-btn js-open-qc-modal" data-row="${escapeHtml(r.row)}" title="Update Final Date & Poles">
              <i class="fa-solid fa-clipboard-check"></i> Update QC
            </button>`
          : `<span style="color:var(--text-muted); font-size:12px;">Read-Only</span>`;
      }

      return `
        <tr data-row="${escapeHtml(r.row)}">
          <td><strong>${escapeHtml(r.sno || r.row)}</strong>${pendingTag}</td>
          <td><strong>${escapeHtml(r.section || '-')}</strong></td>
          <td>
            ${isTeamLeader() ? `
              <a href="javascript:void(0)" class="js-open-edit" data-row="${escapeHtml(r.row)}" style="font-weight:700; color:var(--text-dark); text-decoration:none;">
                ${escapeHtml(r.dtrName || '-')} <i class="fa-solid fa-pen" style="font-size:10px; color:#3b82f6; opacity:0.8; margin-left:4px;"></i>
              </a>
            ` : `<strong>${escapeHtml(r.dtrName || '-')}</strong>`}
          </td>
          <td><code>${escapeHtml(r.dtrCode || '-')}</code></td>
          <td>${escapeHtml(formatDisplayDate(r.allotedDate))}</td>
          <td>${escapeHtml(formatDisplayDate(r.finishedDate))}</td>
          <td class="center">${workBadgeHtml(r.work)}</td>
          <td class="center"><span class="status-badge ${validSt.toLowerCase()}">${validSt}</span></td>
          <td>${employeeBadgeHtml(r.employees)}</td>
          <td class="num">${formatIndianNumber(r.dashboardCount || 0)}</td>
          <td class="num"><strong>${formatIndianNumber(r.finalCount || 0)}</strong></td>
          <td style="max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(r.reason || '')}">
            ${escapeHtml(r.reason || '—')}
          </td>
          <td class="center">${actionCell}</td>
        </tr>
      `;
    }).join('');
  }

  /* ==========================================================================
     Month Wise / Week Wise / Date Wise / Section Wise Views
     ========================================================================== */

  function renderMonthWise() {
    const records = getActiveRecords();
    const map = new Map();

    records.forEach((r) => {
      const ym = r.allotedDate && r.allotedDate.length >= 7 ? r.allotedDate.slice(0, 7) : 'Unknown';
      if (!map.has(ym)) map.set(ym, { ym, total: 0, completed: 0, progress: 0, hold: 0, target: 0, finalized: 0 });
      const m = map.get(ym);
      m.total++;
      const st = (r.status || '').toUpperCase();
      if (st === 'COMPLETED') m.completed++;
      else if (st === 'PROGRESS') m.progress++;
      else m.hold++;
      m.target += Number(r.dashboardCount) || 0;
      m.finalized += Number(r.finalCount) || 0;
    });

    const months = Array.from(map.values()).sort((a, b) => a.ym.localeCompare(b.ym));
    document.getElementById('monthCountBadge').textContent = `${months.length} Months`;

    document.getElementById('monthTableBody').innerHTML = months.map((m) => {
      const ach = m.target > 0 ? ((m.finalized / m.target) * 100).toFixed(1) : '0.0';
      return `
        <tr>
          <td><strong>${escapeHtml(formatMonthLabel(m.ym))}</strong></td>
          <td class="center">${m.total}</td>
          <td class="center"><span class="status-badge completed">${m.completed}</span></td>
          <td class="center"><span class="status-badge progress">${m.progress}</span></td>
          <td class="center"><span class="status-badge hold">${m.hold}</span></td>
          <td class="num">${formatIndianNumber(m.target)}</td>
          <td class="num"><strong>${formatIndianNumber(m.finalized)}</strong></td>
          <td class="center"><strong>${ach}%</strong></td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="8" class="center">No monthly records available</td></tr>`;

    const gridColor = state.theme === 'dark' ? 'rgba(255,255,255,0.08)' : '#e9eff6';
    const ctx = document.getElementById('monthWiseChart').getContext('2d');
    if (state.charts.month) state.charts.month.destroy();
    state.charts.month = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: months.map((m) => formatMonthLabel(m.ym)),
        datasets: [
          { label: 'Dashboard Poles', data: months.map((m) => m.target), backgroundColor: '#3b6fd4', borderRadius: 5, maxBarThickness: 56 },
          { label: 'Finalized Poles', data: months.map((m) => m.finalized), backgroundColor: '#0e9f6e', borderRadius: 5, maxBarThickness: 56 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'top' } },
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: gridColor } } }
      }
    });
  }

  function renderWeekWise() {
    const records = getActiveRecords();
    const map = new Map();

    records.forEach((r) => {
      const ws = getWeekStart(r.allotedDate) || 'Unknown';
      if (!map.has(ws)) map.set(ws, { ws, total: 0, completed: 0, pending: 0, target: 0, finalized: 0 });
      const w = map.get(ws);
      w.total++;
      if ((r.status || '').toUpperCase() === 'COMPLETED') w.completed++;
      else w.pending++;
      w.target += Number(r.dashboardCount) || 0;
      w.finalized += Number(r.finalCount) || 0;
    });

    const weeks = Array.from(map.values()).sort((a, b) => a.ws.localeCompare(b.ws));
    document.getElementById('weekCountBadge').textContent = `${weeks.length} Weeks`;

    document.getElementById('weekTableBody').innerHTML = [...weeks].reverse().map((w) => {
      const end = w.ws !== 'Unknown' ? addDays(w.ws, 6) : '';
      const label = w.ws !== 'Unknown' ? `${formatDisplayDate(w.ws)} to ${formatDisplayDate(end)}` : 'Unknown';
      const ach = w.target > 0 ? ((w.finalized / w.target) * 100).toFixed(1) : '0.0';
      return `
        <tr>
          <td><strong>${escapeHtml(label)}</strong></td>
          <td class="center">${w.total}</td>
          <td class="center"><span class="status-badge completed">${w.completed}</span></td>
          <td class="center"><span class="status-badge hold">${w.pending}</span></td>
          <td class="num">${formatIndianNumber(w.target)}</td>
          <td class="num"><strong>${formatIndianNumber(w.finalized)}</strong></td>
          <td class="center"><strong>${ach}%</strong></td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="7" class="center">No weekly records available</td></tr>`;

    const gridColor = state.theme === 'dark' ? 'rgba(255,255,255,0.08)' : '#e9eff6';
    const ctx = document.getElementById('weekWiseChart').getContext('2d');
    if (state.charts.week) state.charts.week.destroy();
    state.charts.week = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: weeks.map((w) => (w.ws !== 'Unknown' ? formatShortDate(w.ws) : 'Unknown')),
        datasets: [
          { label: 'Target Poles', data: weeks.map((w) => w.target), backgroundColor: '#4f46e5', borderRadius: 4, maxBarThickness: 56 },
          { label: 'Finalized Poles', data: weeks.map((w) => w.finalized), backgroundColor: '#10b981', borderRadius: 4, maxBarThickness: 56 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'top' } },
        scales: { x: { grid: { display: false }, ticks: { maxRotation: 45 } }, y: { beginAtZero: true, grid: { color: gridColor } } }
      }
    });
  }

  function renderRowActionHtml(r) {
    if (isTeamLeader()) {
      return `<button type="button" class="action-btn-pill edit-btn js-open-edit" data-row="${escapeHtml(r.row)}" title="Edit DTR Details"><i class="fa-solid fa-pen-to-square"></i> Edit</button>`;
    }
    if (isQcEmployee() && isTaskAssignedToCurrentUser(r)) {
      return `<button type="button" class="action-btn-pill edit-btn js-open-qc-modal" data-row="${escapeHtml(r.row)}" title="Update Final Date & Poles"><i class="fa-solid fa-clipboard-check"></i> Update QC</button>`;
    }
    return `<span style="color:var(--text-muted); font-size:12px;">—</span>`;
  }

  function renderDateWise() {
    const records = getActiveRecords();
    const uniqueDates = Array.from(new Set(records.map((r) => r.allotedDate).filter(Boolean))).sort().reverse();
    const sel = document.getElementById('dateWiseSelect');

    if (state.dateWiseSelected === 'LATEST' || (state.dateWiseSelected !== 'ALL' && !uniqueDates.includes(state.dateWiseSelected))) {
      state.dateWiseSelected = uniqueDates[0] || 'ALL';
    }

    sel.innerHTML = `<option value="ALL">All Dates (${uniqueDates.length})</option>` +
      uniqueDates.map((d) => `<option value="${d}">${formatDisplayDate(d)}</option>`).join('');
    sel.value = state.dateWiseSelected;

    const filtered = state.dateWiseSelected === 'ALL'
      ? [...records].sort((a, b) => (b.allotedDate || '').localeCompare(a.allotedDate || ''))
      : records.filter((r) => r.allotedDate === state.dateWiseSelected);

    const totalDash = filtered.reduce((s, r) => s + (Number(r.dashboardCount) || 0), 0);
    const totalFinal = filtered.reduce((s, r) => s + (Number(r.finalCount) || 0), 0);
    const completed = filtered.filter((r) => (r.status || '').toUpperCase() === 'COMPLETED').length;

    document.getElementById('dateWiseStats').innerHTML = `
      <div class="admin-stat-box blue"><div class="as-label">DTR Records</div><div class="as-val">${filtered.length}</div></div>
      <div class="admin-stat-box green"><div class="as-label">Completed</div><div class="as-val">${completed}</div></div>
      <div class="admin-stat-box lavender"><div class="as-label">Dashboard Poles</div><div class="as-val">${formatIndianNumber(totalDash)}</div></div>
      <div class="admin-stat-box mint"><div class="as-label">Finalized Poles</div><div class="as-val">${formatIndianNumber(totalFinal)}</div></div>
    `;

    document.getElementById('dateTableBody').innerHTML = filtered.map((r) => `
      <tr data-row="${escapeHtml(r.row)}">
        <td>${escapeHtml(r.sno)}</td>
        <td>${escapeHtml(formatDisplayDate(r.allotedDate))}</td>
        <td>${escapeHtml(formatDisplayDate(r.finishedDate))}</td>
        <td><strong>${escapeHtml(r.section)}</strong></td>
        <td>${escapeHtml(r.dtrName)}</td>
        <td><code>${escapeHtml(r.dtrCode)}</code></td>
        <td class="center">${workBadgeHtml(r.work)}</td>
        <td class="center"><span class="status-badge ${(r.status || 'progress').toLowerCase()}">${escapeHtml(r.status)}</span></td>
        <td>${employeeBadgeHtml(r.employees)}</td>
        <td class="num">${formatIndianNumber(r.dashboardCount)}</td>
        <td class="num"><strong>${formatIndianNumber(r.finalCount)}</strong></td>
        <td>${escapeHtml(r.reason || '—')}</td>
        <td class="center">${renderRowActionHtml(r)}</td>
      </tr>
    `).join('') || `<tr><td colspan="13" class="center">No DTR records for selected date</td></tr>`;
  }

  function renderSectionWise() {
    const records = getActiveRecords();
    const aggs = computeSectionAggregates(records).sort((a, b) => b.total - a.total);

    const filterSel = document.getElementById('sectionFilterSelect');
    const prevVal = state.sectionFilter;
    filterSel.innerHTML = `<option value="ALL">All Sections (${aggs.length})</option>` +
      aggs.map((s) => `<option value="${escapeHtml(s.section)}">${escapeHtml(s.section)}</option>`).join('');
    filterSel.value = aggs.some((s) => s.section === prevVal) ? prevVal : 'ALL';

    const q = state.sectionSearch.toLowerCase();
    const visible = aggs.filter((s) => {
      if (state.sectionFilter !== 'ALL' && s.section !== state.sectionFilter) return false;
      if (!q) return true;
      return s.section.toLowerCase().includes(q) ||
        s.rows.some((r) => (r.dtrName || '').toLowerCase().includes(q) || (r.dtrCode || '').toLowerCase().includes(q));
    });

    document.getElementById('sectionSummaryBody').innerHTML = visible.map((s) => `
      <tr>
        <td><strong>${escapeHtml(s.section)}</strong></td>
        <td class="center">${s.total}</td>
        <td class="center"><span class="status-badge completed">${s.completed}</span></td>
        <td class="center"><span class="status-badge progress">${s.progress}</span></td>
        <td class="center"><span class="status-badge hold">${s.hold}</span></td>
        <td class="num">${formatIndianNumber(s.target)}</td>
        <td class="num"><strong>${formatIndianNumber(s.finalized)}</strong></td>
        <td class="center"><strong>${s.achievement.toFixed(1)}%</strong></td>
        <td class="center"><button class="row-save-btn" data-view-section="${escapeHtml(s.section)}">View DTRs</button></td>
      </tr>
    `).join('') || `<tr><td colspan="9" class="center">No sections match your search</td></tr>`;

    document.querySelectorAll('[data-view-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedDrilldownSection = btn.getAttribute('data-view-section');
        renderSectionDrilldown(aggs);
      });
    });

    renderSectionDrilldown(aggs);
  }

  function renderSectionDrilldown(aggs) {
    const panel = document.getElementById('sectionDrilldownPanel');
    if (!state.selectedDrilldownSection) {
      panel.style.display = 'none';
      return;
    }
    const found = aggs.find((s) => s.section === state.selectedDrilldownSection);
    if (!found) {
      panel.style.display = 'none';
      return;
    }
    panel.style.display = 'block';
    document.getElementById('sectionDrilldownTitle').textContent = `${found.section} — ${found.rows.length} DTR Records`;
    document.getElementById('sectionDrilldownBody').innerHTML = found.rows.map((r) => `
      <tr data-row="${escapeHtml(r.row)}">
        <td>${escapeHtml(r.sno)}</td>
        <td><strong>${escapeHtml(r.dtrName)}</strong></td>
        <td><code>${escapeHtml(r.dtrCode)}</code></td>
        <td class="center">${workBadgeHtml(r.work)}</td>
        <td>${escapeHtml(formatDisplayDate(r.allotedDate))}</td>
        <td>${escapeHtml(formatDisplayDate(r.finishedDate))}</td>
        <td class="center"><span class="status-badge ${(r.status || 'progress').toLowerCase()}">${escapeHtml(r.status)}</span></td>
        <td>${employeeBadgeHtml(r.employees)}</td>
        <td class="num">${formatIndianNumber(r.dashboardCount)}</td>
        <td class="num"><strong>${formatIndianNumber(r.finalCount)}</strong></td>
        <td>${escapeHtml(r.reason || '—')}</td>
        <td class="center">${renderRowActionHtml(r)}</td>
      </tr>
    `).join('') || `<tr><td colspan="12" class="center">No DTRs for this section</td></tr>`;
  }

  /* ==========================================================================
     Network Data Model Explorer (LT Network & HT Network Schema Tabs)
     ========================================================================== */

  function parseDataModelRows(rawRows) {
    const rows = [];
    let lastAsset = '';
    let lastFc = '';
    let lastGeom = '';
    let lastField = '';
    let lastAlias = '';
    let lastMo = '';

    for (let i = 0; i < rawRows.length; i++) {
      const c = rawRows[i];
      if (!c || !c.some((v) => v && String(v).trim() !== '')) continue;
      const asset = String(c[1] || '').trim();
      const fc = String(c[2] || '').trim();
      const geom = String(c[3] || '').trim();
      const field = String(c[4] || '').trim();
      const alias = String(c[5] || '').trim();
      const mo = String(c[8] || '').trim();

      if (asset) lastAsset = asset;
      if (fc) lastFc = fc;
      if (geom) lastGeom = geom;
      if (field) lastField = field;
      if (alias) lastAlias = alias;
      if (mo) lastMo = mo;

      rows.push({
        sno: String(c[0] || '').trim(),
        asset,
        fc,
        geom,
        field,
        alias,
        enumVal: String(c[6] || '').trim(),
        domainName: String(c[7] || '').trim(),
        mo,
        dataType: String(c[9] || '').trim(),
        length: String(c[10] || '').trim(),
        remarks: String(c[11] || '').trim(),
        effAsset: asset || lastAsset,
        effFc: fc || lastFc,
        effGeom: geom || lastGeom,
        effField: field || lastField,
        effAlias: alias || lastAlias,
        effMo: mo || lastMo
      });
    }
    return rows;
  }

  function loadBundledDataModel(tabKey) {
    const bundle = window.GIS_NETWORK_DATA_MODEL;
    if (!bundle) return null;
    const raw = tabKey === 'ht' ? bundle.ht : bundle.lt;
    if (!Array.isArray(raw) || raw.length === 0) return null;
    return parseDataModelRows(raw);
  }

  async function fetchDataModelTab(tabKey) {
    const cacheKey = tabKey === 'ht' ? 'htRows' : 'ltRows';
    const bundled = loadBundledDataModel(tabKey);
    if (bundled && bundled.length > 0) {
      state.dataModel[cacheKey] = bundled;
    } else {
      state.dataModel[cacheKey] = [];
    }
    renderDataModel();
  }

  function renderDataModel() {
    const active = state.dataModel.activeTab;
    const rows = state.dataModel[active === 'ht' ? 'htRows' : 'ltRows'] || [];

    const btnLt = document.getElementById('btnModelLt');
    const btnHt = document.getElementById('btnModelHt');
    if (btnLt) btnLt.className = `tool-btn ${active === 'lt' ? 'primary' : ''}`;
    if (btnHt) btnHt.className = `tool-btn ${active === 'ht' ? 'primary' : ''}`;

    const assetFieldCounts = new Map();
    rows.forEach((r) => {
      if (!r.effAsset) return;
      if (!assetFieldCounts.has(r.effAsset)) assetFieldCounts.set(r.effAsset, { rows: 0, fields: 0 });
      const entry = assetFieldCounts.get(r.effAsset);
      entry.rows += 1;
      if (r.field) entry.fields += 1;
    });

    const assets = Array.from(assetFieldCounts.keys()).sort();
    const geoms = Array.from(new Set(rows.map((r) => r.effGeom).filter(Boolean))).sort();

    const pillsEl = document.getElementById('dmAssetPills');
    if (pillsEl) {
      pillsEl.innerHTML = `<button type="button" class="asset-pill ${state.dataModel.asset === 'ALL' ? 'active' : ''}" data-dm-asset="ALL">All Assets <span class="asset-pill-count">${assets.length}</span></button>` +
        assets.map((a) => {
          const info = assetFieldCounts.get(a);
          return `<button type="button" class="asset-pill ${state.dataModel.asset === a ? 'active' : ''}" data-dm-asset="${escapeHtml(a)}">${escapeHtml(a)} <span class="asset-pill-count">${info.fields}</span></button>`;
        }).join('');

      pillsEl.querySelectorAll('[data-dm-asset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.dataModel.asset = btn.getAttribute('data-dm-asset');
          state.dataModel.showAll = false;
          renderDataModel();
        });
      });
    }

    const assetSel = document.getElementById('dmAssetFilter');
    if (assetSel) {
      const prev = state.dataModel.asset;
      assetSel.innerHTML = `<option value="ALL">All Network Assets (${assets.length})</option>` +
        assets.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
      assetSel.value = assets.includes(prev) ? prev : 'ALL';
    }

    const geomSel = document.getElementById('dmGeomFilter');
    if (geomSel) {
      const prev = state.dataModel.geom;
      geomSel.innerHTML = `<option value="ALL">All Geometries (${geoms.length})</option>` +
        geoms.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join('');
      geomSel.value = geoms.includes(prev) ? prev : 'ALL';
    }

    const fieldRows = rows.filter((r) => r.field);
    const mandatoryCount = fieldRows.filter((r) => r.mo.toUpperCase() === 'M').length;
    const optionalCount = fieldRows.filter((r) => r.mo.toUpperCase() === 'O').length;

    const statsEl = document.getElementById('dmStatsGrid');
    if (statsEl) {
      statsEl.innerHTML = `
        <div class="admin-stat-box blue"><div class="as-label">Network Assets</div><div class="as-val">${assets.length}</div></div>
        <div class="admin-stat-box lavender"><div class="as-label">Total Fields</div><div class="as-val">${formatIndianNumber(fieldRows.length)}</div></div>
        <div class="admin-stat-box green"><div class="as-label">Mandatory (M)</div><div class="as-val">${formatIndianNumber(mandatoryCount)}</div></div>
        <div class="admin-stat-box mint"><div class="as-label">Total Spec Rows</div><div class="as-val">${formatIndianNumber(rows.length)} <span style="font-size:11px;font-weight:600;">(${optionalCount} Opt)</span></div></div>
      `;
    }

    const q = (state.dataModel.search || '').toLowerCase();
    const aFilter = state.dataModel.asset;
    const gFilter = state.dataModel.geom;
    const moFilter = state.dataModel.mo;

    const filtered = rows.filter((r) => {
      if (aFilter !== 'ALL' && r.effAsset !== aFilter) return false;
      if (gFilter !== 'ALL' && r.effGeom !== gFilter) return false;
      if (moFilter !== 'ALL' && r.effMo.toUpperCase() !== moFilter) return false;
      if (!q) return true;
      return `${r.effAsset} ${r.effFc} ${r.effGeom} ${r.effField} ${r.effAlias} ${r.enumVal} ${r.domainName} ${r.dataType} ${r.remarks}`.toLowerCase().includes(q);
    });

    const limit = state.dataModel.showAll ? filtered.length : 400;
    const slice = filtered.slice(0, limit);

    const badge = document.getElementById('dmCountBadge');
    const showAllBtn = document.getElementById('btnDmShowAll');
    if (badge) {
      badge.textContent = filtered.length > limit
        ? `Showing first ${limit} of ${formatIndianNumber(filtered.length)} matching rows`
        : `Showing ${formatIndianNumber(filtered.length)} of ${formatIndianNumber(rows.length)} rows`;
    }
    if (showAllBtn) {
      if (filtered.length > 400) {
        showAllBtn.style.display = 'inline-flex';
        showAllBtn.textContent = state.dataModel.showAll ? 'Show First 400' : `Show All ${formatIndianNumber(filtered.length)} Rows`;
      } else {
        showAllBtn.style.display = 'none';
      }
    }

    const tbody = document.getElementById('dmTableBody');
    if (!tbody) return;
    if (!slice.length) {
      tbody.innerHTML = `<tr><td colspan="12" class="center" style="padding:24px; color:var(--text-muted);">No matching schema rows found.</td></tr>`;
      return;
    }

    tbody.innerHTML = slice.map((r) => `
      <tr>
        <td>${escapeHtml(r.sno)}</td>
        <td><strong>${escapeHtml(r.asset || '↳ ' + r.effAsset)}</strong></td>
        <td>${escapeHtml(r.fc)}</td>
        <td class="center">${r.geom ? `<span class="geom-badge">${escapeHtml(r.geom)}</span>` : ''}</td>
        <td><code>${escapeHtml(r.field)}</code></td>
        <td>${escapeHtml(r.alias)}</td>
        <td>${escapeHtml(r.enumVal)}</td>
        <td>${escapeHtml(r.domainName)}</td>
        <td class="center">${r.mo ? `<span class="mo-badge ${r.mo.toLowerCase() === 'm' ? 'm' : 'o'}">${escapeHtml(r.mo)}</span>` : ''}</td>
        <td>${escapeHtml(r.dataType)}</td>
        <td>${escapeHtml(r.length)}</td>
        <td style="max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(r.remarks)}">${escapeHtml(r.remarks)}</td>
      </tr>
    `).join('');
  }

  function exportDataModelCSV() {
    const active = state.dataModel.activeTab;
    const rows = state.dataModel[active === 'ht' ? 'htRows' : 'ltRows'] || [];
    const headers = ['SNO', 'Network Asset (ObjectName)', 'Feature Class (Alias Name)', 'Geometry', 'FieldNameinDatabase', 'Alias Name', 'Enumerator List', 'DomainName', 'M/O', 'Data Type', 'Length', 'Remarks'];
    const lines = [headers.join(',')];
    rows.forEach((r) => {
      const vals = [r.sno, r.asset, r.fc, r.geom, r.field, r.alias, r.enumVal, r.domainName, r.mo, r.dataType, r.length, r.remarks];
      lines.push(vals.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
    });
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Network_Data_Model_${active.toUpperCase()}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${formatIndianNumber(rows.length)} ${active.toUpperCase()} schema rows to CSV`, 'success');
  }

  function exportDataModelExcel() {
    if (typeof XLSX === 'undefined') {
      showToast('Excel library is still loading. Try CSV export or retry.', 'warn');
      return;
    }
    const active = state.dataModel.activeTab;
    const rows = (state.dataModel[active === 'ht' ? 'htRows' : 'ltRows'] || []).map((r) => ({
      SNO: r.sno,
      'Network Asset (ObjectName)': r.asset,
      'Feature Class (Alias Name)': r.fc,
      Geometry: r.geom,
      FieldNameinDatabase: r.field,
      'Alias Name': r.alias,
      'Enumerator List': r.enumVal,
      DomainName: r.domainName,
      'M/O': r.mo,
      'Data Type': r.dataType,
      Length: r.length,
      Remarks: r.remarks
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${active.toUpperCase()} Network Model`);
    XLSX.writeFile(wb, `Network_Data_Model_${active.toUpperCase()}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    showToast(`Exported ${formatIndianNumber(rows.length)} ${active.toUpperCase()} schema rows to Excel`, 'success');
  }

  /* ==========================================================================
     Admin Monitoring, Activity Logs & User Database UI
     ========================================================================== */

  function renderAdminMonitorStats() {
    const el = document.getElementById('adminMonitorStats');
    if (!el) return;
    const totalDtrs = state.allRecords.length;
    const assigned = state.allRecords.filter((r) => String(r.employees || '').trim() !== '').length;
    const totalUsers = state.allUsers.length || state.assignableEmployees.length;
    const pwdChanges = state.passwordAudit.filter((p) => p.change_type !== 'seed').length;

    el.innerHTML = `
      <div class="admin-stat-box blue"><div class="as-label">Total DTR Tasks</div><div class="as-val">${formatIndianNumber(totalDtrs)}</div></div>
      <div class="admin-stat-box green"><div class="as-label">Assigned to QC</div><div class="as-val">${formatIndianNumber(assigned)}</div></div>
      <div class="admin-stat-box lavender"><div class="as-label">Registered Users</div><div class="as-val">${formatIndianNumber(totalUsers)}</div></div>
      <div class="admin-stat-box mint"><div class="as-label">Password Updates</div><div class="as-val">${formatIndianNumber(pwdChanges)}</div></div>
    `;
  }

  function renderActivityLogs() {
    const tbody = document.getElementById('activityLogsBody');
    if (!tbody) return;
    const logs = state.activityLogs || [];
    if (!logs.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="center" style="padding:20px;">No activity logs recorded yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = logs.map((l) => {
      const act = String(l.action || '').toUpperCase();
      const cls = act.includes('LOGIN') ? 'login'
        : act.includes('PASSWORD') ? 'pwd'
        : act.includes('QC') ? 'qc'
        : act.includes('TL') ? 'tl'
        : 'admin';
      return `
        <tr>
          <td style="white-space:nowrap;">${escapeHtml(formatTimestamp(l.created_at))}</td>
          <td><strong>${escapeHtml(l.actor_name)}</strong><br><span style="font-size:10.5px;color:var(--text-muted);">${escapeHtml(l.actor_email || '')}</span></td>
          <td class="center"><span class="role-pill ${escapeHtml(l.actor_role)}">${escapeHtml(roleDisplayName(l.actor_role))}</span></td>
          <td class="center"><span class="activity-badge ${cls}">${escapeHtml(act)}</span></td>
          <td><code>${escapeHtml(l.target || '—')}</code></td>
          <td>${escapeHtml(l.details || '—')}</td>
        </tr>
      `;
    }).join('');
  }

  function renderUsersDbTable() {
    const tbody = document.getElementById('usersDbTableBody');
    if (!tbody) return;
    const q = (state.usersFilters.search || '').toLowerCase();
    const roleFilter = state.usersFilters.role;

    const filtered = (state.allUsers || []).filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      return `${u.name} ${u.email} ${u.username} ${u.role}`.toLowerCase().includes(q);
    });

    const badge = document.getElementById('usersDbCountBadge');
    if (badge) badge.textContent = `Showing ${filtered.length} of ${state.allUsers.length} users in SQLite DB`;

    tbody.innerHTML = filtered.map((u) => {
      const isSelf = state.currentUser && Number(state.currentUser.id) === Number(u.id);
      return `
        <tr data-user-id="${u.id}">
          <td><strong>${escapeHtml(u.name)}</strong> ${u.mustChangePassword ? '<span title="Initial / reset password not yet changed by user" style="color:#d97706;font-size:10px;">(Temp Pwd)</span>' : ''}</td>
          <td>${escapeHtml(u.email)}</td>
          <td><code>${escapeHtml(u.username)}</code></td>
          <td class="center">
            <select class="inline-work-select js-user-role" data-user-id="${u.id}" ${isSelf ? 'disabled title="Cannot change your own Admin role"' : ''}>
              <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
              <option value="team_leader" ${u.role === 'team_leader' ? 'selected' : ''}>Team Leader</option>
              <option value="qc_employee" ${u.role === 'qc_employee' ? 'selected' : ''}>QC Employee</option>
            </select>
          </td>
          <td class="center">
            <button type="button" class="status-badge ${u.isActive ? 'completed' : 'rejected'} js-toggle-user-active"
              data-user-id="${u.id}" data-active="${u.isActive ? '1' : '0'}"
              ${isSelf ? 'disabled' : ''} style="border:none; cursor:${isSelf ? 'default' : 'pointer'};">
              ${u.isActive ? 'ACTIVE' : 'INACTIVE'}
            </button>
          </td>
          <td style="white-space:nowrap;">${escapeHtml(formatTimestamp(u.lastLoginAt))}</td>
          <td style="white-space:nowrap;">${escapeHtml(formatTimestamp(u.updatedAt))}</td>
          <td class="center">
            <div class="action-btn-group">
              <button type="button" class="action-btn-pill edit-btn js-reset-user-pwd" data-user-id="${u.id}" data-user-label="${escapeHtml(u.name)} (${escapeHtml(u.email)})">
                <i class="fa-solid fa-key"></i> Reset Pwd
              </button>
              ${!isSelf ? `
                <button type="button" class="action-btn-pill del-btn js-delete-user" data-user-id="${u.id}" data-user-name="${escapeHtml(u.name)}">
                  <i class="fa-solid fa-trash"></i>
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="8" class="center" style="padding:20px;">No users match filter criteria.</td></tr>`;
  }

  function renderPasswordAudit() {
    const tbody = document.getElementById('passwordAuditBody');
    if (!tbody) return;
    const rows = state.passwordAudit || [];
    tbody.innerHTML = rows.map((p) => `
      <tr>
        <td><strong>${escapeHtml(p.user_name)}</strong></td>
        <td>${escapeHtml(p.user_email)}</td>
        <td class="center"><span class="role-pill ${escapeHtml(p.user_role)}">${escapeHtml(roleDisplayName(p.user_role))}</span></td>
        <td class="center"><span class="activity-badge pwd">${escapeHtml(p.change_type)}</span></td>
        <td>${escapeHtml(p.changed_by)}</td>
        <td style="white-space:nowrap;">${escapeHtml(formatTimestamp(p.changed_at))}</td>
      </tr>
    `).join('') || `<tr><td colspan="6" class="center">No password audit entries yet.</td></tr>`;
  }

  /* ==========================================================================
     Password Update Integration (All Roles -> SQLite DB)
     ========================================================================== */

  async function submitSelfPasswordChange(currentPassword, newPassword, confirmPassword) {
    if (!currentPassword || !newPassword) {
      showToast('Please enter both current and new passwords.', 'error');
      return false;
    }
    if (newPassword.length < 4) {
      showToast('New password must be at least 4 characters long.', 'error');
      return false;
    }
    if (newPassword !== confirmPassword) {
      showToast('New password and confirmation do not match.', 'error');
      return false;
    }

    try {
      const res = await fetch(CONFIG.apiUsersEndpoint, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'changePassword',
          currentPassword,
          newPassword
        })
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        if (json.user && state.currentUser) {
          state.currentUser = { ...state.currentUser, ...json.user };
          sessionStorage.setItem(CONFIG.storageKeys.session, JSON.stringify({
            user: state.currentUser,
            token: state.authToken
          }));
        }
        showToast('Password updated in database! Use your new password on your next sign-in.', 'success');
        if (isAdmin()) {
          fetchUsersDb();
          fetchActivityAndAuditLogs();
        }
        return true;
      }
      showToast(json.error || 'Failed to update password.', 'error');
      return false;
    } catch (err) {
      showToast(`Error updating password: ${err.message}`, 'error');
      return false;
    }
  }

  /* ==========================================================================
     Theme Management System (Light / Dark Mode)
     ========================================================================== */

  function applyTheme(themeName, save = true) {
    const validTheme = themeName === 'dark' ? 'dark' : 'light';
    state.theme = validTheme;
    document.documentElement.setAttribute('data-theme', validTheme);

    const hIcon = document.getElementById('headerThemeToggleIcon');
    const hText = document.getElementById('headerThemeToggleText');
    if (hIcon) hIcon.className = validTheme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
    if (hText) hText.textContent = validTheme === 'dark' ? 'Light' : 'Dark';

    const pIcon = document.getElementById('portalThemeToggleIcon');
    if (pIcon) pIcon.className = validTheme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';

    const cardLight = document.getElementById('themeChoiceLight');
    const cardDark = document.getElementById('themeChoiceDark');
    if (cardLight) cardLight.classList.toggle('active', validTheme === 'light');
    if (cardDark) cardDark.classList.toggle('active', validTheme === 'dark');

    const themeBadge = document.getElementById('themeActiveBadge');
    if (themeBadge) {
      if (validTheme === 'dark') {
        themeBadge.textContent = 'DARK THEME';
        themeBadge.style.background = '#312e81';
        themeBadge.style.color = '#c7d2fe';
      } else {
        themeBadge.textContent = 'LIGHT THEME';
        themeBadge.style.background = '#e0e7ff';
        themeBadge.style.color = '#4338ca';
      }
    }

    if (typeof Chart !== 'undefined') {
      const isDark = validTheme === 'dark';
      Chart.defaults.color = isDark ? '#cbd5e1' : '#475569';
      Chart.defaults.borderColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)';
      if (state.charts.daily || state.charts.month || state.charts.week) {
        try {
          renderOverview();
          renderMonthWise();
          renderWeekWise();
        } catch { /* ignore */ }
      }
    }

    if (save) localStorage.setItem(CONFIG.storageKeys.theme, validTheme);
  }

  function toggleTheme() {
    const nextTheme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme, true);
    showToast(`Switched to ${nextTheme === 'dark' ? 'Dark' : 'Light'} theme!`, 'info');
  }

  /* ==========================================================================
     Authentication, Role UI Configuration & Party Welcome
     ========================================================================== */

  async function authenticateCredentials(identifier, password, role) {
    try {
      const res = await fetch(CONFIG.apiAuthEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: identifier, password, role })
      });
      const json = await res.json();
      if (res.ok && json && json.authenticated && json.user && json.token) {
        return { ok: true, user: json.user, token: json.token };
      }
      return { ok: false, error: (json && json.error) || 'Invalid credentials.' };
    } catch (err) {
      return { ok: false, error: `Authentication service unavailable: ${err.message}` };
    }
  }

  function triggerWelcomePartyBlast(user) {
    try {
      if (typeof window.confetti === 'function') {
        window.confetti({ particleCount: 70, angle: 60, spread: 60, origin: { x: 0.05, y: 0.75 } });
        window.confetti({ particleCount: 70, angle: 120, spread: 60, origin: { x: 0.95, y: 0.75 } });
      }
    } catch { /* ignore */ }
    showPartyWelcomeModal(user);
  }

  function showPartyWelcomeModal(user) {
    const existing = document.getElementById('partyWelcomeModal');
    if (existing) existing.remove();

    const banner = document.createElement('div');
    banner.id = 'partyWelcomeModal';
    banner.className = 'party-welcome-banner';
    const roleLabel = roleDisplayName(user.role);
    const subDesc = user.role === 'admin'
      ? 'Full Monitoring, Activity Audit & User Password Database'
      : user.role === 'team_leader'
        ? 'Full DTR CRUD & QC Employee Task Assignment'
        : 'Assigned QC Tasks: Update Final Date & Pole Count';

    banner.innerHTML = `
      <div class="party-welcome-box">
        <div class="party-emoji-blast">🎉</div>
        <div>
          <h3 class="party-title">Welcome, ${escapeHtml(user.name || user.username)}!</h3>
          <p class="party-subtitle">
            Signed in as <span class="party-role-tag">${escapeHtml(roleLabel)}</span> &bull; ${escapeHtml(subDesc)}
          </p>
        </div>
        <button type="button" class="party-close-btn" title="Dismiss">&times;</button>
      </div>
    `;

    document.body.appendChild(banner);
    const closeBtn = banner.querySelector('.party-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        banner.classList.add('closing');
        setTimeout(() => banner.remove(), 400);
      });
    }
    setTimeout(() => {
      if (document.body.contains(banner)) {
        banner.classList.add('closing');
        setTimeout(() => banner.remove(), 400);
      }
    }, 4500);
  }

  function configureRoleWorkspaceUI() {
    const role = getUserRole();
    const qcTabBtn = document.getElementById('qcTasksViewTabBtn');
    const tmTabBtn = document.getElementById('teamMonitorViewTabBtn');
    const adminTabBtn = document.getElementById('adminViewTabBtn');
    const adminTabTitle = document.getElementById('adminViewTabTitle');
    const adminTabSub = document.getElementById('adminViewTabSub');
    const addDirBtn = document.getElementById('btnAddNewDtrFromDirectory');
    const addWorkspaceBtn = document.getElementById('btnOpenAddDtr');
    const resetBtn = document.getElementById('btnResetWorkspace');

    const subRecordsBtn = document.getElementById('subTabRecordsBtn');
    const subMonitorBtn = document.getElementById('subTabMonitorBtn');
    const subUsersBtn = document.getElementById('subTabUsersBtn');
    const subSyncBtn = document.getElementById('subTabSyncBtn');
    const subAuthBtn = document.getElementById('subTabAuthBtn');

    if (qcTabBtn) qcTabBtn.style.display = role === 'qc_employee' ? 'flex' : 'none';
    if (tmTabBtn) tmTabBtn.style.display = (role === 'admin' || role === 'team_leader') ? 'flex' : 'none';
    if (adminTabBtn) adminTabBtn.style.display = (role === 'admin' || role === 'team_leader') ? 'flex' : 'none';

    if (addDirBtn) addDirBtn.style.display = role === 'team_leader' ? 'inline-flex' : 'none';
    if (addWorkspaceBtn) addWorkspaceBtn.style.display = role === 'team_leader' ? 'inline-flex' : 'none';
    if (resetBtn) resetBtn.style.display = (role === 'admin' || role === 'team_leader') ? 'inline-flex' : 'none';

    if (role === 'admin') {
      if (adminTabTitle) adminTabTitle.textContent = 'Admin Monitor & DB';
      if (adminTabSub) adminTabSub.textContent = 'Users, passwords & logs';
      if (subRecordsBtn) subRecordsBtn.style.display = 'none';
      if (subMonitorBtn) subMonitorBtn.style.display = 'inline-flex';
      if (subUsersBtn) subUsersBtn.style.display = 'inline-flex';
      if (subSyncBtn) subSyncBtn.style.display = 'inline-flex';
      if (subAuthBtn) subAuthBtn.style.display = 'inline-flex';
      switchAdminSubTab('monitor');
    } else if (role === 'team_leader') {
      if (adminTabTitle) adminTabTitle.textContent = 'TL Task Manager';
      if (adminTabSub) adminTabSub.textContent = 'CRUD & assign QC tasks';
      if (subRecordsBtn) subRecordsBtn.style.display = 'inline-flex';
      if (subMonitorBtn) subMonitorBtn.style.display = 'none';
      if (subUsersBtn) subUsersBtn.style.display = 'none';
      if (subSyncBtn) subSyncBtn.style.display = 'inline-flex';
      if (subAuthBtn) subAuthBtn.style.display = 'inline-flex';
      switchAdminSubTab('records');
    }

    const nameEl = document.getElementById('adminDisplayName');
    const subEl = document.getElementById('adminDisplayRoleSub');
    if (nameEl && state.currentUser) nameEl.textContent = state.currentUser.name || state.currentUser.username;
    if (subEl && state.currentUser) {
      subEl.textContent = `${roleDisplayName(role).toUpperCase()} • ${state.currentUser.email}`;
    }

    const scriptInput = document.getElementById('appsScriptUrlInput');
    if (scriptInput) scriptInput.value = state.scriptUrl;
  }

  function updateHeaderAuthUI() {
    const badge = document.getElementById('headerUserBadge');
    const icon = document.getElementById('headerUserIcon');
    const label = document.getElementById('headerUserRoleName');
    if (!badge) return;

    if (state.isAuthenticated && state.currentUser) {
      badge.style.display = 'inline-flex';
      const role = state.currentUser.role;
      badge.className = role === 'admin'
        ? 'header-user-badge admin-badge'
        : role === 'team_leader'
          ? 'header-user-badge tl-badge'
          : 'header-user-badge qc-badge';
      if (icon) {
        icon.className = role === 'admin'
          ? 'fa-solid fa-shield-halved'
          : role === 'team_leader'
            ? 'fa-solid fa-users-gear'
            : 'fa-solid fa-user-check';
      }
      if (label) {
        label.textContent = `${state.currentUser.name || state.currentUser.username} (${roleDisplayName(role)})`;
      }
    } else {
      badge.style.display = 'none';
    }
  }

  async function handleLoginSuccess(user, token, isRestore = false) {
    state.isAuthenticated = true;
    state.currentUser = user;
    state.authToken = token;
    sessionStorage.setItem(CONFIG.storageKeys.session, JSON.stringify({ user, token }));

    const gate = document.getElementById('globalAuthGate');
    const app = document.getElementById('dashboardApp');
    if (gate) gate.style.display = 'none';
    if (app) app.style.display = 'block';

    updateHeaderAuthUI();
    configureRoleWorkspaceUI();

    if (!isRestore) {
      showToast(`Signed in as ${user.name} (${roleDisplayName(user.role)})`, 'success');
      triggerWelcomePartyBlast(user);
      if (user.mustChangePassword) {
        setTimeout(() => {
          showToast('Tip: You are using an initial password. Click "Password" in the top bar anytime to update it in the database.', 'info');
        }, 1200);
      }
    }

    // Default landing view per role
    if (!isRestore) {
      if (user.role === 'qc_employee') switchView('qctasks');
      else switchView('overview');
    }

    await Promise.all([
      fetchLiveSheetData(isRestore),
      fetchAssignableEmployees(),
      fetchUsersDb(),
      fetchActivityAndAuditLogs()
    ]);
    startAutoSync();
    renderAll();
  }

  function handleGlobalLogout() {
    state.isAuthenticated = false;
    state.currentUser = null;
    state.authToken = '';
    state.allRecords = [];
    state.allUsers = [];
    state.activityLogs = [];
    state.assignableEmployees = [];
    state.selectedTlRows.clear();
    sessionStorage.removeItem(CONFIG.storageKeys.session);

    if (state.autoSyncTimer) {
      clearInterval(state.autoSyncTimer);
      state.autoSyncTimer = null;
    }

    const gate = document.getElementById('globalAuthGate');
    const app = document.getElementById('dashboardApp');
    if (gate) {
      gate.style.display = 'flex';
      const uInput = document.getElementById('portalUsername');
      const pInput = document.getElementById('portalPassword');
      const errBox = document.getElementById('portalLoginErrorMsg');
      if (uInput) uInput.value = '';
      if (pInput) pInput.value = '';
      if (errBox) errBox.style.display = 'none';
    }
    if (app) app.style.display = 'none';
    updateHeaderAuthUI();
    showToast('Signed out of dashboard.', 'info');
  }

  async function restoreSession() {
    const raw = sessionStorage.getItem(CONFIG.storageKeys.session);
    const gate = document.getElementById('globalAuthGate');
    const app = document.getElementById('dashboardApp');

    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.token && parsed.user) {
          const res = await fetch(CONFIG.apiAuthEndpoint, {
            method: 'GET',
            headers: { Authorization: `Bearer ${parsed.token}` },
            cache: 'no-store'
          });
          if (res.ok) {
            const json = await res.json();
            if (json && json.authenticated && json.user) {
              await handleLoginSuccess(json.user, parsed.token, true);
              return true;
            }
          }
        }
      } catch { /* ignore */ }
    }

    sessionStorage.removeItem(CONFIG.storageKeys.session);
    state.isAuthenticated = false;
    state.currentUser = null;
    state.authToken = '';
    if (gate) gate.style.display = 'flex';
    if (app) app.style.display = 'none';
    updateHeaderAuthUI();
    return false;
  }

  /* ==========================================================================
     Team Leader Table, Inline CRUD & Bulk Task Assignment
     ========================================================================== */

  function updateBulkSelectedBanner() {
    const textEl = document.getElementById('bulkSelectedCountText');
    if (textEl) {
      const count = state.selectedTlRows.size;
      textEl.textContent = `${count} task${count === 1 ? '' : 's'} selected`;
    }
  }

  function renderAdminTable() {
    if (!isTeamLeader()) return;

    const all = state.allRecords;
    const uniqueSections = Array.from(new Set(all.map((r) => r.section).filter((c) => c && c !== '-'))).sort();

    const secFilterEl = document.getElementById('adminSectionFilter');
    if (secFilterEl) {
      const currSec = state.adminFilters.section;
      secFilterEl.innerHTML = `<option value="ALL">All Sections (${uniqueSections.length})</option>` +
        uniqueSections.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      secFilterEl.value = uniqueSections.includes(currSec) ? currSec : 'ALL';
    }

    const empFilterEl = document.getElementById('adminEmployeeFilter');
    if (empFilterEl) {
      const currEmp = state.adminFilters.employee;
      const empNames = Array.from(new Set([
        ...(state.assignableEmployees || []).map((e) => e.name),
        ...all.map((r) => r.employees).filter(Boolean)
      ])).sort();
      empFilterEl.innerHTML = `<option value="ALL">All Employees</option><option value="UNASSIGNED">Unassigned Only</option>` +
        empNames.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
      empFilterEl.value = (currEmp === 'UNASSIGNED' || empNames.includes(currEmp)) ? currEmp : 'ALL';
    }

    const datalist = document.getElementById('sectionsDatalist');
    if (datalist) {
      datalist.innerHTML = uniqueSections.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
    }

    const q = state.adminFilters.search.toLowerCase();
    const wFilter = state.adminFilters.work;
    const stFilter = state.adminFilters.status;
    const secFilter = state.adminFilters.section;
    const empFilter = state.adminFilters.employee;

    const filtered = all.filter((r) => {
      if (wFilter !== 'ALL' && (r.work || '').toUpperCase() !== wFilter) return false;
      if (stFilter !== 'ALL' && (r.status || '').toUpperCase() !== stFilter) return false;
      if (secFilter !== 'ALL' && r.section !== secFilter) return false;
      if (empFilter === 'UNASSIGNED' && String(r.employees || '').trim() !== '') return false;
      if (empFilter !== 'ALL' && empFilter !== 'UNASSIGNED' && String(r.employees || '').trim() !== empFilter) return false;
      if (!q) return true;
      return `${r.sno} ${r.section} ${r.dtrName} ${r.dtrCode} ${r.work} ${r.status} ${r.employees} ${r.reason}`.toLowerCase().includes(q);
    });

    const { key, dir } = state.adminSort;
    const mult = dir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (key === 'sno' || key === 'row' || key === 'dashboardCount' || key === 'finalCount') {
        return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * mult;
      }
      return String(a[key] || '').localeCompare(String(b[key]) || '') * mult;
    });

    const totalFinal = filtered.reduce((s, r) => s + (Number(r.finalCount) || 0), 0);
    const completedCount = filtered.filter((r) => (r.status || '').toUpperCase() === 'COMPLETED').length;
    const progressCount = filtered.filter((r) => (r.status || '').toUpperCase() === 'PROGRESS').length;
    const holdCount = filtered.filter((r) => (r.status || '').toUpperCase() === 'HOLD').length;
    const unassignedCount = filtered.filter((r) => String(r.employees || '').trim() === '').length;

    document.getElementById('adminStatTotal').textContent = formatIndianNumber(filtered.length);
    document.getElementById('adminStatFinalized').textContent = formatIndianNumber(totalFinal);
    document.getElementById('adminStatCompleted').textContent = formatIndianNumber(completedCount);
    document.getElementById('adminStatProgress').textContent = formatIndianNumber(progressCount);
    document.getElementById('adminStatHold').textContent = formatIndianNumber(holdCount);
    document.getElementById('adminStatNoFinal').textContent = formatIndianNumber(unassignedCount);
    document.getElementById('adminTableCountInfo').textContent = `Showing ${filtered.length} of ${all.length} DTR records (${CONFIG.sheetName})`;

    const tbody = document.getElementById('adminTableBody');
    tbody.innerHTML = filtered.map((r) => {
      const st = (r.status || 'PROGRESS').toUpperCase();
      const validSt = ['COMPLETED', 'PROGRESS', 'HOLD', 'REJECTED'].includes(st) ? st : 'PROGRESS';
      const wk = (r.work || 'LT NETWORK').toUpperCase();
      const validWk = ['LT NETWORK', 'HT NETWORK', 'MIGRATION'].includes(wk) ? wk : 'LT NETWORK';
      const pendingTag = r._pendingSync ? ' <span title="Queued for Google Sheet sync" style="color:#d97706;font-size:10px;">●</span>' : '';
      const isChecked = state.selectedTlRows.has(String(r.row));
      return `
        <tr data-row="${escapeHtml(r.row)}">
          <td class="center"><input type="checkbox" class="js-tl-row-check" data-row="${escapeHtml(r.row)}" ${isChecked ? 'checked' : ''} /></td>
          <td><strong>${escapeHtml(r.sno || r.row)}</strong>${pendingTag}</td>
          <td>${escapeHtml(r.section)}</td>
          <td><strong><a href="javascript:void(0)" class="js-open-edit" data-row="${escapeHtml(r.row)}" style="color:var(--text-dark);text-decoration:underline;text-underline-offset:2px;">${escapeHtml(r.dtrName)} <i class="fa-solid fa-pen" style="font-size:10px;color:#3b82f6;opacity:0.8;margin-left:2px;"></i></a></strong></td>
          <td><code>${escapeHtml(r.dtrCode)}</code></td>
          <td><input type="date" class="inline-date-input js-alloted" value="${escapeHtml(r.allotedDate || '')}" aria-label="Allotted Date" /></td>
          <td><input type="date" class="inline-date-input js-finished" value="${escapeHtml(r.finishedDate || '')}" aria-label="Finished Date" /></td>
          <td class="center">
            <select class="inline-work-select js-work" aria-label="Work">
              <option value="LT NETWORK" ${validWk === 'LT NETWORK' ? 'selected' : ''}>LT NETWORK</option>
              <option value="HT NETWORK" ${validWk === 'HT NETWORK' ? 'selected' : ''}>HT NETWORK</option>
              <option value="MIGRATION" ${validWk === 'MIGRATION' ? 'selected' : ''}>MIGRATION</option>
            </select>
          </td>
          <td class="center">
            <select class="inline-status-select status-${validSt} js-status" aria-label="Status">
              <option value="COMPLETED" ${validSt === 'COMPLETED' ? 'selected' : ''}>COMPLETED</option>
              <option value="PROGRESS" ${validSt === 'PROGRESS' ? 'selected' : ''}>PROGRESS</option>
              <option value="HOLD" ${validSt === 'HOLD' ? 'selected' : ''}>HOLD</option>
              <option value="REJECTED" ${validSt === 'REJECTED' ? 'selected' : ''}>REJECTED</option>
            </select>
          </td>
          <td>
            <select class="inline-emp-select js-employee" aria-label="Assigned QC Employee">
              ${buildEmployeeOptionsHtml(r.employees || '')}
            </select>
          </td>
          <td class="num"><input type="number" class="inline-num-input js-dash" value="${Number(r.dashboardCount) || 0}" min="0" aria-label="Dashboard Poles" /></td>
          <td class="num"><input type="number" class="inline-num-input js-final" value="${Number(r.finalCount) || 0}" min="0" aria-label="Final Poles" /></td>
          <td><input type="text" class="inline-text-input js-reason" value="${escapeHtml(r.reason || '')}" placeholder="Reason / remarks" aria-label="Reason" /></td>
          <td class="center">
            <div class="action-btn-group">
              <button type="button" class="row-save-btn js-save-row" title="Save Row & Assignment">Save</button>
              <button type="button" class="action-btn-pill edit-btn js-open-edit" data-row="${escapeHtml(r.row)}" title="Edit Full Details">
                <i class="fa-solid fa-pen-to-square"></i>
              </button>
              <button type="button" class="action-btn-pill del-btn js-quick-delete" data-row="${escapeHtml(r.row)}" title="Delete DTR">
                <i class="fa-solid fa-trash"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="14" class="center" style="padding:20px;">No matching DTR records found. Click "+ Add DTR" to create a task and assign it to a QC Employee.</td></tr>`;

    updateBulkSelectedBanner();
  }

  async function handleAdminRowSave(tr, btn) {
    if (!isTeamLeader()) {
      showToast('Unauthorized: Only Team Leaders can edit and assign tasks.', 'error');
      return;
    }

    const rowId = tr.getAttribute('data-row');
    const record = state.allRecords.find((r) => String(r.row) === String(rowId));
    if (!record) return;

    const updatedFields = {
      row: record.row,
      sno: record.sno,
      section: record.section,
      dtrName: record.dtrName,
      dtrCode: record.dtrCode,
      allotedDate: tr.querySelector('.js-alloted').value,
      finishedDate: tr.querySelector('.js-finished').value,
      work: tr.querySelector('.js-work').value.toUpperCase(),
      status: tr.querySelector('.js-status').value.toUpperCase(),
      employees: tr.querySelector('.js-employee').value.trim(),
      dashboardCount: parseNumeric(tr.querySelector('.js-dash').value),
      finalCount: parseNumeric(tr.querySelector('.js-final').value),
      reason: tr.querySelector('.js-reason').value.trim()
    };

    btn.disabled = true;
    btn.textContent = 'Saving...';

    const result = await writeToGoogleSheet('updateRow', { data: updatedFields });
    if (result && result.ok) {
      Object.assign(record, updatedFields);
      record._pendingSync = Boolean(result.localSaved);
      showToast(
        result.localSaved
          ? `Saved Row #${record.row} (${record.dtrName}) to shared DB${record.employees ? ` • Assigned to ${record.employees}` : ''}.`
          : `Row #${record.row} (${record.dtrName}) synced to Google Sheet!`,
        'success'
      );
    } else {
      showToast(`Save error: ${(result && result.error) || 'Network issue'}`, 'error');
    }

    tr.classList.remove('row-dirty');
    btn.classList.remove('dirty');
    btn.disabled = false;
    btn.textContent = 'Save';

    updateSyncStatusUI();
    renderAll();
  }

  async function handleBulkAssign() {
    if (!isTeamLeader()) return;
    if (state.selectedTlRows.size === 0) {
      showToast('Select one or more DTR rows using the checkboxes first.', 'warn');
      return;
    }
    const assignee = document.getElementById('bulkAssignEmployeeSelect').value.trim();
    if (!assignee) {
      showToast('Choose a QC Employee to assign the selected tasks to.', 'warn');
      return;
    }

    const items = [];
    state.selectedTlRows.forEach((rowId) => {
      const rec = state.allRecords.find((r) => String(r.row) === String(rowId));
      if (rec) {
        items.push({ ...rec, employees: assignee });
      }
    });
    if (!items.length) return;

    const btn = document.getElementById('btnBulkAssignTasks');
    btn.disabled = true;
    const res = await writeToGoogleSheet('assignTasks', { items });
    btn.disabled = false;

    if (res && res.ok) {
      items.forEach((it) => {
        const rec = state.allRecords.find((r) => String(r.row) === String(it.row));
        if (rec) {
          rec.employees = assignee;
          rec._pendingSync = Boolean(res.localSaved);
        }
      });
      state.selectedTlRows.clear();
      showToast(`Assigned ${items.length} task(s) to ${assignee}!`, 'success');
      updateSyncStatusUI();
      renderAll();
    } else {
      showToast((res && res.error) || 'Failed to assign tasks.', 'error');
    }
  }

  function openEditDtrModal(rowId) {
    if (!isTeamLeader()) {
      showToast('Editing DTR details is restricted to Team Leaders.', 'warn');
      return;
    }
    const record = state.allRecords.find((r) => String(r.row) === String(rowId));
    if (!record) {
      showToast('DTR record not found.', 'error');
      return;
    }

    document.getElementById('editRowId').value = record.row;
    document.getElementById('editSno').value = record.sno || '';
    document.getElementById('editSection').value = record.section || '';
    document.getElementById('editDtrName').value = record.dtrName || '';
    document.getElementById('editDtrCode').value = record.dtrCode || '';
    document.getElementById('editAllotedDate').value = record.allotedDate || '';
    document.getElementById('editFinishedDate').value = record.finishedDate || '';
    document.getElementById('editWork').value = ['LT NETWORK', 'HT NETWORK', 'MIGRATION'].includes((record.work || '').toUpperCase()) ? record.work.toUpperCase() : 'LT NETWORK';
    document.getElementById('editStatus').value = ['COMPLETED', 'PROGRESS', 'HOLD', 'REJECTED'].includes((record.status || '').toUpperCase()) ? record.status.toUpperCase() : 'PROGRESS';
    document.getElementById('editEmployees').innerHTML = buildEmployeeOptionsHtml(record.employees || '');
    document.getElementById('editDashboardCount').value = record.dashboardCount || 0;
    document.getElementById('editFinalCount').value = record.finalCount || 0;
    document.getElementById('editReason').value = record.reason || '';

    const subTitle = document.getElementById('editDtrSubTitle');
    if (subTitle) subTitle.textContent = `Google Sheet Row #${record.row} • SNO: ${record.sno || '-'} • ${CONFIG.sheetName}`;

    document.getElementById('editDtrModal').classList.add('open');
  }

  async function handleSaveEditedDtr(e) {
    e.preventDefault();
    if (!isTeamLeader()) {
      showToast('Unauthorized: Only Team Leaders can modify records.', 'error');
      return;
    }

    const rowId = document.getElementById('editRowId').value;
    const record = state.allRecords.find((r) => String(r.row) === String(rowId));
    if (!record) return;

    const saveBtn = document.getElementById('btnSaveEditedDtr');
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

    const updatedFields = {
      row: record.row,
      sno: document.getElementById('editSno').value.trim() || record.sno,
      section: document.getElementById('editSection').value.trim(),
      dtrName: document.getElementById('editDtrName').value.trim(),
      dtrCode: document.getElementById('editDtrCode').value.trim(),
      allotedDate: document.getElementById('editAllotedDate').value,
      finishedDate: document.getElementById('editFinishedDate').value,
      work: document.getElementById('editWork').value.toUpperCase(),
      status: document.getElementById('editStatus').value.toUpperCase(),
      employees: document.getElementById('editEmployees').value.trim(),
      dashboardCount: parseNumeric(document.getElementById('editDashboardCount').value),
      finalCount: parseNumeric(document.getElementById('editFinalCount').value),
      reason: document.getElementById('editReason').value.trim()
    };

    const result = await writeToGoogleSheet('updateRow', { data: updatedFields });

    if (result && result.ok) {
      Object.assign(record, updatedFields);
      record._pendingSync = Boolean(result.localSaved);
      showToast(
        result.localSaved
          ? `DTR "${record.dtrName}" updated in shared DB!`
          : `DTR "${record.dtrName}" updated in Google Sheet & Dashboard!`,
        'success'
      );
      document.getElementById('editDtrModal').classList.remove('open');
    } else {
      showToast((result && result.error) || 'Failed to update DTR.', 'error');
    }

    saveBtn.disabled = false;
    saveBtn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Save DTR Details';
    updateSyncStatusUI();
    renderAll();
  }

  async function handleDeleteDtr(rowId) {
    if (!isTeamLeader()) {
      showToast('Only Team Leaders can delete DTR records.', 'error');
      return;
    }
    const record = state.allRecords.find((r) => String(r.row) === String(rowId));
    if (!record) return;
    if (!confirm(`Are you sure you want to delete DTR "${record.dtrName}" (Row #${record.row})?`)) return;

    const res = await writeToGoogleSheet('deleteRow', { row: record.row });
    if (res && res.ok) {
      state.allRecords = state.allRecords.filter((r) => String(r.row) !== String(rowId));
      state.selectedTlRows.delete(String(rowId));
      document.getElementById('editDtrModal').classList.remove('open');
      showToast(`DTR "${record.dtrName}" deleted.`, 'info');
      updateSyncStatusUI();
      renderAll();
    } else {
      showToast((res && res.error) || 'Failed to delete DTR.', 'error');
    }
  }

  async function handlePushPendingAll() {
    if (!isWriteConnected()) {
      switchAdminSubTab('sync');
      showToast('Paste and connect your Google Apps Script URL first to push queued changes.', 'warn');
      return;
    }
    const res = await writeToGoogleSheet('pushPending', {});
    if (res && res.ok) {
      showToast(`Pushed ${res.pushed || 0} queued change(s) to Google Sheet!`, 'success');
      await fetchLiveSheetData(true);
    } else {
      showToast((res && res.error) || 'Some changes could not be pushed. Check Apps Script URL.', 'warn');
    }
  }

  /* ==========================================================================
     Navigation & Exports
     ========================================================================== */

  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll('.view-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });
    if (viewName === 'qctasks') renderQcTasksView();
    if (viewName === 'dtrs') renderDtrsDirectory();
    if (viewName === 'teammonitor') renderTeamMonitorView();
    if (viewName === 'section') renderSectionWise();
    if (viewName === 'datamodel') fetchDataModelTab(state.dataModel.activeTab);
    if (viewName === 'admin') {
      if (isAdmin()) {
        fetchUsersDb();
        fetchActivityAndAuditLogs();
      } else if (isTeamLeader()) {
        renderAdminTable();
      }
    }
  }

  function switchAdminSubTab(tabName) {
    state.activeAdminSubTab = tabName;
    document.querySelectorAll('.admin-subtab').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-admintab') === tabName);
    });
    const panels = {
      records: document.getElementById('adminSubRecords'),
      monitor: document.getElementById('adminSubMonitor'),
      users: document.getElementById('adminSubUsers'),
      sync: document.getElementById('adminSubSync'),
      auth: document.getElementById('adminSubAuth')
    };
    Object.entries(panels).forEach(([key, el]) => {
      if (el) el.style.display = key === tabName ? 'block' : 'none';
    });
    if (tabName === 'users' && isAdmin()) fetchUsersDb();
    if (tabName === 'monitor' && isAdmin()) {
      renderAdminMonitorStats();
      fetchActivityAndAuditLogs();
    }
  }

  function exportCSV() {
    const rows = getActiveRecords();
    const headers = ['SNO', 'SECTION', 'DTR NAME', 'DTR CODE', 'ALLOTED DATE', 'FINISHED DATE', 'WORK', 'STATUS', 'Employees', 'POLES COUNT (DASHBOARD)', 'POLES COUNT (FINAL)', 'REASON'];
    const lines = [headers.join(',')];
    rows.forEach((r) => {
      const vals = [r.sno, r.section, r.dtrName, r.dtrCode, r.allotedDate, r.finishedDate, r.work, r.status, r.employees || '', r.dashboardCount, r.finalCount, r.reason];
      lines.push(vals.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
    });
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GIS_Networks_${state.activeSource}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${rows.length} records to CSV`, 'success');
  }

  function exportExcel() {
    if (typeof XLSX === 'undefined') {
      showToast('Excel library is still loading. Try CSV export or retry.', 'warn');
      return;
    }
    const rows = getActiveRecords().map((r) => ({
      SNO: r.sno,
      SECTION: r.section,
      'DTR NAME': r.dtrName,
      'DTR CODE': r.dtrCode,
      'ALLOTED DATE': r.allotedDate,
      'FINISHED DATE': r.finishedDate,
      WORK: r.work,
      STATUS: r.status,
      Employees: r.employees || '',
      'POLES COUNT (DASHBOARD)': r.dashboardCount,
      'POLES COUNT (FINAL)': r.finalCount,
      REASON: r.reason
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, `GIS_Networks_${state.activeSource}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    showToast(`Exported ${rows.length} records to Excel (.xlsx)`, 'success');
  }

  /* ==========================================================================
     Event Wiring & Boot
     ========================================================================== */

  function startAutoSync() {
    if (state.autoSyncTimer) clearInterval(state.autoSyncTimer);
    state.autoSyncTimer = setInterval(() => {
      const toggle = document.getElementById('autoSyncToggle');
      if (!toggle || !toggle.checked) return;
      const activeTag = document.activeElement && document.activeElement.tagName;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(activeTag)) return;
      if (document.querySelector('#adminTableBody tr.row-dirty, #qcTasksTableBody tr.row-dirty')) return;
      fetchLiveSheetData(true);
    }, CONFIG.autoSyncMs);
  }

  function openChangeOwnPasswordModal() {
    if (!state.isAuthenticated || !state.currentUser) return;
    document.getElementById('currentUserPwdNameDisplay').textContent = state.currentUser.name || state.currentUser.username;
    document.getElementById('currentUserPwdEmailDisplay').textContent = state.currentUser.email || '';
    document.getElementById('curPwd').value = '';
    document.getElementById('newPwd').value = '';
    document.getElementById('confirmPwd').value = '';
    document.getElementById('changePwdModal').classList.add('open');
  }

  function setupEvents() {
    // Primary Source Tabs
    document.querySelectorAll('.primary-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeSource = btn.getAttribute('data-source');
        document.querySelectorAll('.primary-tab').forEach((b) => b.classList.toggle('active', b === btn));
        renderAll();
      });
    });

    // Secondary View Tabs
    document.querySelectorAll('.view-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.getAttribute('data-view')));
    });

    document.getElementById('btnQuickGoAdmin').addEventListener('click', () => {
      if (isQcEmployee()) switchView('qctasks');
      else switchView('admin');
    });

    // Management Tools
    document.getElementById('btnRefreshData').addEventListener('click', () => fetchLiveSheetData(false));
    document.getElementById('btnResetWorkspace').addEventListener('click', async () => {
      if (!confirm('Clear unpushed local queue and reload live Google Sheet dataset?')) return;
      await writeToGoogleSheet('resetLocal', {});
      await fetchLiveSheetData(false);
    });
    document.getElementById('btnExportCsv').addEventListener('click', exportCSV);
    document.getElementById('btnExportXlsx').addEventListener('click', exportExcel);
    document.getElementById('btnPrintPdf').addEventListener('click', () => window.print());

    // QC Tasks View Controls
    document.getElementById('qcScopeFilter').addEventListener('change', (e) => {
      state.qcFilters.scope = e.target.value;
      renderQcTasksView();
    });
    document.getElementById('qcSearchInput').addEventListener('input', (e) => {
      state.qcFilters.search = e.target.value.trim();
      renderQcTasksView();
    });
    document.getElementById('qcStatusFilter').addEventListener('change', (e) => {
      state.qcFilters.status = e.target.value;
      renderQcTasksView();
    });
    document.getElementById('btnQcRefresh').addEventListener('click', () => fetchLiveSheetData(false));
    document.getElementById('btnQcChangePassword').addEventListener('click', openChangeOwnPasswordModal);

    const qcTbody = document.getElementById('qcTasksTableBody');
    qcTbody.addEventListener('input', (e) => {
      const tr = e.target.closest('tr');
      if (!tr) return;
      tr.classList.add('row-dirty');
      const saveBtn = tr.querySelector('.js-qc-save-row');
      if (saveBtn) saveBtn.classList.add('dirty');
    });
    qcTbody.addEventListener('click', (e) => {
      const btn = e.target.closest('.js-qc-save-row');
      if (btn) handleQcInlineSave(btn.closest('tr'), btn);
    });

    document.getElementById('qcUpdateForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const rowId = document.getElementById('qcModalRowId').value;
      const finishedDate = document.getElementById('qcModalFinishedDate').value;
      const finalCount = parseNumeric(document.getElementById('qcModalFinalCount').value);
      const reason = document.getElementById('qcModalReason').value.trim();
      const btn = document.getElementById('btnSaveQcModal');
      btn.disabled = true;

      const res = await writeToGoogleSheet('qcUpdateRow', {
        data: { row: rowId, finishedDate, finalCount, reason }
      });
      btn.disabled = false;

      if (res && res.ok) {
        const rec = state.allRecords.find((r) => String(r.row) === String(rowId));
        if (rec) {
          rec.finishedDate = finishedDate;
          rec.finalCount = finalCount;
          rec.reason = reason;
          rec._pendingSync = Boolean(res.localSaved);
        }
        document.getElementById('qcUpdateModal').classList.remove('open');
        showToast('QC Final Date, Pole Count & Reason updated!', 'success');
        updateSyncStatusUI();
        renderAll();
      } else {
        showToast((res && res.error) || 'Failed to save QC update.', 'error');
      }
    });

    // Team & QC Monitor Controls
    document.getElementById('tmSearchInput').addEventListener('input', (e) => {
      state.tmFilters.search = e.target.value.trim();
      renderTeamMonitorView();
    });
    document.getElementById('tmFilterSelect').addEventListener('change', (e) => {
      state.tmFilters.mode = e.target.value;
      renderTeamMonitorView();
    });
    document.getElementById('btnCloseTmDrilldown').addEventListener('click', () => {
      state.selectedTmEmployee = null;
      document.getElementById('tmDrilldownPanel').style.display = 'none';
    });

    // Date Wise controls
    document.getElementById('dateWiseSelect').addEventListener('change', (e) => {
      state.dateWiseSelected = e.target.value;
      renderDateWise();
    });
    document.getElementById('btnShowAllDates').addEventListener('click', () => {
      state.dateWiseSelected = 'ALL';
      renderDateWise();
    });

    // Section Wise controls
    document.getElementById('sectionSearchInput').addEventListener('input', (e) => {
      state.sectionSearch = e.target.value.trim();
      renderSectionWise();
    });
    document.getElementById('sectionFilterSelect').addEventListener('change', (e) => {
      state.sectionFilter = e.target.value;
      renderSectionWise();
    });
    document.getElementById('btnCloseDrilldown').addEventListener('click', () => {
      state.selectedDrilldownSection = null;
      document.getElementById('sectionDrilldownPanel').style.display = 'none';
    });

    // Full DTR Directory Controls
    document.getElementById('dtrsDirSearch').addEventListener('input', (e) => {
      state.dtrsDirFilters.search = e.target.value.trim();
      renderDtrsDirectory();
    });
    document.getElementById('dtrsDirSectionFilter').addEventListener('change', (e) => {
      state.dtrsDirFilters.section = e.target.value;
      renderDtrsDirectory();
    });
    document.getElementById('dtrsDirEmployeeFilter').addEventListener('change', (e) => {
      state.dtrsDirFilters.employee = e.target.value;
      renderDtrsDirectory();
    });
    document.getElementById('dtrsDirWorkFilter').addEventListener('change', (e) => {
      state.dtrsDirFilters.work = e.target.value;
      renderDtrsDirectory();
    });
    document.getElementById('dtrsDirStatusFilter').addEventListener('change', (e) => {
      state.dtrsDirFilters.status = e.target.value;
      renderDtrsDirectory();
    });
    document.getElementById('btnRefreshDtrsDirectory').addEventListener('click', () => fetchLiveSheetData(false));
    document.getElementById('btnAddNewDtrFromDirectory').addEventListener('click', () => {
      if (!isTeamLeader()) {
        showToast('Adding DTR tasks is restricted to Team Leaders.', 'warn');
        return;
      }
      populateEmployeeSelectOptions();
      document.getElementById('newAllotedDate').value = new Date().toISOString().slice(0, 10);
      document.getElementById('addDtrModal').classList.add('open');
    });

    document.querySelectorAll('#dtrsDirectoryTable thead th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort-dir');
        if (!key) return;
        if (state.dtrsDirSort.key === key) {
          state.dtrsDirSort.dir = state.dtrsDirSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.dtrsDirSort.key = key;
          state.dtrsDirSort.dir = 'asc';
        }
        renderDtrsDirectory();
      });
    });

    // Network Data Model Controls
    document.getElementById('btnModelLt').addEventListener('click', () => {
      state.dataModel.activeTab = 'lt';
      state.dataModel.asset = 'ALL';
      state.dataModel.geom = 'ALL';
      state.dataModel.showAll = false;
      fetchDataModelTab('lt');
    });
    document.getElementById('btnModelHt').addEventListener('click', () => {
      state.dataModel.activeTab = 'ht';
      state.dataModel.asset = 'ALL';
      state.dataModel.geom = 'ALL';
      state.dataModel.showAll = false;
      fetchDataModelTab('ht');
    });
    document.getElementById('btnDmExportCsv').addEventListener('click', exportDataModelCSV);
    document.getElementById('btnDmExportXlsx').addEventListener('click', exportDataModelExcel);
    document.getElementById('btnDmShowAll').addEventListener('click', () => {
      state.dataModel.showAll = !state.dataModel.showAll;
      renderDataModel();
    });
    document.getElementById('btnRefreshDataModel').addEventListener('click', () => {
      fetchDataModelTab(state.dataModel.activeTab);
    });
    document.getElementById('dmSearchInput').addEventListener('input', (e) => {
      state.dataModel.search = e.target.value.trim();
      state.dataModel.showAll = false;
      renderDataModel();
    });
    document.getElementById('dmAssetFilter').addEventListener('change', (e) => {
      state.dataModel.asset = e.target.value;
      state.dataModel.showAll = false;
      renderDataModel();
    });
    document.getElementById('dmGeomFilter').addEventListener('change', (e) => {
      state.dataModel.geom = e.target.value;
      state.dataModel.showAll = false;
      renderDataModel();
    });
    document.getElementById('dmMoFilter').addEventListener('change', (e) => {
      state.dataModel.mo = e.target.value;
      state.dataModel.showAll = false;
      renderDataModel();
    });

    // Portal Login Form (3 Roles)
    document.querySelectorAll('.portal-role-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.portal-role-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const role = tab.getAttribute('data-role');
        state.selectedLoginRole = role;

        const badge = document.getElementById('portalRoleBadge');
        const badgeText = document.getElementById('portalRoleBadgeText');
        const errBox = document.getElementById('portalLoginErrorMsg');
        if (errBox) errBox.style.display = 'none';

        if (role === 'admin') {
          badge.className = 'portal-badge-pill';
          badgeText.textContent = 'ADMIN ACCESS • FULL MONITORING, USER DB & AUDIT';
        } else if (role === 'team_leader') {
          badge.className = 'portal-badge-pill tl-mode';
          badgeText.textContent = 'TEAM LEADER ACCESS • FULL DTR CRUD & QC TASK ASSIGNMENT';
        } else {
          badge.className = 'portal-badge-pill qc-mode';
          badgeText.textContent = 'QC EMPLOYEE ACCESS • UPDATE FINAL DATE & FINAL POLE COUNT';
        }
      });
    });

    document.getElementById('portalLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const u = document.getElementById('portalUsername').value.trim();
      const p = document.getElementById('portalPassword').value;
      const errBox = document.getElementById('portalLoginErrorMsg');
      const submitBtn = document.getElementById('portalSubmitBtn');

      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span>Verifying &amp; Loading...</span> <i class="fa-solid fa-spinner fa-spin"></i>';

      const result = await authenticateCredentials(u, p, state.selectedLoginRole);
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<span>Sign In to Dashboard</span> <i class="fa-solid fa-arrow-right"></i>';

      if (result.ok) {
        if (errBox) errBox.style.display = 'none';
        await handleLoginSuccess(result.user, result.token, false);
      } else if (errBox) {
        errBox.textContent = result.error || 'Invalid credentials.';
        errBox.style.display = 'block';
      }
    });

    document.getElementById('portalTogglePwd').addEventListener('click', () => {
      const pwdInput = document.getElementById('portalPassword');
      const icon = document.getElementById('portalTogglePwdIcon');
      if (pwdInput.type === 'password') {
        pwdInput.type = 'text';
        if (icon) icon.className = 'fa-solid fa-eye-slash';
      } else {
        pwdInput.type = 'password';
        if (icon) icon.className = 'fa-solid fa-eye';
      }
    });

    document.getElementById('headerLogoutBtn').addEventListener('click', handleGlobalLogout);
    document.getElementById('headerChangePwdBtn').addEventListener('click', openChangeOwnPasswordModal);

    // Role Workspace Controls
    document.getElementById('btnAdminLogout').addEventListener('click', handleGlobalLogout);
    document.getElementById('btnAdminRefresh').addEventListener('click', () => fetchLiveSheetData(false));
    document.getElementById('btnAdminSyncTab').addEventListener('click', () => switchAdminSubTab('sync'));
    document.getElementById('btnGoSyncSetup').addEventListener('click', () => switchAdminSubTab('sync'));
    document.getElementById('btnPushPendingAll').addEventListener('click', handlePushPendingAll);
    document.getElementById('btnAdminPushPendingMonitor').addEventListener('click', handlePushPendingAll);
    document.getElementById('btnRefreshActivityLogs').addEventListener('click', fetchActivityAndAuditLogs);
    document.getElementById('btnRefreshUsersDb').addEventListener('click', fetchUsersDb);

    document.querySelectorAll('.admin-subtab').forEach((btn) => {
      btn.addEventListener('click', () => switchAdminSubTab(btn.getAttribute('data-admintab')));
    });

    // Team Leader Filters & Table Events
    document.getElementById('adminSearchInput').addEventListener('input', (e) => {
      state.adminFilters.search = e.target.value.trim();
      renderAdminTable();
    });
    document.getElementById('adminEmployeeFilter').addEventListener('change', (e) => {
      state.adminFilters.employee = e.target.value;
      renderAdminTable();
    });
    document.getElementById('adminWorkFilter').addEventListener('change', (e) => {
      state.adminFilters.work = e.target.value;
      renderAdminTable();
    });
    document.getElementById('adminStatusFilter').addEventListener('change', (e) => {
      state.adminFilters.status = e.target.value;
      renderAdminTable();
    });
    document.getElementById('adminSectionFilter').addEventListener('change', (e) => {
      state.adminFilters.section = e.target.value;
      renderAdminTable();
    });

    document.querySelectorAll('#adminDtrsTable thead th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (state.adminSort.key === key) {
          state.adminSort.dir = state.adminSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.adminSort.key = key;
          state.adminSort.dir = 'asc';
        }
        renderAdminTable();
      });
    });

    document.getElementById('tlSelectAllRows').addEventListener('change', (e) => {
      const checked = e.target.checked;
      document.querySelectorAll('#adminTableBody .js-tl-row-check').forEach((cb) => {
        cb.checked = checked;
        const rowId = cb.getAttribute('data-row');
        if (checked) state.selectedTlRows.add(rowId);
        else state.selectedTlRows.delete(rowId);
      });
      updateBulkSelectedBanner();
    });

    document.getElementById('btnBulkAssignTasks').addEventListener('click', handleBulkAssign);

    const adminTbody = document.getElementById('adminTableBody');
    adminTbody.addEventListener('change', (e) => {
      if (e.target.classList.contains('js-tl-row-check')) {
        const rowId = e.target.getAttribute('data-row');
        if (e.target.checked) state.selectedTlRows.add(rowId);
        else state.selectedTlRows.delete(rowId);
        updateBulkSelectedBanner();
        return;
      }
      const tr = e.target.closest('tr');
      if (!tr) return;
      if (e.target.classList.contains('js-status')) {
        e.target.className = `inline-status-select status-${e.target.value} js-status`;
      }
      tr.classList.add('row-dirty');
      const saveBtn = tr.querySelector('.js-save-row');
      if (saveBtn) saveBtn.classList.add('dirty');
    });

    adminTbody.addEventListener('input', (e) => {
      if (e.target.classList.contains('js-tl-row-check')) return;
      const tr = e.target.closest('tr');
      if (!tr) return;
      tr.classList.add('row-dirty');
      const saveBtn = tr.querySelector('.js-save-row');
      if (saveBtn) saveBtn.classList.add('dirty');
    });

    adminTbody.addEventListener('click', (e) => {
      const saveBtn = e.target.closest('.js-save-row');
      if (saveBtn) {
        handleAdminRowSave(saveBtn.closest('tr'), saveBtn);
        return;
      }
      const delBtn = e.target.closest('.js-quick-delete');
      if (delBtn) {
        handleDeleteDtr(delBtn.getAttribute('data-row'));
      }
    });

    // Admin Users DB Controls
    document.getElementById('usersDbSearchInput').addEventListener('input', (e) => {
      state.usersFilters.search = e.target.value.trim();
      renderUsersDbTable();
    });
    document.getElementById('usersDbRoleFilter').addEventListener('change', (e) => {
      state.usersFilters.role = e.target.value;
      renderUsersDbTable();
    });
    document.getElementById('btnOpenAddUserModal').addEventListener('click', () => {
      document.getElementById('adminAddUserForm').reset();
      document.getElementById('adminAddUserModal').classList.add('open');
    });

    document.getElementById('adminAddUserForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await fetch(CONFIG.apiUsersEndpoint, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'createUser',
          name: document.getElementById('addUserFullName').value.trim(),
          email: document.getElementById('addUserEmail').value.trim(),
          username: document.getElementById('addUserUsername').value.trim(),
          role: document.getElementById('addUserRole').value,
          password: document.getElementById('addUserPassword').value
        })
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        document.getElementById('adminAddUserModal').classList.remove('open');
        showToast(`User "${json.user.name}" added to database!`, 'success');
        await Promise.all([fetchUsersDb(), fetchAssignableEmployees(), fetchActivityAndAuditLogs()]);
      } else {
        showToast(json.error || 'Failed to create user.', 'error');
      }
    });

    const usersTbody = document.getElementById('usersDbTableBody');
    usersTbody.addEventListener('change', async (e) => {
      const roleSelect = e.target.closest('.js-user-role');
      if (!roleSelect) return;
      const userId = roleSelect.getAttribute('data-user-id');
      const nextRole = roleSelect.value;
      const res = await fetch(CONFIG.apiUsersEndpoint, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: 'updateUser', userId, role: nextRole })
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        showToast(`Updated ${json.user.name} role to ${roleDisplayName(nextRole)}`, 'success');
        await Promise.all([fetchUsersDb(), fetchAssignableEmployees(), fetchActivityAndAuditLogs()]);
      } else {
        showToast(json.error || 'Failed to update role.', 'error');
        fetchUsersDb();
      }
    });

    usersTbody.addEventListener('click', async (e) => {
      const activeBtn = e.target.closest('.js-toggle-user-active');
      if (activeBtn) {
        const userId = activeBtn.getAttribute('data-user-id');
        const currentlyActive = activeBtn.getAttribute('data-active') === '1';
        const res = await fetch(CONFIG.apiUsersEndpoint, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ action: 'updateUser', userId, isActive: !currentlyActive })
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          showToast(`${json.user.name} is now ${json.user.isActive ? 'Active' : 'Inactive'}.`, 'info');
          await Promise.all([fetchUsersDb(), fetchAssignableEmployees(), fetchActivityAndAuditLogs()]);
        } else {
          showToast(json.error || 'Failed to toggle user status.', 'error');
        }
        return;
      }

      const resetBtn = e.target.closest('.js-reset-user-pwd');
      if (resetBtn) {
        document.getElementById('resetPwdUserId').value = resetBtn.getAttribute('data-user-id');
        document.getElementById('resetPwdUserLabel').textContent = resetBtn.getAttribute('data-user-label');
        document.getElementById('adminNewUserPwd').value = '';
        document.getElementById('adminResetPwdModal').classList.add('open');
        return;
      }

      const delBtn = e.target.closest('.js-delete-user');
      if (delBtn) {
        const userId = delBtn.getAttribute('data-user-id');
        const userName = delBtn.getAttribute('data-user-name');
        if (!confirm(`Delete user "${userName}" from the database?`)) return;
        const res = await fetch(CONFIG.apiUsersEndpoint, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ action: 'deleteUser', userId })
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          showToast(`Deleted user "${userName}".`, 'info');
          await Promise.all([fetchUsersDb(), fetchAssignableEmployees(), fetchActivityAndAuditLogs()]);
        } else {
          showToast(json.error || 'Failed to delete user.', 'error');
        }
      }
    });

    document.getElementById('adminResetPwdForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const userId = document.getElementById('resetPwdUserId').value;
      const newPassword = document.getElementById('adminNewUserPwd').value;
      const res = await fetch(CONFIG.apiUsersEndpoint, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: 'resetPassword', userId, newPassword })
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        document.getElementById('adminResetPwdModal').classList.remove('open');
        showToast(`Password reset in database for ${json.user.name}!`, 'success');
        await Promise.all([fetchUsersDb(), fetchActivityAndAuditLogs()]);
      } else {
        showToast(json.error || 'Failed to reset password.', 'error');
      }
    });

    // Apps Script Sync Setup
    document.getElementById('btnTestSaveScriptUrl').addEventListener('click', async () => {
      const url = document.getElementById('appsScriptUrlInput').value.trim();
      if (!url || !url.startsWith('https://script.google.com/')) {
        showToast('Please enter a valid Google Apps Script Web App URL (https://script.google.com/macros/s/.../exec)', 'error');
        return;
      }
      state.scriptUrl = url;
      localStorage.setItem(CONFIG.storageKeys.scriptUrl, url);
      showToast('Testing connection to Google Apps Script...', 'info');
      const res = await writeToGoogleSheet('ping', {});
      if (res && res.ok) {
        showToast('Connected! Two-way sync with Google Sheet is now LIVE!', 'success');
        updateSyncStatusUI();
        await fetchLiveSheetData(true);
      } else {
        showToast(`Could not verify Apps Script URL: ${(res && res.error) || 'Ensure deployment access is set to Anyone.'}`, 'error');
        updateSyncStatusUI();
      }
    });

    document.getElementById('btnClearScriptUrl').addEventListener('click', () => {
      state.scriptUrl = '';
      localStorage.removeItem(CONFIG.storageKeys.scriptUrl);
      document.getElementById('appsScriptUrlInput').value = '';
      updateSyncStatusUI();
      showToast('Disconnected local Apps Script URL', 'info');
    });

    document.getElementById('btnCopyAppsScript').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(APPS_SCRIPT_SNIPPET);
        showToast('Copied Code.gs script to clipboard!', 'success');
      } catch {
        showToast('Select and copy the script from the code box below.', 'info');
      }
    });

    // Modals Close
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.getAttribute('data-close-modal')).classList.remove('open');
      });
    });

    // Add New DTR (Team Leader)
    document.getElementById('btnOpenAddDtr').addEventListener('click', () => {
      if (!isTeamLeader()) {
        showToast('Unauthorized: Only Team Leaders can create DTR tasks.', 'error');
        return;
      }
      populateEmployeeSelectOptions();
      document.getElementById('newAllotedDate').value = new Date().toISOString().slice(0, 10);
      document.getElementById('addDtrModal').classList.add('open');
    });

    document.getElementById('addDtrForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isTeamLeader()) return;
      const submitBtn = document.getElementById('btnSubmitNewDtr');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving...';

      const maxRow = state.allRecords.reduce((m, r) => Math.max(m, Number(r.row) || 0), 1);
      const maxSno = state.allRecords.reduce((m, r) => Math.max(m, parseInt(r.sno, 10) || 0), 0);

      const newRec = {
        row: maxRow + 1,
        sno: String(maxSno + 1),
        section: document.getElementById('newSection').value.trim(),
        dtrCode: document.getElementById('newDtrCode').value.trim(),
        dtrName: document.getElementById('newDtrName').value.trim(),
        allotedDate: document.getElementById('newAllotedDate').value,
        finishedDate: document.getElementById('newFinishedDate').value,
        work: document.getElementById('newWork').value.toUpperCase(),
        status: document.getElementById('newStatus').value.toUpperCase(),
        employees: document.getElementById('newEmployees').value.trim(),
        dashboardCount: parseNumeric(document.getElementById('newDashboardCount').value),
        finalCount: parseNumeric(document.getElementById('newFinalCount').value),
        reason: document.getElementById('newReason').value.trim()
      };

      const res = await writeToGoogleSheet('addRow', { data: newRec });
      if (res && res.ok) {
        if (res.row) newRec.row = res.row;
        if (res.sno) newRec.sno = String(res.sno);
        newRec._pendingSync = Boolean(res.localSaved);
        state.allRecords.push(newRec);
        showToast(
          res.localSaved
            ? `Added DTR "${newRec.dtrName}" to shared DB${newRec.employees ? ` & assigned to ${newRec.employees}` : ''}!`
            : `DTR "${newRec.dtrName}" added to Google Sheet (Row #${newRec.row})!`,
          'success'
        );
        document.getElementById('addDtrForm').reset();
        document.getElementById('addDtrModal').classList.remove('open');
      } else {
        showToast((res && res.error) || 'Failed to add DTR.', 'error');
      }

      submitBtn.disabled = false;
      submitBtn.textContent = 'Save DTR Task';
      updateSyncStatusUI();
      renderAll();
    });

    // Self Password Update Modal & Inline Security Form (Updates SQLite DB)
    document.getElementById('btnOpenChangePwd').addEventListener('click', openChangeOwnPasswordModal);

    document.getElementById('changePwdForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const cur = document.getElementById('curPwd').value;
      const np = document.getElementById('newPwd').value;
      const cp = document.getElementById('confirmPwd').value;
      const ok = await submitSelfPasswordChange(cur, np, cp);
      if (ok) {
        document.getElementById('changePwdForm').reset();
        document.getElementById('changePwdModal').classList.remove('open');
      }
    });

    document.getElementById('inlineAdminCredsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const cur = document.getElementById('inlineCurPwd').value;
      const np = document.getElementById('inlineNewPwd').value;
      const cp = document.getElementById('inlineConfirmPwd').value;
      const ok = await submitSelfPasswordChange(cur, np, cp);
      if (ok) {
        document.getElementById('inlineAdminCredsForm').reset();
      }
    });

    // Theme listeners
    document.getElementById('headerThemeToggleBtn').addEventListener('click', toggleTheme);
    document.getElementById('portalThemeToggleBtn').addEventListener('click', toggleTheme);
    document.getElementById('btnApplyThemeToggle').addEventListener('click', toggleTheme);
    document.getElementById('themeChoiceLight').addEventListener('click', () => {
      applyTheme('light', true);
      showToast('Switched to Light Theme (Corporate Day)', 'info');
    });
    document.getElementById('themeChoiceDark').addEventListener('click', () => {
      applyTheme('dark', true);
      showToast('Switched to Dark Theme (Executive GIS Night)', 'info');
    });

    // Global Edit & QC Modal Delegation
    document.addEventListener('click', (e) => {
      const editBtn = e.target.closest('.js-open-edit');
      if (editBtn) {
        e.preventDefault();
        const rowId = editBtn.getAttribute('data-row');
        if (rowId) openEditDtrModal(rowId);
        return;
      }
      const qcBtn = e.target.closest('.js-open-qc-modal');
      if (qcBtn) {
        e.preventDefault();
        const rowId = qcBtn.getAttribute('data-row');
        if (rowId) openQcUpdateModal(rowId);
      }
    });

    document.getElementById('editDtrForm').addEventListener('submit', handleSaveEditedDtr);
    document.getElementById('btnDeleteDtr').addEventListener('click', () => {
      const rowId = document.getElementById('editRowId').value;
      if (rowId) handleDeleteDtr(rowId);
    });
  }

  async function init() {
    document.getElementById('appsScriptPreview').textContent = APPS_SCRIPT_SNIPPET;
    setupEvents();
    applyTheme(state.theme, false);
    const restored = await restoreSession();
    if (!restored) {
      updateSyncStatusUI();
      renderAll();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
