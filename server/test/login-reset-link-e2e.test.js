'use strict';

/*
 * #1327: a server that cannot send email must not offer "Forgot your password?". The real login page in a
 * real browser (skipped without Chrome), against a server without email, one with email, and an older
 * server that does not say (the link stays).
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, startServer, launch } = require('./helpers/web-player-e2e');

const SMTP = { EMAIL_TRANSPORT: 'smtp', SMTP_HOST: '127.0.0.1', SMTP_PORT: '9', SMTP_FROM: 'ScreenTinker <noreply@example.com>' };
const NONE = { EMAIL_TRANSPORT: '', SMTP_HOST: '', SMTP_PORT: '', SMTP_USER: '', SMTP_FROM: '', GRAPH_TENANT_ID: '', GRAPH_CLIENT_ID: '', GRAPH_CLIENT_SECRET: '', GRAPH_SENDER_EMAIL: '' };

describe('login page: the password reset link', { skip: SKIP }, () => {
  let plain, mail, browser;
  before(async () => {
    [plain, mail, browser] = await Promise.all([startServer('reset-none', NONE), startServer('reset-smtp', SMTP), launch()]);
  });
  after(async () => { if (browser) await browser.close(); for (const s of [plain, mail]) if (s) await s.stop(); });

  async function login(srv, { asOlderServer = false } = {}) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    if (asOlderServer) {
      await page.setRequestInterception(true);
      page.on('request', async (r) => {
        if (new URL(r.url()).pathname !== '/api/auth/config') return r.continue();
        const cfg = await (await fetch(srv.base + '/api/auth/config')).json();
        delete cfg.password_reset_email;
        return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(cfg) });
      });
    }
    await page.goto(srv.base + '/app#/login', { waitUntil: 'load' });
    await page.waitForSelector('#loginBtn', { timeout: 20000 });
    const seen = await page.evaluate(() => ({ link: !!document.getElementById('forgotLink'), email: !!document.getElementById('loginEmail') }));
    if (seen.link) {
      await page.evaluate(() => document.getElementById('forgotLink').click());
      seen.form = await page.evaluate(() => getComputedStyle(document.getElementById('forgotForm')).display !== 'none');
    }
    await ctx.close();
    assert.deepEqual(errors, []);
    return seen;
  }

  test('no email on the server: sign-in works as before, without the link', async () => {
    assert.deepEqual(await login(plain), { link: false, email: true });
  });
  test('email on the server: the link is there and opens the form', async () => {
    assert.deepEqual(await login(mail), { link: true, email: true, form: true });
  });
  test('an older server that does not say: the link stays', async () => {
    assert.deepEqual(await login(plain, { asOlderServer: true }), { link: true, email: true, form: true });
  });
});
