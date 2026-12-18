'use strict';

// #1174: Tizen reports missing video codecs at registration so the server automatically serves
// 1080p H.264 copies for AV1/VP9/HEVC videos on panels that lack those decoders (e.g. Tizen 4.0).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TIZEN_JS = path.join(__dirname, '..', '..', 'tizen', 'js');

function loadCapabilities({ tizenVersion = null, canPlay = () => '' } = {}) {
  const sandbox = {
    console,
    document: {
      createElement(tag) {
        if (tag === 'video') return { canPlayType: canPlay };
        return {};
      },
    },
  };
  sandbox.window = sandbox;
  if (tizenVersion !== null) {
    sandbox.tizen = { systeminfo: { getCapability: () => tizenVersion } };
  }
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(TIZEN_JS, 'capabilities.js'), 'utf8'), sandbox, { filename: 'capabilities.js' });
  return sandbox.STCapabilities;
}

test('Tizen declares playback.missing_video_codecs', () => {
  const caps = loadCapabilities({ tizenVersion: '4.0' }).detect();
  assert.ok(caps.includes('playback.missing_video_codecs'));
});

test('Tizen 4.0 reports av1, vp9, hevc as missing codecs', () => {
  const missing = loadCapabilities({ tizenVersion: '4.0' }).missingVideoCodecs();
  assert.deepEqual(Array.from(missing), ['av1', 'vp9', 'hevc']);
});

test('Tizen 7.0 probes <video>.canPlayType and reports only unsupported codecs', () => {
  const cap = loadCapabilities({
    tizenVersion: '7.0',
    canPlay: (mime) => (mime.includes('av01') ? '' : 'probably'),
  });
  assert.deepEqual(Array.from(cap.missingVideoCodecs()), ['av1']);

  const allOk = loadCapabilities({
    tizenVersion: '7.0',
    canPlay: () => 'probably',
  });
  assert.deepEqual(Array.from(allOk.missingVideoCodecs()), []);
});
