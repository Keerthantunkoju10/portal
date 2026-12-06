const { CloudUserStore, verifyToken } = require('./cloud-store');

let cachedCloud = null;

function shouldUseCloudStore() {
  if (process.env.USE_CLOUD_USER_DB === 'true') return true;
  if (process.env.VERCEL && process.env.GOOGLE_APPS_SCRIPT_URL && process.env.APPS_SCRIPT_SECRET) return true;
  return false;
}

function canUseSqlite() {
  try {
    const sqlite = require('node:sqlite');
    return Boolean(sqlite && sqlite.DatabaseSync);
  } catch {
    return false;
  }
}

function getStoreAdapter() {
  if (shouldUseCloudStore() || (process.env.VERCEL && !canUseSqlite())) {
    if (!cachedCloud) cachedCloud = new CloudUserStore();
    return cachedCloud;
  }
  const { getUserStore } = require('./user-store');
  return getUserStore();
}

module.exports = {
  getStoreAdapter,
  verifyToken
};
