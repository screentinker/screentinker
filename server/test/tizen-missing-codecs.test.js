'use strict';

// #1174: Tizen reports missing video codecs at registration so the server automatically serves
// 1080p H.264 copies for AV1/VP9/HEVC videos on panels that lack those decoders.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TIZEN_JS = path.join(__dirname, '..', '..', 'tizen', 'js');

function loadCapabilities({ tizenVersion = null, canPlay = () => '', msSupported = null, createVideoThrows = false } = {}) {
  const sandbox = {
    console,
    document: {
      createElement(tag) {
        if (tag === 'video') {
          if (createVideoThrows) throw new Error('no video');
          return canPlay ? { canPlayType: canPlay } : {};
        }
        return {};
      },
    },
  };
  sandbox.window = sandbox;
  if (msSupported) {
    sandbox.MediaSource = { isTypeSupported: msSupported };
  }
  if (tizenVersion !== null) {
    sandbox.tizen = { systeminfo: { getCapability: () => tizenVersion } };
  }
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(TIZEN_JS, 'capabilities.js'), 'utf8'), sandbox, { filename: 'capabilities.js' });
  return sandbox.STCapabilities;
}

test('Tizen declares playback.missing_video_codecs only when a codec is missing', () => {
  const missing = loadCapabilities({ tizenVersion: '4.0', canPlay: (m) => (m.includes('av01') ? '' : 'probably') });
  assert.ok(missing.detect().includes('playback.missing_video_codecs'));

  const allOk = loadCapabilities({ tizenVersion: '7.0', canPlay: () => 'probably' });
  assert.equal(allOk.detect().includes('playback.missing_video_codecs'), false);
});

test('Tizen 4.0 probes <video>.canPlayType so panels with HEVC do not downgrade to 1080p H.264', () => {
  const cap = loadCapabilities({
    tizenVersion: '4.0',
    canPlay: (mime) => (mime.includes('hvc1') || mime.includes('hev1') ? 'probably' : ''),
  });
  assert.deepEqual(Array.from(cap.missingVideoCodecs()), ['av1', 'vp9']);
});

test('Tizen 4.0 falls back to [av1, vp9] (not hevc) when the video probe throws or is unavailable', () => {
  assert.deepEqual(Array.from(loadCapabilities({ tizenVersion: '4.0', createVideoThrows: true }).missingVideoCodecs()), ['av1', 'vp9']);
  assert.deepEqual(Array.from(loadCapabilities({ tizenVersion: '4.0', canPlay: null }).missingVideoCodecs()), ['av1', 'vp9']);
  assert.deepEqual(Array.from(loadCapabilities({ tizenVersion: '7.0', createVideoThrows: true }).missingVideoCodecs()), []);
});

test('MediaSource.isTypeSupported and alternate codec strings (hev1, vp09, av01 webm) count as supported', () => {
  const cap = loadCapabilities({
    tizenVersion: '7.0',
    canPlay: () => '',
    msSupported: (mime) => mime.includes('hev1') || mime.includes('vp09') || mime === 'video/webm; codecs="av01.0.05M.08"',
  });
  assert.deepEqual(Array.from(cap.missingVideoCodecs()), []);
});

test('Tizen 7.0 reports only unsupported codecs', () => {
  const cap = loadCapabilities({
    tizenVersion: '7.0',
    canPlay: (mime) => (mime.includes('av01') ? '' : 'probably'),
  });
  assert.deepEqual(Array.from(cap.missingVideoCodecs()), ['av1']);
});
