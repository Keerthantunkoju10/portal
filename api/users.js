const { createVercelHandler } = require('./_adapter');
const { handler } = require('../lib/handlers/users');

module.exports = createVercelHandler(handler);
