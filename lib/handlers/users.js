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

  const token = extractBearerToken(event.headers);
  const session = verifyToken(token);
  if (!session) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ ok: false, error: 'Authentication required.' })
    };
  }

  let store;
  let currentUser;
  try {
    store = getStoreAdapter();
    if (session.userId === 0 && session.bootstrapEnv) {
      currentUser = {
        id: 0,
        name: session.name,
        email: session.email,
        username: session.username,
        role: 'admin',
        is_active: 1
      };
    } else {
      currentUser = await store.findUserById(session.userId);
    }
  } catch (err) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ ok: false, error: err.message })
    };
  }

  if (!currentUser || !currentUser.is_active) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ ok: false, error: 'Account inactive or not found.' })
    };
  }

  if (event.httpMethod === 'GET') {
    const qs = event.queryStringParameters || {};
    const scope = qs.scope || 'all';

    if (scope === 'assignable') {
      if (currentUser.role !== 'admin' && currentUser.role !== 'team_leader') {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ ok: false, error: 'Access denied.' })
        };
      }
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          employees: await store.listAssignableEmployees()
        })
      };
    }

    if (currentUser.role !== 'admin') {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ ok: false, error: 'Only Administrators can access the full user database and audit logs.' })
      };
    }

    if (scope === 'logs') {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          logs: await store.getActivityLogs(150),
          passwordAudit: await store.getPasswordAudit(80)
        })
      };
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        users: await store.listUsers({ role: qs.role || null })
      })
    };
  }

  if (event.httpMethod === 'POST') {
    let body = {};
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ ok: false, error: 'Invalid JSON payload' })
      };
    }

    const action = String(body.action || '').trim();

    if (action === 'changePassword') {
      const result = await store.changePassword({
        userId: currentUser.id,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
        actorName: currentUser.email
      });
      return {
        statusCode: result.ok ? 200 : 400,
        headers,
        body: JSON.stringify(result)
      };
    }

    if (currentUser.role !== 'admin') {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ ok: false, error: 'Administrator privileges required.' })
      };
    }

    const adminActor = {
      userId: currentUser.id,
      name: currentUser.name,
      email: currentUser.email,
      role: currentUser.role
    };

    if (action === 'createUser') {
      const result = await store.createUser({
        name: body.name,
        email: body.email,
        username: body.username,
        role: body.role,
        password: body.password,
        adminActor
      });
      return {
        statusCode: result.ok ? 200 : 400,
        headers,
        body: JSON.stringify(result)
      };
    }

    if (action === 'updateUser') {
      const result = await store.updateUser({
        targetUserId: body.userId,
        name: body.name,
        email: body.email,
        username: body.username,
        role: body.role,
        isActive: body.isActive,
        adminActor
      });
      return {
        statusCode: result.ok ? 200 : 400,
        headers,
        body: JSON.stringify(result)
      };
    }

    if (action === 'resetPassword') {
      const result = await store.adminResetPassword({
        targetUserId: body.userId,
        newPassword: body.newPassword,
        adminActor
      });
      return {
        statusCode: result.ok ? 200 : 400,
        headers,
        body: JSON.stringify(result)
      };
    }

    if (action === 'deleteUser') {
      const result = await store.deleteUser({
        targetUserId: body.userId,
        adminActor
      });
      return {
        statusCode: result.ok ? 200 : 400,
        headers,
        body: JSON.stringify(result)
      };
    }

    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ ok: false, error: 'Unknown action.' })
    };
  }

  return {
    statusCode: 405,
    headers,
    body: JSON.stringify({ ok: false, error: 'Method not allowed' })
  };
};
