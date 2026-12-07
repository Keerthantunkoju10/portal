const { getStoreAdapter, verifyToken } = require('../../db/store-adapter');

const DEFAULT_SHEET_ID = '1_FQit1XPpG3UpVK8lTit-WvD1MDf8ZtpPTM3tFVfKdU';
const DEFAULT_SHEET_GID = '0';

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

  return s;
}

function parseNumeric(val) {
  if (val === null || val === undefined) return 0;
  const s = String(val).trim();
  if (!s || s === '-' || s === 'None' || s === 'N/A') return 0;
  const cleaned = s.replace(/,/g, '');
  const n = Number(cleaned);
  if (!Number.isNaN(n)) return Math.round(n);
  const m = cleaned.match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}

function extractBearerToken(headers = {}) {
  const authHeader = headers.authorization || headers.Authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function isTaskAssignedToUser(employeesValue, user) {
  if (!employeesValue || !user) return false;
  const tokens = String(employeesValue)
    .split(/[,;|]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const userName = String(user.name || '').trim().toLowerCase();
  const userEmail = String(user.email || '').trim().toLowerCase();
  const userUsername = String(user.username || '').trim().toLowerCase();
  return tokens.some((tok) => tok === userName || tok === userEmail || tok === userUsername);
}

async function mergeRemoteWithLocal(remoteRecords, store) {
  const localEntries = await store.getAllLocalDtrs();
  if (!localEntries.length) return remoteRecords;

  const map = new Map();
  remoteRecords.forEach((r) => map.set(String(r.row), { ...r }));

  for (const entry of localEntries) {
    if (entry.deleted) {
      map.delete(String(entry.rowKey));
    } else if (entry.data && Object.keys(entry.data).length > 0) {
      const existing = map.get(String(entry.rowKey)) || {};
      map.set(String(entry.rowKey), {
        ...existing,
        ...entry.data,
        _pendingSync: entry.pendingSync
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => (Number(a.row) || 0) - (Number(b.row) || 0));
}

async function fetchRemoteSheetRecords(scriptUrl, sheetId, sheetGid) {
  if (scriptUrl) {
    try {
      const res = await fetch(`${scriptUrl}${scriptUrl.includes('?') ? '&' : '?'}action=read`, { redirect: 'follow' });
      if (res.ok) {
        const data = await res.json();
        const list = data && (data.records || data.colonies);
        if (data && data.ok && Array.isArray(list)) {
          return { records: list, source: 'apps-script' };
        }
      }
    } catch {
      // Fallback to GViz CSV below
    }
  }

  const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${sheetGid}&_=${Date.now()}`;
  const res = await fetch(csvUrl);
  if (!res.ok) throw new Error(`GViz HTTP ${res.status}`);
  const text = await res.text();
  const parsed = parseCSV(text);
  const records = [];

  for (let i = 1; i < parsed.length; i++) {
    const cols = parsed[i];
    const hasData = cols.slice(1, 12).some((v) => v !== undefined && String(v).trim() !== '');
    if (!hasData) continue;
    records.push({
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

  return { records, source: 'gviz-csv' };
}

async function authenticateUser(eventHeaders, store) {
  const token = extractBearerToken(eventHeaders);
  const session = verifyToken(token);
  if (!session) {
    return { ok: false, statusCode: 401, error: 'Authentication required.' };
  }
  const currentUser = (session.userId === 0 && session.bootstrapEnv)
    ? { id: 0, name: session.name, email: session.email, username: session.username, role: 'admin', is_active: 1 }
    : await store.findUserById(session.userId);
  if (!currentUser || !currentUser.is_active) {
    return { ok: false, statusCode: 401, error: 'Account inactive or not found.' };
  }
  return { ok: true, user: currentUser };
}

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  const envScriptUrl = (process.env.GOOGLE_APPS_SCRIPT_URL || '').trim();
  const sheetId = (process.env.GOOGLE_SHEET_ID || DEFAULT_SHEET_ID).trim();
  const sheetGid = (process.env.GOOGLE_SHEET_GID || DEFAULT_SHEET_GID).trim();
  const store = getStoreAdapter();

  if (event.httpMethod === 'GET') {
    const auth = await authenticateUser(event.headers, store);
    if (!auth.ok) {
      return {
        statusCode: auth.statusCode,
        headers,
        body: JSON.stringify({ ok: false, error: auth.error })
      };
    }

    const qsScriptUrl = (event.queryStringParameters && event.queryStringParameters.scriptUrl) || '';
    const scriptUrl = envScriptUrl || (qsScriptUrl.startsWith('https://script.google.com/') ? qsScriptUrl : '');

    try {
      const { records: remoteRecords, source } = await fetchRemoteSheetRecords(scriptUrl, sheetId, sheetGid);
      const merged = await mergeRemoteWithLocal(remoteRecords, store);
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          source,
          envConfigured: Boolean(envScriptUrl),
          records: merged
        })
      };
    } catch (err) {
      const localOnly = await mergeRemoteWithLocal([], store);
      if (localOnly.length > 0) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            ok: true,
            source: 'local-db-cache',
            envConfigured: Boolean(envScriptUrl),
            records: localOnly
          })
        };
      }
      return {
        statusCode: 502,
        headers,
        body: JSON.stringify({ ok: false, error: err.message, envConfigured: Boolean(envScriptUrl) })
      };
    }
  }

  if (event.httpMethod === 'POST') {
    const auth = await authenticateUser(event.headers, store);
    if (!auth.ok) {
      return {
        statusCode: auth.statusCode,
        headers,
        body: JSON.stringify({ ok: false, error: auth.error })
      };
    }
    const currentUser = auth.user;

    let body = {};
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Invalid JSON payload' }) };
    }

    const action = String(body.action || '').trim();
    const clientUrl = String(body.scriptUrl || '').trim();
    const scriptUrl = envScriptUrl || (clientUrl.startsWith('https://script.google.com/') ? clientUrl : '');

    if (action === 'ping') {
      if (!['admin', 'team_leader'].includes(currentUser.role)) {
        return { statusCode: 403, headers, body: JSON.stringify({ ok: false, error: 'Forbidden' }) };
      }
      if (!scriptUrl) {
        return { statusCode: 200, headers, body: JSON.stringify({ ok: false, needsSetup: true, message: 'No Apps Script URL configured.' }) };
      }
      try {
        const res = await fetch(scriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'ping' }),
          redirect: 'follow'
        });
        const text = await res.text();
        try {
          const parsedPing = JSON.parse(text);
          return { statusCode: 200, headers, body: JSON.stringify(parsedPing) };
        } catch {
          return {
            statusCode: 200,
            headers,
            body: JSON.stringify({
              ok: false,
              error: `Apps Script returned HTTP ${res.status}. Ensure deployment "Who has access" is set to "Anyone".`
            })
          };
        }
      } catch (err) {
        return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: err.message }) };
      }
    }

    if (action === 'resetLocal') {
      if (!['admin', 'team_leader'].includes(currentUser.role)) {
        return { statusCode: 403, headers, body: JSON.stringify({ ok: false, error: 'Forbidden' }) };
      }
      await store.clearAllLocalDtrs();
      await store.logActivity({
        actorName: currentUser.name,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'RESET_LOCAL_CACHE',
        target: 'dtr_local_store',
        details: 'Cleared local unpushed DTR cache.'
      });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
    }

    // Role-based access control for write operations
    if (currentUser.role === 'admin') {
      if (action === 'pushPending' && scriptUrl) {
        // Admin may push already-queued Team Leader / QC changes to Google Sheet
      } else {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({
            ok: false,
            error: 'Admin role is in Monitoring Mode. Team Leaders manage DTR CRUD & assignment, and QC Employees update Final Date & Final Pole Count.'
          })
        };
      }
    }

    if (currentUser.role === 'qc_employee') {
      if (action !== 'qcUpdateRow' && action !== 'updateRow') {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({
            ok: false,
            error: 'QC Employees only have permission to update Final Date, Final Poles Count, and Reason on their assigned tasks.'
          })
        };
      }

      const d = body.data || {};
      const targetRow = d.row;
      if (!targetRow) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Missing row identifier.' }) };
      }

      // Verify task is actually assigned to this QC employee
      let currentRecords = [];
      try {
        const remote = await fetchRemoteSheetRecords(scriptUrl, sheetId, sheetGid);
        currentRecords = await mergeRemoteWithLocal(remote.records, store);
      } catch {
        currentRecords = await mergeRemoteWithLocal([], store);
      }

      const targetRecord = currentRecords.find((r) => String(r.row) === String(targetRow));
      if (!targetRecord) {
        return { statusCode: 404, headers, body: JSON.stringify({ ok: false, error: 'DTR task record not found.' }) };
      }
      if (!isTaskAssignedToUser(targetRecord.employees, currentUser)) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({
            ok: false,
            error: 'You can only update Final Date, Final Poles Count, and Reason for tasks assigned to you.'
          })
        };
      }

      const qcPayload = {
        row: targetRecord.row,
        finishedDate: d.finishedDate !== undefined ? String(d.finishedDate).trim() : targetRecord.finishedDate,
        finalCount: d.finalCount !== undefined ? parseNumeric(d.finalCount) : targetRecord.finalCount,
        reason: d.reason !== undefined ? String(d.reason).trim() : targetRecord.reason
      };

      const updatedRecord = {
        ...targetRecord,
        finishedDate: qcPayload.finishedDate,
        finalCount: qcPayload.finalCount,
        reason: qcPayload.reason
      };

      if (scriptUrl) {
        try {
          const res = await fetch(scriptUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'qcUpdateRow', data: qcPayload }),
            redirect: 'follow'
          });
          const text = await res.text();
          let parsedRes = {};
          try { parsedRes = JSON.parse(text); } catch { /* ignore */ }
          if (parsedRes && parsedRes.ok) {
            await store.clearSyncedLocalDtr(targetRecord.row);
            await store.logActivity({
              actorName: currentUser.name,
              actorEmail: currentUser.email,
              actorRole: currentUser.role,
              action: 'QC_UPDATE',
              target: `Row #${targetRecord.row} (${targetRecord.dtrName})`,
              details: `Final Date=${qcPayload.finishedDate || '—'}, Final Poles=${qcPayload.finalCount}, Reason=${qcPayload.reason || '—'}`
            });
            return { statusCode: 200, headers, body: JSON.stringify({ ...parsedRes, record: updatedRecord }) };
          }
        } catch {
          // Fall through to local DB save below
        }
      }

      await store.upsertLocalDtr(updatedRecord, currentUser.name, true);
      await store.logActivity({
        actorName: currentUser.name,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'QC_UPDATE',
        target: `Row #${targetRecord.row} (${targetRecord.dtrName})`,
        details: `Final Date=${qcPayload.finishedDate || '—'}, Final Poles=${qcPayload.finalCount}, Reason=${qcPayload.reason || '—'} (queued for sheet sync)`
      });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          localSaved: true,
          needsSetup: !scriptUrl,
          record: updatedRecord,
          message: 'Saved QC update to shared database.'
        })
      };
    }

    // Team Leader (full CRUD + task assignment) or Admin pushPending
    if (action === 'pushPending') {
      if (!scriptUrl) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ ok: false, needsSetup: true, message: 'Apps Script URL not configured.' })
        };
      }
      const pending = (await store.getAllLocalDtrs()).filter((e) => e.pendingSync);
      let pushed = 0;
      for (const entry of pending) {
        const subAction = entry.deleted ? 'deleteRow' : (entry.data._isNew ? 'addRow' : 'updateRow');
        const payload = entry.deleted
          ? { action: 'deleteRow', row: entry.rowKey }
          : { action: subAction, data: entry.data };
        try {
          const res = await fetch(scriptUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload),
            redirect: 'follow'
          });
          const json = await res.json();
          if (json && json.ok) {
            await store.clearSyncedLocalDtr(entry.rowKey);
            pushed++;
          }
        } catch { /* continue */ }
      }
      await store.logActivity({
        actorName: currentUser.name,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'PUSH_PENDING_SYNC',
        target: 'Google Sheet',
        details: `Pushed ${pushed}/${pending.length} pending changes to Google Sheet.`
      });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: pushed === pending.length, pushed, total: pending.length })
      };
    }

    // Team Leader CRUD operations
    if (currentUser.role !== 'team_leader') {
      return { statusCode: 403, headers, body: JSON.stringify({ ok: false, error: 'Only Team Leaders can perform CRUD and assignment operations.' }) };
    }

    if (scriptUrl) {
      try {
        const res = await fetch(scriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action,
            data: body.data,
            items: body.items,
            row: body.row
          }),
          redirect: 'follow'
        });
        const text = await res.text();
        let parsedRes = {};
        try { parsedRes = JSON.parse(text); } catch { /* ignore */ }
        if (parsedRes && parsedRes.ok) {
          if (action === 'deleteRow') {
            await store.clearSyncedLocalDtr(body.row);
          } else if (action === 'bulkUpdate' || action === 'assignTasks') {
            for (const it of (body.items || [])) await store.clearSyncedLocalDtr(it.row);
          } else if (body.data && body.data.row) {
            await store.clearSyncedLocalDtr(body.data.row);
          }
          await store.logActivity({
            actorName: currentUser.name,
            actorEmail: currentUser.email,
            actorRole: currentUser.role,
            action: `TL_${action.toUpperCase()}`,
            target: body.data ? (body.data.dtrName || `Row #${body.data.row || parsedRes.row}`) : `Row #${body.row || ''}`,
            details: action === 'assignTasks'
              ? `Assigned ${(body.items || []).length} tasks to ${(body.items && body.items[0] && body.items[0].employees) || 'QC Employee'}`
              : (body.data && body.data.employees ? `Assigned: ${body.data.employees}` : '')
          });
          return { statusCode: 200, headers, body: text };
        }
      } catch {
        // Fallback to local SQLite persistence below
      }
    }

    // Shared local DB persistence when Apps Script URL is not configured yet
    if (action === 'addRow') {
      let existing = [];
      try {
        const remote = await fetchRemoteSheetRecords(scriptUrl, sheetId, sheetGid);
        existing = await mergeRemoteWithLocal(remote.records, store);
      } catch {
        existing = await mergeRemoteWithLocal([], store);
      }
      const maxRow = existing.reduce((m, r) => Math.max(m, Number(r.row) || 0), 1);
      const maxSno = existing.reduce((m, r) => Math.max(m, parseInt(r.sno, 10) || 0), 0);
      const d = body.data || {};
      const newRec = {
        ...d,
        row: d.row && Number(d.row) > 1 ? Number(d.row) : maxRow + 1,
        sno: d.sno || String(maxSno + 1),
        _isNew: true,
        _pendingSync: true
      };
      await store.upsertLocalDtr(newRec, currentUser.name, true);
      await store.logActivity({
        actorName: currentUser.name,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'TL_ADD_DTR',
        target: `${newRec.dtrName} (${newRec.dtrCode})`,
        details: `Section=${newRec.section}, Assigned=${newRec.employees || 'Unassigned'}`
      });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, localSaved: true, needsSetup: !scriptUrl, row: newRec.row, sno: newRec.sno, record: newRec })
      };
    }

    if (action === 'updateRow') {
      const d = body.data || {};
      const rec = { ...d, _pendingSync: true };
      await store.upsertLocalDtr(rec, currentUser.name, true);
      await store.logActivity({
        actorName: currentUser.name,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'TL_UPDATE_DTR',
        target: `Row #${rec.row} (${rec.dtrName || ''})`,
        details: `Status=${rec.status || ''}, Assigned=${rec.employees || 'Unassigned'}`
      });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, localSaved: true, needsSetup: !scriptUrl, record: rec })
      };
    }

    if (action === 'bulkUpdate' || action === 'assignTasks') {
      const items = body.items || [];
      for (const it of items) {
        await store.upsertLocalDtr({ ...it, _pendingSync: true }, currentUser.name, true);
      }
      await store.logActivity({
        actorName: currentUser.name,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: action === 'assignTasks' ? 'TL_ASSIGN_TASKS' : 'TL_BULK_UPDATE',
        target: `${items.length} DTR(s)`,
        details: items[0] && items[0].employees ? `Assigned to ${items[0].employees}` : 'Bulk update'
      });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, localSaved: true, needsSetup: !scriptUrl, count: items.length })
      };
    }

    if (action === 'deleteRow') {
      const rowNum = body.row || (body.data && body.data.row);
      await store.markLocalDtrDeleted(rowNum, currentUser.name);
      await store.logActivity({
        actorName: currentUser.name,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'TL_DELETE_DTR',
        target: `Row #${rowNum}`,
        details: 'Deleted DTR record'
      });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, localSaved: true, needsSetup: !scriptUrl, row: rowNum })
      };
    }

    return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Unknown action.' }) };
  }

  return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: 'Method not allowed' }) };
};
