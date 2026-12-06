const { createVercelHandler } = require('./_adapter');
const { handler } = require('../lib/handlers/sheet-sync');

module.exports = createVercelHandler(handler);
