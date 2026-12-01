import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { assertHostedEnvironment } from '../../../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../../../scripts/bootstrap-policy.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const source = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {\n  await ctx.output.json({name:"console-proof",value:{checked:true,exact:"123.00000000000000000001",label:"synthetic 🧪"}});\n}\n';

/** All discovery/configuration/validation/run/inspection uses visible DOM controls.
 * No evaluate(), hidden session method or in-page API call is used in this proof.
 */
export async function checkVisibleConsole(page, { onPhase = () => {} } = {}) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  const checks = [], request = page.getByRole('textbox', { name: 'JSON request', exact: true }), response = page.getByRole('textbox', { name: 'JSON response', exact: true });
  let ordinal = 0, commands = 0;
  const readResponse = async (expected, previousSequence) => {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const text = await response.inputValue(); assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
      if (text) { const parsed = JSON.parse(text); if (parsed.requestId === expected && (previousSequence === undefined || await response.getAttribute('data-response-sequence') !== previousSequence)) return parsed; }
      await page.waitForTimeout(25);
    }
    throw Object.assign(new Error('Console response deadline'), { code: 'CONSOLE_RESPONSE_TIMEOUT' });
  };
  const send = async (method, arguments_ = {}, expectedCode, step = method) => {
    const requestId = 'ui-console:' + ++ordinal;
    await request.fill(JSON.stringify({ protocolVersion: 1, requestId, method, arguments: arguments_ }));
    await onPhase('command-' + step + '-ready');
    commands++; await page.getByRole('button', { name: 'Run command', exact: true }).click();
    const result = await readResponse(requestId);
    await onPhase('command-' + step + '-response');
    assert.equal(result.protocolVersion, 1);
    if (expectedCode) { assert.equal(result.ok, false); assert.equal(result.error.code, expectedCode); }
    else assert.equal(result.ok, true);
    return result;
  };
  const raw = async (text, code) => {
    const previousSequence = await response.getAttribute('data-response-sequence');
    await request.fill(text); commands++; await page.getByRole('button', { name: 'Run command', exact: true }).click();
    const result = await readResponse('invalid-request', previousSequence); assert.equal(result.ok, false); assert.equal(result.error.code, code);
  };
  const readJSONArtifact = async summary => {
    const parts = []; let units = 0, offset = 0, pages = 0;
    while (pages++ < 4210) {
      const pageResult = (await send('readArtifact', { runId: summary.runId, artifactId: summary.id, offset, limit: 1000 })).value;
      assert.equal(pageResult.offset, offset); assert.equal(pageResult.rows.length, 1);
      const row = pageResult.rows[0]; assert.equal(row.format, 'json-text'); assert.equal(row.encoding, 'utf-16');
      assert.equal(typeof row.text, 'string'); assert.ok(row.text.length <= 1000);
      parts.push(row.text); units += row.text.length; assert.ok(units <= 4 * 1024 * 1024 + 8192);
      assert.equal(row.nextOffset, offset + row.text.length);
      if (!pageResult.truncated) { assert.equal(units, pageResult.total); const text = parts.join(''); return { value: JSON.parse(text), pages, bytes: Buffer.byteLength(text), sha256: sha(text) }; }
      assert.ok(row.nextOffset > offset); offset = row.nextOffset;
    }
    throw Object.assign(new Error('Bounded console chunk count'), { code: 'CONSOLE_CHUNK_LIMIT' });
  };

  await page.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor();
  await onPhase('discovery');
  await page.getByRole('button', { name: 'Prepare getCapabilities', exact: true }).click();
  let command = JSON.parse(await request.inputValue()); assert.equal(command.method, 'getCapabilities');
  commands++; await page.getByRole('button', { name: 'Run command', exact: true }).click();
  const capabilities = (await readResponse(command.requestId)).value;
  for (const method of ['getSource', 'setSource', 'getInputs', 'setInputs', 'validate', 'submitRun', 'getRun', 'readEvents', 'listArtifacts', 'readArtifact', 'exportProject']) assert.ok(capabilities.methods.includes(method));
  await page.getByRole('button', { name: 'Prepare getApiReference', exact: true }).click();
  command = JSON.parse(await request.inputValue()); assert.equal(command.method, 'getApiReference');
  commands++; await page.getByRole('button', { name: 'Run command', exact: true }).click();
  const reference = (await readResponse(command.requestId)).value;
  assert.ok(reference.methods.some(method => method.name === 'setSource' && method.requestSchema.endsWith(':SetSourceRequest')));
  checks.push({ name: 'normal-control-capability-and-host-reference-discovery', methods: capabilities.methods.length, schemas: reference.methods.length });

  await onPhase('source-input-revisions');
  const previousSource = (await send('getSource')).value, previousInputs = (await send('getInputs')).value;
  const changed = (await send('setSource', { expectedRevision: previousSource.revision, source })).value;
  assert.equal(changed.source, source); assert.equal(changed.hash, sha(source)); assert.ok(changed.revision > previousSource.revision);
  const input = (await send('setInputs', { expectedRevision: previousInputs.revision, inputs: previousInputs.inputs })).value;
  assert.equal(input.revision, previousInputs.revision + 1); assert.equal(input.hash, previousInputs.hash);
  await send('setSource', { expectedRevision: previousSource.revision, source: 'invalid stale replacement' }, 'REVISION_CONFLICT');
  assert.equal((await send('getSource')).value.hash, changed.hash);
  checks.push({ name: 'normal-control-atomic-source-input-revisions-and-conflict', sourceRevision: changed.revision, sourceHash: changed.hash, inputRevision: input.revision, inputHash: input.hash });

  await onPhase('validate-submit-poll');
  const revisions = { sourceRevision: changed.revision, inputRevision: input.revision };
  const validation = (await send('validate', revisions, undefined, 'validate-exact')).value;
  assert.equal(validation.accepted, true); assert.equal(validation.executed, false); assert.equal(validation.sourceHash, changed.hash); assert.equal(validation.inputHash, input.hash);
  const submission = { ...revisions, mode: 'visual', idempotencyKey: 'visible-console:' + crypto.randomUUID() };
  const queued = (await send('submitRun', submission, undefined, 'submit-first')).value;
  assert.equal((await send('submitRun', submission, undefined, 'submit-duplicate')).value.runId, queued.runId);
  await send('submitRun', { ...submission, sourceRevision: changed.revision + 1 }, 'IDEMPOTENCY_CONFLICT', 'submit-conflict');
  let terminal;
  for (let attempt = 0; attempt < 1200; attempt++) {
    terminal = (await send('getRun', { runId: queued.runId }, undefined, 'poll-status')).value;
    if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(terminal.state)) break;
    await page.waitForTimeout(100);
  }
  assert.equal(terminal.state, 'succeeded'); assert.equal(terminal.sourceHash, changed.hash); assert.equal(terminal.inputHash, input.hash);
  checks.push({ name: 'normal-control-validation-idempotent-submission-and-poll', runId: queued.runId, state: terminal.state, sourceHash: terminal.sourceHash, inputHash: terminal.inputHash, compilerVersion: terminal.compilerVersion });

  await onPhase('events-artifact-and-input-stale');
  const events = (await send('readEvents', { runId: queued.runId, after: 0, limit: 20 })).value;
  assert.ok(Array.isArray(events.events)); assert.equal(typeof events.gap, 'boolean');
  const listed = (await send('listArtifacts', { runId: queued.runId })).value;
  const artifact = listed.artifacts.find(item => item.name === 'console-proof'); assert.ok(artifact);
  const retained = await readJSONArtifact(artifact);
  assert.deepEqual(retained.value, { checked: true, exact: '123.00000000000000000001', label: 'synthetic 🧪' });
  const nextInput = (await send('setInputs', { expectedRevision: input.revision, inputs: input.inputs })).value;
  assert.match(await page.getByTestId('stale-results').innerText(), /input/);
  assert.equal((await send('getRun', { runId: queued.runId })).value.state, 'succeeded');
  assert.deepEqual((await send('listArtifacts', { runId: queued.runId })).value.artifacts.map(item => item.id), listed.artifacts.map(item => item.id));
  checks.push({ name: 'normal-control-event-and-exact-artifact-inspection-input-edit-stale-no-replacement', artifactId: artifact.id, artifactHash: artifact.hash, payloadHash: retained.sha256, pages: retained.pages, eventCount: events.events.length });

  await onPhase('export-through-returned-chunks');
  const summary = (await send('exportProject')).value;
  const exported = await readJSONArtifact(summary);
  assert.equal(exported.value.format, 'crystal-project-text'); assert.equal(exported.value.version, 1); assert.equal(exported.value.encoding, 'utf-8');
  assert.equal(sha(exported.value.text), exported.value.sha256); assert.equal(Buffer.byteLength(exported.value.text), exported.value.bytes);
  const portable = JSON.parse(exported.value.text);
  assert.equal(portable.revisions.at(-1).document.source.source, source);
  assert.equal(portable.revisions.at(-1).document.input.revision, nextInput.revision);
  assert.equal(portable.revisions.at(-1).document.input.hash, nextInput.hash);
  assert.ok(portable.runs.some(run => run.runId === queued.runId));
  checks.push({ name: 'normal-control-staged-project-export-all-utf16-chunks', artifactId: summary.id, artifactHash: summary.hash, portableHash: exported.value.sha256, portableBytes: exported.value.bytes, transportHash: exported.sha256, pages: exported.pages });

  await onPhase('invalid-json-and-bounds');
  await raw('(() => { throw new Error("not JSON"); })()', 'INVALID_REQUEST');
  await raw('{"protocolVersion":1,"requestId":"duplicate","method":"getSource","method":"getInputs","arguments":{}}', 'INVALID_REQUEST');
  await raw(JSON.stringify({ protocolVersion: 1, requestId: 'oversized', method: 'getSource', arguments: { padding: 'é'.repeat(525000) } }), 'RESOURCE_LIMIT');
  await raw(JSON.stringify({ protocolVersion: 1, requestId: 'deep', method: 'getSource', arguments: { nested: Array.from({ length: 70 }).reduce(value => [value], null) } }), 'RESOURCE_LIMIT');
  await send('createCampaign', {}, 'UNAVAILABLE');
  assert.equal((await send('getSource')).value.hash, changed.hash);
  checks.push({ name: 'normal-control-no-eval-duplicate-utf8-byte-depth-and-r2-denials' });

  await onPhase('copy-download-response');
  await send('getCapabilities'); const visible = await response.inputValue();
  await page.getByRole('button', { name: 'Copy JSON response', exact: true }).click();
  await page.getByText('JSON response copied.', { exact: true }).waitFor();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON response', exact: true }).click();
  const downloaded = await downloadPromise, filename = await downloaded.path(); assert.ok(filename);
  assert.ok(statSync(filename).size <= 2 * 1024 * 1024); const downloadedBytes = readFileSync(filename);
  assert.equal(sha(downloadedBytes), sha(visible));
  checks.push({ name: 'normal-control-response-copy-and-exact-json-download', responseBytes: downloadedBytes.length, responseHash: sha(downloadedBytes) });
  return { checks, commands, sourceHash: changed.hash, runId: queued.runId,
    limitations: ['Only visible control interactions exercise discovery, source/inputs, run/poll, inspection and export; no hidden API or page-JS evaluation is used.', 'Synthetic protocol smoke study; scientific accuracy is not asserted.', 'Request/response/source/project/artifact bodies remain inside the hosted test process; observations contain hashes/counts/identities only.'] };
}

/** Deliberate missing-clipboard-API profile; all exercised actions stay visible. */
export async function checkConsoleTouchFallback(page) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  const { expect } = await import('@playwright/test');
  const request = page.getByRole('textbox', { name: 'JSON request', exact: true }), response = page.getByRole('textbox', { name: 'JSON response', exact: true });
  await page.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Prepare getCapabilities', exact: true }).tap();
  const command = JSON.parse(await request.inputValue());
  await page.getByRole('button', { name: 'Run command', exact: true }).tap();
  let result;
  for (let attempt = 0; attempt < 3600; attempt++) {
    const text = await response.inputValue();
    if (text) { result = JSON.parse(text); if (result.requestId === command.requestId) break; }
    await page.waitForTimeout(25);
  }
  assert.equal(result?.ok, true);
  await page.getByRole('button', { name: 'Copy JSON response', exact: true }).tap();
  await page.getByText('Clipboard access is unavailable. The response is selected; copy with your keyboard or touch selection menu.', { exact: true }).waitFor();
  await expect(response).toBeFocused();
  return { name: 'touch-console-api-unavailable-injected-manual-copy-fallback', responseHash: sha(await response.inputValue()), methods: result.value.methods.length,
    limitations: ['Clipboard API absence is explicitly injected in the hosted context; this is not a physical-device or real permission-denial claim.'] };
}
