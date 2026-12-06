const { getStoreAdapter, verifyToken } = require('../../db/store-adapter');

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
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ authenticated: false, error: err.message })
    };
  }
};
