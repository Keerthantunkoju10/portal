const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

// Load .env into process.env
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const { getUserStore } = require('./db/user-store');
const authLoginHandler = require('./netlify/functions/auth-login').handler;
const usersHandler = require('./netlify/functions/users').handler;
const sheetSyncHandler = require('./netlify/functions/sheet-sync').handler;

const PORT = Number(process.env.PORT) || 8888;
const ROOT_DIR = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.gs': 'text/plain; charset=utf-8'
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function invokeFunction(handler, req, parsedUrl) {
  const body = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
    ? await readBody(req)
    : '';
  const queryStringParameters = {};
  for (const [k, v] of parsedUrl.searchParams.entries()) {
    queryStringParameters[k] = v;
  }
  const event = {
    httpMethod: req.method,
    headers: req.headers,
    queryStringParameters,
    body
  };
  return await handler(event);
}

// Initialize SQLite user database at startup
const store = getUserStore();
console.log(`[DB] SQLite User Database ready at ${store.dbPath} (${store.listUsers().length} users)`);

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    // API Routes
    let fnHandler = null;
    if (pathname === '/api/auth-login' || pathname === '/.netlify/functions/auth-login') {
      fnHandler = authLoginHandler;
    } else if (pathname === '/api/users' || pathname === '/.netlify/functions/users') {
      fnHandler = usersHandler;
    } else if (pathname === '/api/sheet-sync' || pathname === '/.netlify/functions/sheet-sync') {
      fnHandler = sheetSyncHandler;
    }

    if (fnHandler) {
      const result = await invokeFunction(fnHandler, req, parsedUrl);
      res.writeHead(result.statusCode || 200, result.headers || { 'Content-Type': 'application/json' });
      res.end(result.body || '');
      return;
    }

    // Static file serving (block sensitive directories & files)
    const relPath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const normalized = path.normalize(relPath);
    if (
      normalized.startsWith('..') ||
      normalized.startsWith('.env') ||
      normalized.startsWith('data') ||
      normalized.startsWith('db') ||
      normalized.startsWith('netlify') ||
      normalized.startsWith('.netlify') ||
      normalized.startsWith('scripts') ||
      normalized.endsWith('.db') ||
      normalized.endsWith('.xlsx')
    ) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    const filePath = path.join(ROOT_DIR, normalized);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('[Server Error]', err);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: err.message }));
  }
});

server.listen(PORT, () => {
  console.log(`[NeoGeo GIS Dashboard] Server running at http://localhost:${PORT}`);
});
