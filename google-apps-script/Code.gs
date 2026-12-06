/**
 * Google Apps Script — Two-Way Sync + Private Cloud User Store for GIS Networks Dashboard
 * Linked Google Sheet ID: 1_FQit1XPpG3UpVK8lTit-WvD1MDf8ZtpPTM3tFVfKdU
 * Sheet Tab: Sheet1
 *
 * SECURITY NOTE FOR PRIVATE USER STORE:
 * In Apps Script -> Project Settings -> Script Properties, add:
 *   Key: API_SECRET
 *   Value: (same random secret as APPS_SCRIPT_SECRET in .env / Vercel Env Vars)
 * User credentials & password hashes are stored ONLY in private ScriptProperties
 * (never written to any Sheet tab and never exposed by doGet).
 */

var SPREADSHEET_ID = '1_FQit1XPpG3UpVK8lTit-WvD1MDf8ZtpPTM3tFVfKdU';
var SHEET_NAME = 'Sheet1';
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
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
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
  var m = cleaned.match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}

function normalizeCell(v) {
  if (v === null || v === undefined) return '';
  var s = String(v).trim();
  if (s === '') return '';
  return /^\d+$/.test(s) ? Number(s) : s;
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ==========================================================================
   Private ScriptProperties Storage Helpers (Chunked JSON)
   ========================================================================== */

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
    return jsonOut({
      ok: true,
      source: 'apps-script',
      spreadsheetId: SPREADSHEET_ID,
      sheetName: sheet.getName(),
      count: records.length,
      updatedAt: new Date().toISOString(),
      records: records
    });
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
  if (isNaN(rowNum) || rowNum < 2) throw new Error('Invalid row number for QC update');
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

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');

    // Private Cloud User DB Actions (Protected by API_SECRET in ScriptProperties)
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
    if (body.action === 'ping') {
      return jsonOut({ ok: true, connected: true, spreadsheetId: SPREADSHEET_ID, sheetName: sheet.getName() });
    }
    if (body.action === 'qcUpdateRow') {
      var qr = applyQcUpdate(sheet, body.data || body);
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, row: qr, message: 'QC update saved for Row #' + qr + ' in Google Sheet.' });
    }
    if (body.action === 'updateRow') {
      var r = applyUpdate(sheet, body.data || body);
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, row: r, message: 'Row #' + r + ' updated in Google Sheet.' });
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
      return jsonOut({ ok: true, row: slot.row, sno: String(slot.sno), message: 'Added at Row #' + slot.row });
    }
    if (body.action === 'bulkUpdate' || body.action === 'assignTasks') {
      var items = body.items || [];
      for (var i = 0; i < items.length; i++) applyUpdate(sheet, items[i]);
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, count: items.length, message: items.length + ' rows synced to Google Sheet.' });
    }
    if (body.action === 'deleteRow') {
      var rNum = parseInt(body.row || (body.data && body.data.row), 10);
      if (!isNaN(rNum) && rNum >= 2 && rNum <= sheet.getLastRow()) {
        sheet.deleteRow(rNum);
        SpreadsheetApp.flush();
        return jsonOut({ ok: true, row: rNum, message: 'Deleted Row #' + rNum });
      }
      return jsonOut({ ok: false, error: 'Invalid row to delete' });
    }
    return jsonOut({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return jsonOut({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}
