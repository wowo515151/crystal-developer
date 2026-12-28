import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { captureOwnedWorkbenchDOM, classifyOwnedProcessExit } from '../scripts/capture-owned-workbench-dom.mjs';

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  return child;
}

const shape = ['id="ready"', 'Reviewed static marker'];
const capture = (child, options = {}) => {
  const stages = [];
  return { stages, pending: captureOwnedWorkbenchDOM({ spawnProcess: () => child, chrome: 'fixed', args: [],
    requiredMarkers: shape, timeoutMs: 100, postDOMExitGraceMs: 30, onStage: stage => stages.push(stage), ...options }) };
};

test('split stream ignores an early inert HTML token and accepts the later reviewed final shape', async () => {
  const child = fakeChild();
  const { stages, pending } = capture(child);
  child.stdout.write('<html><div id="ready">Reviewed static marker</div><script>const token="</html>');
  await new Promise(resolve => setTimeout(resolve, 5));
  child.stdout.write('";</script></html>\n');
  const result = await pending;
  assert.match(result.dom, /id="ready"/);
  assert.equal(result.lifecycle.graceExpired, true);
  assert.equal(result.lifecycle.closeObserved, false);
  assert.equal(stages.filter(stage => stage.stage === 'dom-suffix-candidate').length, 2);
  assert.equal(stages.at(-1).stage, 'dom-complete-exit-grace-expired');
  assert.equal(JSON.stringify(stages).includes('Reviewed static marker'), false);
  assert.equal(JSON.stringify(stages).includes('token='), false);
});

test('clean zero exit during the bounded post-DOM grace is accepted', async () => {
  const child = fakeChild();
  const { stages, pending } = capture(child);
  child.stdout.write('<html><div id="ready">Reviewed static marker</div></html>');
  setTimeout(() => {
    child.exitCode = 0;
    child.emit('close', 0, null);
  }, 2);
  const result = await pending;
  assert.equal(result.lifecycle.closeObserved, true);
  assert.equal(result.lifecycle.closeCode, 0);
  assert.equal(result.lifecycle.closeSignal, null);
  assert.equal(stages.at(-1).stage, 'dom-process-close-zero');
});

test('nonzero exit or unexpected signal after DOM is withheld', async () => {
  for (const ending of [{ code: 1, signal: null }, { code: null, signal: 'SIGTERM' }]) {
    const child = fakeChild();
    const { stages, pending } = capture(child);
    child.stdout.write('<html><div id="ready">Reviewed static marker</div></html>');
    setTimeout(() => {
      child.exitCode = ending.code;
      child.signalCode = ending.signal;
      child.emit('close', ending.code, ending.signal);
    }, 2);
    await assert.rejects(pending, /Chrome exited unexpectedly/);
    assert.equal(stages.some(stage => stage.stage === 'process-close'), true);
    assert.equal(JSON.stringify(stages).includes('Reviewed static marker'), false);
  }
});

test('timeout reports bounded stream and process state without DOM or diagnostics', async () => {
  const child = fakeChild();
  const { stages, pending } = capture(child, { timeoutMs: 10 });
  child.stdout.write('<html><div>partial');
  child.stderr.write('secret diagnostic text');
  await assert.rejects(pending, /Chrome DOM timeout/);
  const timeout = stages.at(-1);
  assert.equal(timeout.stage, 'dom-timeout');
  assert.equal(timeout.stdoutBytes, 18);
  assert.equal(timeout.stderrBytes, 22);
  assert.equal(timeout.childExitCode, null);
  assert.equal(timeout.htmlComplete, false);
  assert.equal(JSON.stringify(stages).includes('partial'), false);
  assert.equal(JSON.stringify(stages).includes('secret'), false);
});

test('close before reviewed DOM shape is an explicit failure', async () => {
  const child = fakeChild();
  const { stages, pending } = capture(child);
  child.stdout.write('<html><div>incomplete</div></html>');
  child.exitCode = 0;
  child.stdout.end();
  child.stderr.end();
  child.emit('close', 0, null);
  await assert.rejects(pending, /Chrome DOM shape mismatch/);
  assert.equal(stages.at(-1).stage, 'process-close');
  assert.equal(stages.at(-1).htmlComplete, false);
  assert.equal(JSON.stringify(stages).includes('incomplete'), false);
});

test('DOM byte cap fails before accepting a complete suffix beyond the cap', async () => {
  const child = fakeChild();
  const { stages, pending } = capture(child, { maxBytes: 16 });
  child.stdout.write('<html>too long</html>');
  await assert.rejects(pending, /DOM size limit/);
  assert.equal(stages.at(-1).stage, 'dom-size-limit');
  assert.equal(stages.at(-1).stdoutBytes > 16, true);
  assert.equal(JSON.stringify(stages).includes('too long'), false);
});

test('unobserved process exit cannot pass an exact cleanup-signal check', () => {
  const unobserved = classifyOwnedProcessExit({ observed: false, exitCode: null, signalCode: null }, 'SIGTERM');
  assert.deepEqual(unobserved, { observed: false, exitCode: null, signalCode: null, acceptable: false });
  assert.equal(classifyOwnedProcessExit({ observed: true, exitCode: null, signalCode: 'SIGTERM' }, 'SIGTERM').acceptable, true);
  assert.equal(classifyOwnedProcessExit({ observed: true, exitCode: null, signalCode: 'SIGTERM' }, null).acceptable, false);
  assert.equal(classifyOwnedProcessExit({ observed: true, exitCode: 0, signalCode: null }).acceptable, true);
});
