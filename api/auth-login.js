const { createVercelHandler } = require('./_adapter');
const { handler } = require('../lib/handlers/auth-login');

module.exports = createVercelHandler(handler);
