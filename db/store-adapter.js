const { CloudUserStore, verifyToken } = require('./cloud-store');

let cachedCloud = null;

function isServerlessEnv() {
  return Boolean(
    process.env.VERCEL ||
    process.env.NETLIFY ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.LAMBDA_TASK_ROOT ||
    process.env.SITE_ID
  );
}

function shouldUseCloudStore() {
  if (process.env.USE_CLOUD_USER_DB === 'true') return true;
  if (isServerlessEnv()) return true;
  return false;
}

function getStoreAdapter() {
  if (shouldUseCloudStore()) {
    if (!cachedCloud) cachedCloud = new CloudUserStore();
    return cachedCloud;
  }
  const { getUserStore } = require('./user-store');
  return getUserStore();
}

module.exports = {
  getStoreAdapter,
  verifyToken,
  isServerlessEnv,
  shouldUseCloudStore
};
