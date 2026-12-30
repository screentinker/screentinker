// One JSON line per finished test, for scripts/security-gate.js: which file, passed or not, skipped or not.
export default async function* gateReporter(source) {
  for await (const e of source) {
    if (e.type !== 'test:pass' && e.type !== 'test:fail') continue;
    const d = e.data;
    if (d.details && d.details.type === 'suite') continue;
    yield JSON.stringify({ ok: e.type === 'test:pass', name: d.name, file: d.file || null, skip: d.skip ?? null, todo: d.todo ?? null }) + '\n';
  }
}
