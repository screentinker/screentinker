'use strict';

/*
 * A tiny router, the family-apps way: core mounts whatever function we hand it, and a plugin cannot
 * count on `express` being resolvable from its own folder. Exact segments and ":name" params. A
 * handler returns the JSON body, or { status, body, headers }, or { raw, type, headers } for a
 * non-JSON download. Errors with a status become that status; anything else is a logged 500 that
 * says nothing about the cause (and never echoes message text).
 */

const { HttpError } = require('./model');

function makeRouter(routes, { log = () => {}, headers = null } = {}) {
  const compiled = routes.map(([method, pattern, handler]) => ({ method, handler, parts: pattern.split('/').filter(Boolean) }));
  return function router(req, res, next) {
    const segs = String(req.path || '/').split('/').filter(Boolean);
    let pathMatched = false;
    if (headers) for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    for (const r of compiled) {
      if (r.parts.length !== segs.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        if (r.parts[i].startsWith(':')) {
          let v;
          try { v = decodeURIComponent(segs[i]); } catch { ok = false; break; }
          params[r.parts[i].slice(1)] = v;
        } else if (r.parts[i] !== segs[i]) { ok = false; break; }
      }
      if (!ok) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      try {
        const out = r.handler(req, params);
        if (out && out.raw !== undefined) {
          if (out.headers) for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
          res.status(out.status || 200).type(out.type || 'text/plain');
          return res.send(out.raw);
        }
        const wrapped = out && out.status && Object.prototype.hasOwnProperty.call(out, 'body');
        if (wrapped && out.headers) for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
        return res.status(wrapped ? out.status : 200).json(wrapped ? out.body : out);
      } catch (e) {
        if (e instanceof HttpError) return res.status(e.status).json(e.code ? { error: e.message, code: e.code } : { error: e.message });
        log('route failed:', req.method, r.parts.join('/'), e && e.message);
        return res.status(500).json({ error: 'Something went wrong' });
      }
    }
    if (pathMatched) return res.status(405).json({ error: 'Method not allowed' });
    return next();
  };
}

function bodyOf(req) {
  const b = req.body;
  if (b === undefined || b === null) return {};
  if (typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Send a JSON object');
  return b;
}

module.exports = { makeRouter, bodyOf };
