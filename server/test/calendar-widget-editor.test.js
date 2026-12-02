'use strict';

/*
 * The calendar widget editor (frontend/js/components/calendar-widget-editor.js, #1002), run in Node
 * with a tiny fake DOM: which calendars it lists, what it saves, that saving before the list loads
 * keeps the chosen calendars, and that names from the server are text.
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const EDITOR = pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'js', 'components', 'calendar-widget-editor.js')).href;

function fakeDocument() {
  const all = [];
  const fakeText = (s) => ({ textContent: String(s), tagName: '#text', children: [] });
  const node = (tag) => {
    const n = {
      tagName: String(tag).toUpperCase(), children: [], attrs: {}, dataset: {}, style: {}, checked: false, _text: '', _value: undefined, listeners: {},
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); if (k === 'value') this._value = String(v); if (k === 'checked') this.checked = true; },
      getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; },
      addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
      fire(type) { for (const fn of this.listeners[type] || []) fn({ target: this }); },
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
      append(...cs) { for (const c of cs) this.appendChild(typeof c === 'string' ? fakeText(c) : c); },
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
      set textContent(v) { this.children = []; this._text = String(v); },
      get value() {
        if (this.tagName === 'SELECT') {
          const opts = this.children.filter((c) => c.tagName === 'OPTION');
          const sel = opts.find((o) => o.selected) || opts[0];
          return sel ? sel.value : '';
        }
        if (this.tagName === 'OPTION') return this._value !== undefined ? this._value : this.textContent;
        return this._value !== undefined ? this._value : '';
      },
      set value(v) {
        if (this.tagName === 'SELECT') { for (const o of this.children) o.selected = o.value === String(v); return; }
        this._value = String(v);
      },
    };
    all.push(n);
    return n;
  };
  return {
    all,
    createElement: node,
    createTextNode: fakeText,
    getElementById: (id) => all.find((n) => n.id === id) || null,
    documentElement: { setAttribute() {} },
  };
}

let editor;
before(async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.document = fakeDocument();
  editor = await import(EDITOR);
});

const SOURCES = [
  { id: '1', slug: 'family', name: 'Family', type: 'ical' },
  { id: '2', slug: 'menu', name: 'Menu', type: 'table' },
  { id: '3', slug: 'bdays', name: '<img src=x onerror=alert(1)>', type: 'ical' },
];

test('lists the iCal sources only, keeps the chosen order and colours, and a deleted one stays chosen', () => {
  const rows = editor.calendarRows(SOURCES, { sources: [{ slug: 'gone', name: 'Old', color: '#123456' }, { slug: 'bdays', color: '#ec4899', countdown: true }] });
  assert.deepEqual(rows.map((r) => [r.slug, r.on, r.missing]), [['gone', true, true], ['bdays', true, false], ['family', false, false]]);
  assert.equal(rows[1].color, '#ec4899');
  assert.equal(rows[1].countdown, true);
  assert.match(rows[2].color, /^#[0-9a-f]{6}$/);
});

test('saves what was chosen; names from the server are text, never HTML', async () => {
  globalThis.document = fakeDocument();
  const box = document.createElement('div');
  await editor.mountCalendarEditor(box, { sources: [{ slug: 'family', color: '#00ff00' }], days: 5, theme: 'light', timezone_source: 'fixed', timezone: 'Europe/Berlin', countdown_keywords: 'birthday' }, { get: async () => SOURCES, post: async () => ({}) });
  assert.ok(box.textContent.includes('<img src=x onerror=alert(1)>'), 'drawn as text');
  // Tick the birthdays calendar and its countdown.
  const tick = (slug, field) => {
    const el = document.all.find((n) => n.dataset.calSlug === slug && n.dataset.calField === field);
    el.checked = true; el.fire('change');
  };
  tick('bdays', 'on');
  tick('bdays', 'countdown');
  const cfg = editor.readCalendarConfig(box);
  assert.deepEqual(cfg.sources.map((s) => [s.slug, s.countdown]), [['family', false], ['bdays', true]]);
  assert.equal(cfg.sources[0].color, '#00ff00');
  assert.equal(cfg.days, 5);
  assert.equal(cfg.theme, 'light');
  assert.equal(cfg.timezone_source, 'fixed');
  assert.equal(cfg.countdown_keywords, 'birthday');
});

test('saving before the calendar list arrives keeps the chosen calendars', async () => {
  globalThis.document = fakeDocument();
  const box = document.createElement('div');
  editor.mountCalendarEditor(box, { sources: [{ slug: 'family', color: '#00ff00', countdown: true }] }, { get: () => new Promise(() => {}), post: async () => ({}) });
  await new Promise((r) => setImmediate(r));
  const cfg = editor.readCalendarConfig(box);
  assert.deepEqual(cfg.sources.map((s) => [s.slug, s.color, s.countdown]), [['family', '#00ff00', true]]);
});
