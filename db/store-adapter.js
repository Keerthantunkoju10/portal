const { CloudUserStore, verifyToken } = require('./cloud-store');

let cachedCloud = null;

function isServerlessEnv() {
  return Boolean(
    process.env.VERCEL ||
    process.env.NETLIFY ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
  );
}

function shouldUseCloudStore() {
  if (process.env.USE_CLOUD_USER_DB === 'true') return true;
  if (isServerlessEnv() && process.env.GOOGLE_APPS_SCRIPT_URL && process.env.APPS_SCRIPT_SECRET) return true;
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
  if (shouldUseCloudStore() || (isServerlessEnv() && !canUseSqlite())) {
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
