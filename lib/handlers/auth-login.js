const crypto = require('crypto');
const { getStoreAdapter, verifyToken } = require('../../db/store-adapter');
const { signToken } = require('../../db/cloud-store');

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function tryBootstrapEnvAdmin(identifier, password, expectedRole) {
  const adminUser = (process.env.ADMIN_USERNAME || '').trim();
  const adminPass = process.env.ADMIN_PASSWORD || '';
  if (!adminUser || !adminPass) return null;
  if (expectedRole && expectedRole !== 'any' && expectedRole !== 'admin') return null;

  const idMatch =
    safeEqual(identifier.toLowerCase(), adminUser.toLowerCase()) ||
    safeEqual(identifier.toLowerCase(), 'admin');
  if (!idMatch || !safeEqual(password, adminPass)) return null;

  const user = {
    id: 0,
    name: adminUser,
    email: (process.env.ADMIN_EMAIL || 'admin@company.com').trim().toLowerCase(),
    username: adminUser,
    role: 'admin',
    isActive: true,
    mustChangePassword: false
  };
  const token = signToken({
    userId: 0,
    name: user.name,
    email: user.email,
    username: user.username,
    role: 'admin',
    bootstrapEnv: true
  });
  return { user, token };
}

function extractBearerToken(headers = {}) {
  const authHeader = headers.authorization || headers.Authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  let store;
  try {
    store = getStoreAdapter();
  } catch (err) {
    // Fallback to Admin env credentials if Cloud User DB is not yet configured/redeployed
    const fallback = tryBootstrapEnvAdmin(identifier, password, expectedRole);
    if (fallback) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          authenticated: true,
          token: fallback.token,
          user: {
            ...fallback.user,
            authMethod: 'env-bootstrap'
          },
          warning: err.message
        })
      };
    }
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ authenticated: false, error: err.message })
    };
  }

  if (event.httpMethod === 'GET') {
    const token = extractBearerToken(event.headers);
    const session = verifyToken(token);
    if (!session) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ authenticated: false, error: 'Unauthorized or expired session.' })
      };
    }
    if (session.userId === 0 && session.bootstrapEnv) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          authenticated: true,
          user: {
            id: 0,
            name: session.name,
            email: session.email,
            username: session.username,
            role: 'admin',
            mustChangePassword: false
          }
        })
      };
    }
    try {
      const dbUser = await store.findUserById(session.userId);
      if (!dbUser || !dbUser.is_active) {
        return {
          statusCode: 401,
          headers,
          body: JSON.stringify({ authenticated: false, error: 'Account inactive or not found.' })
        };
      }
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          authenticated: true,
          user: {
            id: dbUser.id,
            name: dbUser.name,
            email: dbUser.email,
            username: dbUser.username,
            role: dbUser.role,
            mustChangePassword: Boolean(dbUser.must_change_password)
          }
        })
      };
    } catch (err) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ authenticated: false, error: err.message })
      };
    }
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ authenticated: false, error: 'Method not allowed' })
    };
  }

  let body = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ authenticated: false, error: 'Invalid JSON payload' })
    };
  }

  const identifier = String(body.username || body.email || '').trim();
  const password = String(body.password || '');
  const expectedRole = body.role ? String(body.role).trim() : null;

  if (!identifier || !password) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ authenticated: false, error: 'Email/Name and password are required.' })
    };
  }

  try {
    const authResult = await store.authenticate(identifier, password, expectedRole);
    if (!authResult.ok) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({
          authenticated: false,
          error: authResult.error || 'Invalid credentials.'
        })
      };
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        authenticated: true,
        token: authResult.token,
        user: {
          ...authResult.user,
          authMethod: process.env.VERCEL ? 'cloud-db' : 'sqlite-db'
        }
      })
    };
  } catch (err) {
    // Fallback to Admin env credentials if Cloud User DB is not yet configured/redeployed
    const fallback = tryBootstrapEnvAdmin(identifier, password, expectedRole);
    if (fallback) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          authenticated: true,
          token: fallback.token,
          user: {
            ...fallback.user,
            authMethod: 'env-bootstrap'
          },
          warning: err.message
        })
      };
    }
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ authenticated: false, error: err.message })
    };
  }
};
