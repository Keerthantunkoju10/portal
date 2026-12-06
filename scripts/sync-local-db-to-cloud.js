const fs = require('fs');
const path = require('path');

// Load .env
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0) {
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim();
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const { getUserStore } = require('../db/user-store');
const { CloudUserStore } = require('../db/cloud-store');

(async () => {
  const local = getUserStore();
  const cloud = new CloudUserStore();
  if (!cloud.isConfigured()) {
    console.error('Missing GOOGLE_APPS_SCRIPT_URL or APPS_SCRIPT_SECRET in .env');
    process.exit(1);
  }

  const users = local.db.prepare('SELECT * FROM users ORDER BY id ASC').all();
  const logs = local.getActivityLogs(150);
  const passwordAudit = local.getPasswordAudit(80);

  console.log(`Syncing ${users.length} hashed users, ${logs.length} logs, ${passwordAudit.length} password audits to private Apps Script ScriptProperties...`);
  await cloud.saveState({ users, logs, passwordAudit });
  const verified = await cloud.loadState();
  console.log(`Verified in Cloud Store: ${verified.users.length} users.`);
})().catch((err) => {
  console.error('Cloud sync failed:', err.message);
  console.error('Make sure you deployed the updated google-apps-script/Code.gs and added Script Property API_SECRET matching APPS_SCRIPT_SECRET in .env.');
  process.exit(1);
});
