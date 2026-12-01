import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const sha = value => createHash('sha256').update(value).digest('hex');
/** Science commands use the visible console and import panel only. No hidden session/API injection. */
export async function checkScientificImportsInterface(page, { onPhase = () => {}, observe = () => {} } = {}) {
  const request = page.getByRole('textbox', { name: 'JSON request', exact: true }), output = page.getByRole('textbox', { name: 'JSON response', exact: true }), panel = page.locator('.scientific-imports');
  const checks = []; let commands = 0;
  const pass = (name, metadata = {}) => { checks.push({ name, ...metadata }); observe(name); };
  const send = async (method, args = {}) => {
    const requestId = 'ui-import:' + ++commands; assert.ok(commands <= 2500);
    await request.fill(JSON.stringify({ protocolVersion: 1, requestId, method, arguments: args })); await page.getByRole('button', { name: 'Run command', exact: true }).click();
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const text = await output.inputValue(); assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
      if (text) { const result = JSON.parse(text); if (result.requestId === requestId) { if (result.ok !== true) throw Object.assign(new Error(), { code: typeof result.error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(result.error.code) ? result.error.code : 'VISIBLE_COMMAND_FAILED' }); return result.value; } }
      await page.waitForTimeout(25);
    }
    throw Object.assign(new Error(), { code: 'VISIBLE_CONSOLE_TIMEOUT' });
  };
  const readJSON = async summary => {
    const parts = []; let offset = 0;
    for (let n = 0; n < 2100; n++) {
      const part = await send('readArtifact', { runId: summary.runId, artifactId: summary.id, offset, limit: 1000 });
      assert.equal(part.offset, offset); assert.equal(part.rows.length, 1); const row = part.rows[0];
      assert.equal(row.format, 'json-text'); assert.equal(typeof row.text, 'string'); assert.ok(row.text.length <= 1000 && offset + row.text.length <= 2097152); parts.push(row.text); assert.equal(row.nextOffset, offset + row.text.length);
      if (!part.truncated) { const text = parts.join(''); assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); return JSON.parse(text); }
      assert.ok(row.nextOffset > offset); offset = row.nextOffset;
    }
    throw Object.assign(new Error(), { code: 'VISIBLE_CHUNK_LIMIT' });
  };
  const projectExport = async () => {
    const summary = await send('exportProject'), transfer = await readJSON(summary); assert.equal(transfer.format, 'crystal-project-text'); assert.equal(sha(transfer.text), transfer.sha256);
    return { project: JSON.parse(transfer.text), hash: transfer.sha256 };
  };
  const ready = () => panel.getByRole('button', { name: 'Retain scientific JSON', exact: true }).waitFor({ state: 'visible' });
  const retain = async text => {
    await panel.getByRole('textbox', { name: 'Canonical scientific JSON (512 KiB UTF-8 maximum)', exact: true }).fill(text);
    await panel.getByRole('button', { name: 'Retain scientific JSON', exact: true }).click();
    await panel.getByRole('status').filter({ hasText: /^(Record retained|Existing record retained)/ }).waitFor();
    assert.equal(await panel.getByRole('alert').count(), 0);
  };
  await onPhase('ready-and-reference'); await request.waitFor(); await ready(); await panel.getByRole('status').filter({ hasText: /Evidence metadata refreshed/ }).waitFor();
  const source = await send('getSource'), input = await send('getInputs'), reference = readFileSync('tests/contracts/r1-reference.ts', 'utf8'); assert.equal(sha(source.source), sha(reference));
  const submitted = await send('submitRun', { sourceRevision: source.revision, inputRevision: input.revision, idempotencyKey: 'visible-import-reference', mode: 'headless' });
  let run; const deadline = Date.now() + 120000;
  while (Date.now() < deadline) { run = await send('getRun', { runId: submitted.runId }); if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(run.state)) break; await page.waitForTimeout(100); }
  assert.equal(run.state, 'succeeded'); const listed = await send('listArtifacts', { runId: run.runId }), original = await projectExport(), savedRun = original.project.runs.find(value => value.runId === run.runId);
  assert.ok(savedRun && savedRun.source.hash === sha(reference) && savedRun.input.hash === input.hash && savedRun.manifest.emittedHash);
  pass('visible console runs exact reference through real shared compiler Worker and saved project', { sourceHash: savedRun.source.hash, inputHash: savedRun.input.hash, emittedHash: savedRun.manifest.emittedHash, originalRunHash: savedRun.hash });

  await onPhase('saved-hypothesis-registration');
  const route = listed.artifacts.find(value => value.name === 'selected-route.json'), evaluation = listed.artifacts.find(value => value.name === 'selected-cost.json'); assert.ok(route && evaluation && savedRun.manifest.scenarios[0]);
  const registration = { id: 'hypothesis:visible-import', version: '1', runId: run.runId, routeArtifactId: route.id, evaluationArtifactId: evaluation.id, scenarioRefId: savedRun.manifest.scenarios[0].id };
  await panel.getByRole('textbox', { name: 'Saved hypothesis registration JSON (4 KiB maximum)', exact: true }).fill(JSON.stringify(registration));
  await panel.getByRole('button', { name: 'Register original hypothesis', exact: true }).press('Enter'); await panel.getByRole('status').filter({ hasText: /^Original saved hypothesis registered/ }).waitFor();
  const metadata = await send('listImportedEvidence', { offset: 0, limit: 20 }), registered = await send('registerHypothesis', { registration, expectedProjectRevision: metadata.project.revision });
  assert.equal(registered.hypothesis.sourceHash, savedRun.source.hash); assert.equal(registered.hypothesis.inputHash, savedRun.input.hash); assert.equal(registered.project.revision, metadata.project.revision);
  pass('normal keyboard controls register actual saved route and preserve original source input scenario and recipe bindings', { hypothesisHash: registered.hypothesis.hash, routeArtifactHash: route.hash });

  await onPhase('canonical-structure-and-pagination');
  const { tutorialStructure } = await import('../src/tutorial.ts');
  const structureText = '\n' + JSON.stringify({ schema: 1, kind: 'structure', id: tutorialStructure.id, version: 'visible-1', record: tutorialStructure }) + '\n';
  await retain(structureText);
  const firstEvidence = await send('listImportedEvidence', { offset: 0, limit: 20 }); assert.equal(firstEvidence.total, 1); assert.equal(firstEvidence.rows[0].sourceHash, sha(structureText)); assert.equal(firstEvidence.rows[0].eligibility, 'quarantined');
  // Distinct explicit versions provide a finite real native page, never a fabricated preview.
  for (let n = 2; n <= 21; n++) await retain(JSON.stringify({ schema: 1, kind: 'structure', id: tutorialStructure.id, version: 'visible-' + n, record: tutorialStructure }));
  await panel.getByRole('button', { name: 'Next evidence', exact: true }).press('Enter'); await panel.getByText('21–21 of 21', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Previous evidence', exact: true }).press('Enter'); await panel.getByText('1–20 of 21', { exact: true }).waitFor();
  pass('canonical structure normal controls preserve exact text quarantine and real keyboard page twenty one', { records: 21, sourceHash: sha(structureText) });

  await onPhase('failed-and-partial-experimental-evidence');
  const unknown = { status: 'unknown', reasons: ['First-party UI fixture; no actual experiment or measurement performed'] }, routeRecord = await readJSON(route);
  const experiment = outcome => ({ schema: 1, kind: 'experiment', id: 'experiment:visible-' + outcome, version: '1', record: { id: 'experiment:visible-' + outcome, outcome, hypothesis: registered.hypothesis, specimen: unknown, performedRecipe: unknown, performedOutputId: null, phaseIdentification: unknown, inputAmounts: [], recoveredMass: { value: unknown, uncertainty: unknown }, acceptedMass: { value: unknown, uncertainty: unknown }, observedProperties: [], provenance: { ...routeRecord.route.provenance, origin: 'user_input', review: 'unreviewed' }, attachments: [], notes: 'First-party data-only failed/partial report fixture. No actual experimental validation.' } });
  const failedText = JSON.stringify(experiment('failed')); await retain(failedText);
  const partialText = JSON.stringify(experiment('partial'));
  await panel.getByLabel('Load a local JSON file', { exact: true }).setInputFiles({ name: 'partial.json', mimeType: 'application/json', buffer: Buffer.from(partialText) });
  await panel.getByRole('status').filter({ hasText: /^JSON text loaded locally/ }).waitFor(); await panel.getByRole('button', { name: 'Retain scientific JSON', exact: true }).click(); await panel.getByRole('status').filter({ hasText: /^Record retained/ }).waitFor();
  await panel.getByRole('button', { name: 'Next evidence', exact: true }).press('Enter'); await panel.getByText('21–23 of 23', { exact: true }).waitFor();
  await panel.getByText('Availability: restored · Outcome: failed', { exact: true }).waitFor(); await panel.getByText('Availability: restored · Outcome: partial', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Compare experiment experiment:visible-partial', exact: true }).press('Enter'); await panel.getByRole('heading', { name: 'Original hypothesis versus experiment experiment:visible-partial', exact: true }).waitFor();
  const comparison = await send('compareExperiment', { id: 'experiment:visible-partial', version: '1', offset: 0, limit: 20 }); assert.ok(comparison.total > 0 && comparison.rows.every(value => value.compatibility === 'unknown' && value.observed === null && value.predictionId));
  const revisions = await send('listImportedEvidence', { offset: 0, limit: 20 }), beforeDuplicate = revisions.project.revision; await panel.getByRole('button', { name: 'Retain scientific JSON', exact: true }).click(); await panel.getByRole('status').filter({ hasText: /^Existing record retained/ }).waitFor();
  assert.equal((await send('listImportedEvidence', { offset: 0, limit: 20 })).project.revision, beforeDuplicate);
  pass('JSON file controls retain failed and partial evidence with original prediction unknown comparison and duplicate CAS', { records: 23, comparisonRows: comparison.total, failedTextHash: sha(failedText), partialTextHash: sha(partialText) });

  await onPhase('bounded-file-text-and-malformed-registration');
  await panel.getByLabel('Load a local JSON file', { exact: true }).setInputFiles({ name: 'oversized.json', mimeType: 'application/json', buffer: Buffer.alloc(524289, 32) }); await panel.getByRole('alert').filter({ hasText: 'Scientific JSON file exceeds 512 KiB.' }).waitFor();
  await panel.getByRole('textbox', { name: 'Canonical scientific JSON (512 KiB UTF-8 maximum)', exact: true }).fill('é'.repeat(262145)); assert.equal(await panel.getByRole('button', { name: 'Retain scientific JSON', exact: true }).isDisabled(), true);
  await panel.getByRole('textbox', { name: 'Saved hypothesis registration JSON (4 KiB maximum)', exact: true }).fill('{"id":"unbound"}'); await panel.getByRole('button', { name: 'Register original hypothesis', exact: true }).click(); await panel.getByRole('alert').filter({ hasText: /Request failed: VALIDATION_FAILED/ }).waitFor();
  const finalMetadata = await send('listImportedEvidence', { offset: 0, limit: 20 }); assert.equal(finalMetadata.total, 23); assert.equal(finalMetadata.project.revision, beforeDuplicate);
  pass('oversized file UTF8 text and unbound registration fail without admitted evidence', { utf8TextBytes: 524290, rejectedFileBytes: 524289 });

  await onPhase('original-project-and-backup-integrity');
  const final = await projectExport(), finalRun = final.project.runs.find(value => value.runId === run.runId), authored = final.project.revisions.at(-1).document.authoredRecords;
  assert.equal(final.project.runs.length, 1); assert.equal(finalRun.hash, savedRun.hash); assert.equal(finalRun.source.hash, savedRun.source.hash); assert.equal(finalRun.input.hash, savedRun.input.hash);
  assert.ok(authored.some(value => value.recordType === 'scientific-import-record' && value.source.text === failedText) && authored.some(value => value.recordType === 'scientific-import-record' && value.source.text === partialText));
  assert.equal((await send('getSource')).hash, savedRun.source.hash); pass('portable backup preserves exact imported sources and immutable original prediction run', { originalRunHash: savedRun.hash, finalRunHash: finalRun.hash, authoredRecords: authored.length, portableHash: final.hash });

  await onPhase('narrow-keyboard-accessible-layout'); await page.setViewportSize({ width: 390, height: 844 });
  const region = panel.getByRole('region', { name: 'Scrollable exact experiment comparison', exact: true }); await region.focus(); await region.press('ArrowRight');
  const geometry = await panel.evaluate(element => { const rect = element.getBoundingClientRect(); return { width: rect.width, viewport: innerWidth, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }; });
  assert.ok(geometry.width <= geometry.viewport && geometry.scrollWidth <= geometry.clientWidth + 2);
  pass('narrow panel preserves readable hashes and keyboard scrollable exact comparison', geometry);
  return { checks, commands, records: 23, sourceHash: savedRun.source.hash, inputHash: savedRun.input.hash, originalRunHash: savedRun.hash, hypothesisHash: registered.hypothesis.hash, portableHash: final.hash };
}
