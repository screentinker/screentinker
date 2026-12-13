'use strict';

/*
 * What an /api request gets back when a route throws.
 *
 * Routes answer `{ error }` for everything they refuse on purpose. A route that THROWS had nothing
 * behind it, so the framework's default page went out instead: HTML, status 500, and outside
 * production the stack trace. No client of this API can read that, and nearly every request that
 * gets there is a malformed one. This is the last handler in the chain: it keeps the reply JSON,
 * never sends a stack, and recognises the few failures that are plainly the request's fault.
 */

/** A value SQLite cannot bind (array, object, boolean), too many values, or a number out of range. */
function isParameterShapeError(err) {
  const msg = String((err && err.message) || '');
  if (err instanceof TypeError && /SQLite3 can only bind/i.test(msg)) return true;
  if (err instanceof RangeError && /Too many parameter values/i.test(msg)) return true;
  // better-sqlite3 reads a plain object argument as a map of NAMED parameters, so an object sent
  // where a name or an id goes ({"name":{"a":1}}) leaves the positional ones unfilled.
  if (err instanceof RangeError && /Too few parameter values/i.test(msg)) return true;
  if (err instanceof RangeError && /bound string, buffer, or bigint is too big/i.test(msg)) return true;
  // The same refusals from node:sqlite (db/sqlite-driver.js), which BrightSign players and the
  // Node 24 CI job run: an array or an object where a value goes, a value of no SQLite type, one
  // value too many.
  if (err && err.code === 'ERR_INVALID_STATE' && /^Unknown named parameter/i.test(msg)) return true;
  if (err && err.code === 'ERR_INVALID_ARG_TYPE' && /cannot be bound to SQLite parameter/i.test(msg)) return true;
  if (err && err.code === 'ERR_SQLITE_ERROR' && /^column index out of range$/i.test(msg)) return true;
  if (err && err.code === 'ERR_INVALID_ARG_VALUE' && /too large to bind/i.test(msg)) return true;
  return (err && err.code === 'SQLITE_MISMATCH') || /^datatype mismatch$/i.test(msg);
}

/*
 * A NOT NULL or FOREIGN KEY constraint the request broke: a partial update that sends null for a
 * required column, or an id that names nothing. Both drivers report it: better-sqlite3 with
 * err.code SQLITE_CONSTRAINT_*, node:sqlite with ERR_SQLITE_ERROR and the same message.
 * Answers { status, error, field? } or null.
 */
function constraintError(err) {
  if (!err) return null;
  const msg = String(err.message || '');
  const code = String(err.code || '');
  const sqlite = /^SQLITE_CONSTRAINT/.test(code) || code === 'ERR_SQLITE_ERROR' || err.name === 'SqliteError';
  if (!sqlite) return null;
  const nn = /^NOT NULL constraint failed: (?:\w+\.)?(\w+)/i.exec(msg);
  if (code === 'SQLITE_CONSTRAINT_NOTNULL' || nn) {
    const field = nn ? nn[1] : null;
    return { error: field ? `${field} is required and cannot be empty` : 'A required field is empty', field };
  }
  if (code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || /^FOREIGN KEY constraint failed/i.test(msg)) {
    return { error: 'That id does not exist', field: null };
  }
  return null;
}

function isUploadFormError(err) {
  if (err && err.name === 'MulterError') return true;
  return /^(Multipart: |Unexpected end of form|Malformed part header|Unexpected field)/i.test(String((err && err.message) || ''));
}

/*
 * Which request field a driver's "wrong type" refusal is about, when that can be known. The driver
 * does not say which value it could not bind, so this is the request's own evidence: exactly one
 * member of the JSON body (or of the query string) holds an object or array. With none, or with
 * several (a body with zones, config or a list alongside), there is no honest answer and the 400
 * goes without `field`, as docs/openapi.yaml says.
 */
function shapeErrorField(req) {
  const pick = (o) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const hits = Object.keys(o).filter((k) => o[k] !== null && typeof o[k] === 'object');
    return hits.length === 1 ? hits[0] : (hits.length ? false : null);
  };
  const fromBody = pick(req && req.body);
  if (fromBody === false) return null;
  const fromQuery = pick(req && req.query);
  if (fromQuery === false) return null;
  if (fromBody && fromQuery) return null;
  return fromBody || fromQuery || null;
}

function apiErrorHandler(err, req, res, next) {
  const url = String(req.originalUrl || req.url || '');
  // Pages keep the framework's handling; so does a reply that has already started.
  if (res.headersSent || !(url === '/api' || url.startsWith('/api/'))) return next(err);

  const declared = Number(err && (err.status || err.statusCode));
  if (declared >= 400 && declared < 500) {
    // body-parser and friends, and refusals a middleware tagged itself (see middleware/upload.js).
    return res.status(declared).json({ error: (err.expose !== false && err.message) ? String(err.message) : 'Bad request' });
  }
  if (isUploadFormError(err)) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large.'
      : err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Unexpected file field, or too many files in one upload.'
      : 'The upload could not be read. Send it as multipart/form-data.';
    return res.status(400).json({ error: msg });
  }
  if (isParameterShapeError(err)) {
    // Usually the request's fault, but it can be a route binding its own bad value: keep a line, briefly.
    try { console.warn('[api] parameter refused by the database on %s %s: %s', req.method, url.split('?')[0], err && err.message); } catch { /* */ }
    const field = shapeErrorField(req);
    return res.status(400).json(field
      ? { error: 'A parameter has the wrong type or is out of range.', field }
      : { error: 'A parameter has the wrong type or is out of range.' });
  }
  const constraint = constraintError(err);
  if (constraint) {
    try { console.warn('[api] constraint refused by the database on %s %s: %s', req.method, url.split('?')[0], err && err.message); } catch { /* */ }
    return res.status(400).json(constraint.field ? { error: constraint.error, field: constraint.field } : { error: constraint.error });
  }
  try { console.error('[api] unhandled error on %s %s:', req.method, url.split('?')[0], err && err.stack ? err.stack : err); } catch { /* */ }
  return res.status(500).json({ error: 'Internal server error' });
}

/**
 * Refuse a JSON body whose named fields are present but are not text. For the sign-in routes,
 * which anyone can call: every one of them does `.toLowerCase()`, `.trim()` or a hash on these.
 */
function textFields(names) {
  return (req, res, next) => {
    const b = req.body;
    if (b && typeof b === 'object') {
      for (const n of names) {
        if (b[n] !== undefined && b[n] !== null && typeof b[n] !== 'string') {
          return res.status(400).json(notTextBody(n));
        }
      }
    }
    next();
  };
}

/**
 * A name-like value from a JSON body as text: a string as it is, a finite number as its digits (a
 * store number is a plausible playlist or folder name), anything else null. Callers answer 400 on
 * null instead of calling .trim() on an object.
 */
function asText(v) {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

/**
 * The first of these body fields that is present (not undefined or null) and is not text by
 * asText's rule (a string, or a finite number taken as its digits); null when all are fine. For a
 * route to answer 400 { error, field } before it String()-coerces an object into "[object Object]".
 */
function notTextField(body, names) {
  const b = body && typeof body === 'object' ? body : {};
  for (const n of names) {
    if (b[n] !== undefined && b[n] !== null && asText(b[n]) === null) return n;
  }
  return null;
}

/** The 400 body for notTextField's answer. */
function notTextBody(field) {
  return { error: `${field} must be text`, field };
}

/**
 * A 400 body for a validator's message, with `field` when the validator named one, or when the
 * message is notTextBody's "<field> must be text" (validators that return or throw only a string).
 * The openapi Error rule: a route that checks a field itself always names it (QA verify6-4).
 */
function errorBody(error, field) {
  const m = !field && typeof error === 'string' && /^([A-Za-z_][A-Za-z0-9_]*) must be text$/.exec(error);
  const f = field || (m && m[1]) || null;
  return f ? { error, field: f } : { error };
}

/** An Error that lib/api-errors.js answers as a 400 with this message. */
function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

/**
 * The `code` member of an error body: present only when there is a code. The Error schema says
 * code is a string, so a body never carries code: null.
 */
function codeField(code) {
  return typeof code === 'string' && code ? { code } : {};
}

module.exports = {
  apiErrorHandler, textFields, isParameterShapeError, constraintError, asText, notTextField, notTextBody, errorBody, badRequest, codeField,
  shapeErrorField,
};
