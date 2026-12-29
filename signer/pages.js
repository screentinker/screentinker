'use strict';
/*
 * What does a widget page contain? The server renders it, so a hacked server could put anything in it.
 *   our own code     every script matches a piece of the release-signed list (widget-code.json): the fixed text exactly, and in the
 *                    gaps nothing but plain values
 *   somebody's code  a script, handler or script address that is not on the list. Normal for a text or HTML widget, so it is not
 *                    refused by itself: signer.js counts how many different CUSTOMERS get new code in ten minutes.
 * Anything this file is not sure about counts as somebody's code.
 */
const c = require('crypto');
const sha = (s) => c.createHash('sha256').update(s).digest('hex');
const WORD = /[A-Za-z0-9_$]/, NUM = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y, STR = /"(?:[^"\\\r\n]|\\[^\r\n])*"|'(?:[^'\\\r\n]|\\[^\r\n])*'/y, NAME = /(?:true|false|null)(?![A-Za-z0-9_$])/y, KEY = /[A-Za-z_$][A-Za-z0-9_$]*/y;
const at = (re, s, i) => { re.lastIndex = i; const m = re.exec(s); return m ? i + m[0].length : -1; }, ws = (s, i) => { while (/\s/.test(s[i] || '')) i++; return i; };
/** Where the plain value starting at `i` ends (text, number, yes/no, or a list or object of those), or -1. */
function value(s, i, depth = 0) {
  if (depth > 60) return -1;
  const ch = s[i];
  if (ch === '"' || ch === "'") return at(STR, s, i);
  if (ch === '[') { i = ws(s, i + 1); if (s[i] === ']') return i + 1; for (;;) { i = value(s, i, depth + 1); if (i < 0) return -1; i = ws(s, i); if (s[i] === ']') return i + 1; if (s[i] !== ',') return -1; i = ws(s, i + 1); } }
  if (ch === '{') { i = ws(s, i + 1); if (s[i] === '}') return i + 1; for (;;) { i = s[i] === '"' || s[i] === "'" ? at(STR, s, i) : at(KEY, s, i); if (i < 0) return -1; i = ws(s, i); if (s[i] !== ':') return -1; i = value(s, ws(s, i + 1), depth + 1); if (i < 0) return -1; i = ws(s, i); if (s[i] === '}') return i + 1; if (s[i] !== ',') return -1; i = ws(s, i + 1); } }
  const n = at(NAME, s, i); if (n > 0) return n;
  const d = at(NUM, s, i); return d > i && !WORD.test(s[d] || '') ? d : -1;
}
/** `t` = the fixed pieces; between two of them exactly one plain value. Returns those values, or null: not this script. */
function fits(t, s) {
  if (!s.startsWith(t[0])) return null; let i = t[0].length; const got = [];
  for (let k = 1; k < t.length; k++) { const e = value(s, i); if (e < 0 || !s.startsWith(t[k], e)) return null; got.push(s.slice(i, e)); i = e + t[k].length; }
  return i === s.length ? got : null;
}
const TAG = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi;
/** -> { code: fingerprints of what is not ours, hosts: addresses outside this server }. */
function look(html, list, own = []) {
  const code = new Set(), hosts = new Set(), text = []; let n = 0;
  const rest = html.replace(TAG, (all, attrs, body) => { n++; const a = attrs.trim();
    const src = /(?:^|[\s"'\/])src\s*=/i.test(a); if (src) { code.add('src:' + sha(a).slice(0, 24)); return ' '; }
    if (/^(?:id="[\w-]+" )?type="application\/(?:ld\+)?json"(?: id="[\w-]+")?$/i.test(a)) { text.push(body); return ' '; }                                         // data: never runs
    if (!/^(?:data-[\w-]+(?:="[^"]*")? ?)*$/i.test(a) && !/^(?:id="[\w-]+")$/i.test(a)) code.add('kind:' + sha(a).slice(0, 24));
    let vals = null; for (const t of list) if ((vals = fits(t, body))) break;
    if (vals) text.push(...vals); else { code.add(sha(body).slice(0, 24)); text.push(body); } return ' '; });
  if ((html.match(/<script/gi) || []).length !== n) code.add('unclosed:' + sha(html).slice(0, 24));                                      // nested, unclosed, or inside text
  const odd = rest.match(/[\s"'\/]on[a-z]+\s*=[^>]{0,2000}|j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:|(?:href|src|action|data)\s*=\s*["']?[^"'>]*&(?:#|tab;|newline;|colon;)[^"'>]*|srcdoc\s*=[\s\S]*?>|<(?:object|embed|base|animate|set|portal)\b[^>]*>|http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi);
  if (odd) for (const o of odd) code.add('attr:' + sha(o).slice(0, 24));
  text.push(rest); for (const m of text.join('\n').matchAll(/(?:https?:|wss?:)?\\?\/\\?\/((?:[a-z0-9-]+\.)+[a-z]{2,}|localhost|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])(:\d+)?/gi)) { const h = (m[1] + (m[2] || '')).toLowerCase(); if (!own.includes(h) && h !== 'www.w3.org') hosts.add(h); }
  return { code: [...code].sort(), hosts: [...hosts].sort() };
}
module.exports = { value, fits, look, sha };
