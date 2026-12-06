async function readRawBody(req) {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function createVercelHandler(netlifyHandler) {
  return async (req, res) => {
    try {
      const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
        ? await readRawBody(req)
        : '';

      const event = {
        httpMethod: req.method,
        headers: req.headers || {},
        queryStringParameters: req.query || {},
        body
      };

      const result = await netlifyHandler(event);
      const status = result.statusCode || 200;
      const headers = result.headers || { 'Content-Type': 'application/json' };
      Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
      res.status(status).send(result.body || '');
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  };
}

module.exports = { createVercelHandler };
