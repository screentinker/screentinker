#!/usr/bin/env node
// The Windows server bundle (server/packaging/windows/build.ps1) names its Node version as plain text,
// which dependabot cannot see, while the Docker images pin node:22-slim by digest, which it bumps.
// This check reads the Node version inside the pinned image and fails when build.ps1 names another,
// so a Node security bump can never land in one and silently miss the other (it did: 22.23.5 and
// 22.24.0 reached Docker while the Windows bundle stayed on 22.23.4).
'use strict';
const fs = require('fs');
const path = require('path');

const repo = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');

async function json(url, headers = {}) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

async function imageNodeVersion(digest) {
  const { token } = await json('https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull');
  const auth = { Authorization: `Bearer ${token}` };
  const base = 'https://registry-1.docker.io/v2/library/node';
  const index = await json(`${base}/manifests/${digest}`, { ...auth, Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' });
  const amd64 = (index.manifests || []).find((m) => m.platform && m.platform.os === 'linux' && m.platform.architecture === 'amd64');
  if (!amd64) throw new Error(`no linux/amd64 image in ${digest}`);
  const manifest = await json(`${base}/manifests/${amd64.digest}`, { ...auth, Accept: amd64.mediaType });
  const config = await json(`${base}/blobs/${manifest.config.digest}`, auth);
  const env = (config.config && config.config.Env) || [];
  const v = env.find((e) => e.startsWith('NODE_VERSION='));
  if (!v) throw new Error(`no NODE_VERSION in the image config of ${digest}`);
  return v.slice('NODE_VERSION='.length);
}

(async () => {
  const digests = new Set();
  for (const f of ['Dockerfile', 'Dockerfile.embedded']) {
    for (const m of read(f).matchAll(/^FROM node:[^@\s]+@(sha256:[0-9a-f]{64})/gm)) digests.add(m[1]);
  }
  if (digests.size !== 1) throw new Error(`expected one node image digest across the Dockerfiles, found ${digests.size}: ${[...digests].join(', ')}`);
  const [digest] = digests;
  const ps1 = read('server/packaging/windows/build.ps1');
  const win = (ps1.match(/\$NodeVersion = "([0-9.]+)"/) || [])[1];
  if (!win) throw new Error('could not read $NodeVersion from build.ps1');
  const docker = await imageNodeVersion(digest);
  if (docker !== win) {
    console.error(`::error::Node versions differ: the Docker image (${digest.slice(0, 19)}) is ${docker}, server/packaging/windows/build.ps1 is ${win}. ` +
      `Update $NodeVersion and $NodeSha256 (win-x64.zip from https://nodejs.org/dist/v${docker}/SHASUMS256.txt) in build.ps1.`);
    process.exit(1);
  }
  console.log(`Node pins agree: Docker and the Windows bundle both use ${docker}.`);
})().catch((e) => { console.error(`::error::check-node-pins: ${e.message}`); process.exit(1); });
