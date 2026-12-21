'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, startServer, launch } = require('./helpers/web-player-e2e');

test('playlist links open the owning deck, inspect the image in its folder and edit the original widget', { skip: SKIP }, async (t) => {
  const srv = await startServer('playlist-sources');
  t.after(() => srv.stop());
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  const post = (path, data) => srv.api('POST', path, data);
  const deck = await post('/slide-decks', { name: 'News', doc: { slides: ['One', 'Two'].map((name) => ({
    name, template: { elements: [{ slot: 'head', kind: 'head', box: { x: 5, y: 40, w: 60 } }] }, fields: { head: name },
  })) } });
  const child = (await post(`/slide-decks/${deck.id}/publish`, {})).published.playlist_id;
  const widget = await post('/widgets', { name: 'Lobby clock', widget_type: 'clock', config: { format: '24h' } });
  const parent = await post('/playlists', { name: 'News' });
  const path = `/playlists/${parent.id}`;
  await post(path + '/items', { child_playlist_id: child });
  await post(path + '/items', { widget_id: widget.id });
  const image = await srv.upload(require('node:path').join(__dirname, '../../frontend/assets/samples/welcome-screen.jpg'), 'image/jpeg');
  await post(path + '/items', { content_id: image.id });
  const root = await post('/folders', { name: 'Studio' });
  const folder = await post('/folders', { name: 'Photos', parent_id: root.id });
  await srv.api('PUT', '/content/' + image.id, { folder_id: folder.id });
  await page.evaluateOnNewDocument((token) => {
    localStorage.setItem('token', token);
    localStorage.setItem('rd_onboarded', '1');
  }, srv.token);
  await page.goto(srv.base + '/app#' + path, { waitUntil: 'networkidle2' });
  const nested = `#playlistItems a[href="#/playlists/${child}"]`;
  const slides = `aside a[href="#/slides?deck=${deck.id}"]`;
  await page.waitForSelector(nested);
  assert.equal(await page.$(slides), null, 'same name does not imply deck ownership');
  await page.click(nested);
  await page.waitForSelector(slides);
  assert.equal(await page.$eval(slides, (link) => link.closest('aside').previousElementSibling?.id), 'playlistDesc');
  assert.deepEqual(await page.$$eval('#playlistItems .playlist-source-link', (links) => links.map((a) => a.hash)), []);
  await page.click(slides);
  await page.waitForFunction(() => document.querySelectorAll('#strip [data-slide]').length === 2);
  await page.goBack();
  await page.waitForSelector(slides);
  await page.goBack();
  const photo = `#playlistItems a[href="#/content?open=${image.id}"]`;
  await page.waitForSelector(photo);
  await page.click(photo);
  await page.waitForSelector(`#libTree [data-folder="${folder.id}"].is-current`, { visible: true });
  await page.waitForSelector(`#contentGrid [data-id="${image.id}"].is-open`, { visible: true });
  await page.waitForSelector('#libInspector .lib-insp-name', { visible: true });
  assert.equal(await page.$eval('#libInspFolder', (el) => el.value), folder.id);
  assert.equal(await page.$eval('#libInspector .lib-insp-name', (el) => el.textContent), image.filename);
  await page.goBack();
  const edit = `#playlistItems a[href="#/widgets?edit=${widget.id}"]`;
  await page.waitForSelector(edit);
  await page.click(edit);
  await page.waitForSelector('#wName', { visible: true });
  assert.equal(await page.$eval('#wName', (el) => el.value), 'Lobby clock');
  await page.$eval('#wName', (el) => el.select());
  await page.type('#wName', 'Lobby clock updated');
  await page.click('#saveWidgetBtn');
  await page.waitForSelector('#widgetModal', { hidden: true });
  const saved = await srv.api('GET', '/widgets');
  assert.equal(saved.find((w) => w.id === widget.id).name, 'Lobby clock updated');
});
