import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Treat the worker and host strictly as text. No imports, compilation or worker emulation.
const read = file => readFileSync(new URL('../' + file, import.meta.url));
const worker = 'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js';
const host = worker.replace('worker.js', 'host.mjs');
const profile = 'solver-pipeline/hosted-cafes-qh9-gpujs-pages/profile.json';
const workflow = '.github/workflows/dataviewer-pages.yml';
const sha = b => createHash('sha256').update(b).digest('hex');
const text = read(worker).toString();

function checkPublication(source) {
  assert.match(source, /device\.lost\.then\(info => \{\s*if \(!cleanupStarted \|\| info\?\.reason !== 'destroyed'\) deviceLost = true;\s*\}, \(\) => \{ deviceLost = true; \}\);/);
  assert.equal(source.match(/deviceLost = false/g)?.length, 1);
  assert.equal(source.match(/cleanupStarted = true/g)?.length, 1);
  assert.equal(source.match(/self\.postMessage\(/g)?.length, 1);
  const executable = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n');
  assert.match(executable, /cleanupStarted = true;\s*try \{ await gpu\?\.destroy\(\); response\.cleanup = 'completed'; \}\s*catch \{ response = \{ ok: false, code: 'GPUJS_CLEANUP', cleanup: 'unconfirmed', dispatches, submissions, readbacks \}; \}\s*\}\s*if \(deviceLost && response\.cleanup === 'completed'\) \{\s*response = \{ ok: false, code: 'GPUJS_DEVICE_LOST', cleanup: 'completed', dispatches, submissions, readbacks \};\s*\}\s*self\.postMessage\(response\);/);
  const kernel = source.indexOf('const values = await kernel(');
  const early = source.indexOf("if (deviceLost) fail('GPUJS_DEVICE_LOST')");
  const digest = source.indexOf('const inputSHA256 = await digest(');
  const cleanup = source.indexOf('cleanupStarted = true;');
  const last = source.indexOf("if (deviceLost && response.cleanup === 'completed')");
  assert.ok(kernel > 0 && kernel < early && early < digest && digest < cleanup && cleanup < last);
}

test('the final publication gate follows both asynchronous digests and confirmed cleanup', () => {
  checkPublication(text);
  const parentShape = text.replace(/  if \(deviceLost && response.cleanup === 'completed'\) \{[\s\S]*?\n  \}/, '');
  assert.throws(() => checkPublication(parentShape));
  assert.throws(() => checkPublication(text.replace('!cleanupStarted || ', '')));
  assert.throws(() => checkPublication(text.replace("response.cleanup === 'completed'", 'response.ok')));
  assert.throws(() => checkPublication(text.replace("self.postMessage(response)", "await later(); self.postMessage(response)")));
});

test('device loss cannot become an explicit unsubmitted CPU fallback or a completed GPU value', () => {
  const adapter = read(host).toString();
  const block = adapter.slice(adapter.indexOf('if (!data.ok)'), adapter.indexOf("if (data.backend !== 'webgpu'"));
  assert.match(block, /\['GPUJS_UNAVAILABLE','GPUJS_RUNTIME','GPUJS_FALLBACK'\]\.includes\(data.code\)/);
  assert.match(block, /data.submissions === 0 && data.dispatches === 0 && data.readbacks === 0/);
  assert.match(block, /complete\(Object.assign\(Error\(\[.*'GPUJS_DEVICE_LOST'/);
  assert.match(adapter, /data.cleanup !== 'completed'.*quarantineHost\('GPUJS_CLEANUP'\)/);
});

function checkDeployment(bytes, source, yaml) {
  const entries = JSON.parse(bytes).files.filter(row => row.path === worker);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].sha256, sha(source));
  assert.equal(entries[0].bytes, source.length);
  const gitBlob = createHash('sha1').update('blob ' + source.length + '\0').update(source).digest('hex');
  assert.equal(entries[0].gitBlob, gitBlob);
  const guard = yaml.split('\n').filter(line => line.includes('sha256sum ' + profile));
  assert.equal(guard.length, 1);
  assert.ok(guard[0].includes("'" + sha(bytes) + "'"));
}

test('pages rejects a changed worker under stale pins and a refreshed profile under the prior pin', () => {
  const body = read(worker), bytes = read(profile), yaml = read(workflow).toString();
  checkDeployment(bytes, body, yaml);
  const stale = Buffer.from(body);
  stale[0] ^= 1;
  assert.throws(() => checkDeployment(bytes, stale, yaml));
  const control = yaml.replace(sha(bytes), '0'.repeat(64));
  assert.throws(() => checkDeployment(bytes, body, control));
  assert.throws(() => checkDeployment(bytes, body, yaml + '\n' + yaml));
});

test('a mixed worker envelope is refused before CPU fallback or successful reply custody', () => {
  const adapter = read(host).toString();
  const failure = adapter.indexOf('if (!data.ok)');
  const fallback = adapter.indexOf("data.code.toLowerCase()", failure);
  const success = adapter.indexOf("if (data.backend !== 'webgpu'", fallback);
  const cpuGuard = adapter.slice(failure, fallback);
  const gpuGuard = adapter.slice(fallback, success);
  assert.ok(failure > 0 && fallback > failure && success > fallback);
  assert.match(cpuGuard, /Object.keys\(data\).*'ok','cleanup','code','dispatches','submissions','readbacks'.*includes\(key\)/);
  assert.match(cpuGuard, /GPUJS_RESULT.*return;/);
  assert.match(gpuGuard, /Object.keys\(data\).*'ok','cleanup','backend','values','deviceIdentitySHA256'/);
  assert.match(gpuGuard, /data.hardwareGainEligible !== false.*GPUJS_RESULT/);
  assert.doesNotMatch(gpuGuard, /'code'|'fallbackReason'|'cancelled'/);
});
