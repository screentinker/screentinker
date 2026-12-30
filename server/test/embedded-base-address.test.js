'use strict';

/*
 * A page drawn for an embedded screen has no address of its own, so a <base> tells it where this server is. The page can
 * be a whole document, one without a head, or a fragment; each used to get its own copy of the tag, two of them
 * without escaping the address. One helper now writes it, and here the parsed result is compared.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { withBase } = require('../lib/embedded-render');
const { SKIP, launch } = require('./helpers/web-player-e2e');

const PAGES = {
  'a whole document': '<!DOCTYPE html><html><head><title>t</title></head><body><img src="/a.png"></body></html>',
  'a head with attributes': '<html lang="de"><head data-x="1"><title>t</title></head><body><img src="/a.png"></body></html>',
  'no head': '<html lang="de"><body><img src="/a.png"></body></html>',
  'a fragment': '<div><img src="/a.png"></div>',
};
const ADDRESSES = ['http://127.0.0.1:3001', 'https://signs.example.test/base', 'http://127.0.0.1:3001/a"b', "http://127.0.0.1:3001/$&$'x", 'http://127.0.0.1:3001/?a=1&lt=2'];

test('the address is written in one place, escaped', () => {
  const src = fs.readFileSync(path.join(__dirname, '../lib/embedded-render.js'), 'utf8');
  assert.equal((src.match(/<base /g) || []).length, 1, 'a second <base> was written by hand');
  for (const html of Object.values(PAGES)) assert.ok(withBase(html, 'http://h/a"b').includes('<base href="http://h/a&quot;b/">'));
});

test('parsed: every shape of page has the same base, first in its head, and nothing else is added', { skip: SKIP, timeout: 60000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => r.abort());
    for (const address of ADDRESSES) {
      for (const [name, html] of Object.entries(PAGES)) {
        const got = await page.evaluate((doc) => {
          const d = new DOMParser().parseFromString(doc, 'text/html');
          return { bases: [...d.querySelectorAll('base')].map((b) => b.getAttribute('href')), first: d.head.firstElementChild.tagName, second: d.head.children[1].id,
            images: d.querySelectorAll('img').length, body: d.body.textContent.trim(), lang: d.documentElement.lang };
        }, withBase(html, address, '<style id="extra"></style>'));
        assert.deepEqual(got, { bases: [address + '/'], first: 'BASE', second: 'extra', images: 1, body: '', lang: /lang/.test(html) ? 'de' : '' }, `${name}, ${address}`);
      }
    }
  } finally { await browser.close(); }
});
