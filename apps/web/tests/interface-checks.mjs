import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { assertHostedEnvironment } from '../../../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../../../scripts/bootstrap-policy.mjs';
import { tutorialStudy } from '../src/tutorial.ts';
import { r1TutorialStudy } from '../src/r1-tutorial.ts';

const hash = text => createHash('sha256').update(text).digest('hex');
const source = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {\n  await ctx.output.json({ name: "interface-check", value: { checked: true } });\n}\n';
const loop = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { while (true) {} }\n';
const snapshot = page => page.evaluate(() => {
  const value = window.crystalWorkbench.snapshot;
  return { mode: value.mode, profile: value.profile ?? 'r0', ready: value.ready, revision: value.revision, runId: value.runId,
    busy: value.busy, state: value.state, source: value.source, artifacts: value.artifacts.map(item => ({ id: item.id, hash: item.hash })), project: value.project };
});
const safeSnapshot = value => ({ mode: value.mode, profile: value.profile, revision: value.revision, runId: value.runId,
  busy: value.busy, state: value.state, sourceSHA256: hash(value.source), artifacts: value.artifacts,
  ...(value.project ? { project: { id: value.project.id, revision: value.project.revision, durability: value.project.durability, unsaved: value.project.unsaved } } : {}) });

async function checkCostScenarioEditor(page, { tap, onPhase }) {
  await onPhase('cost-scenario-editor-load');
  const editor = page.getByTestId('cost-scenario-editor');
  await editor.waitFor();
  const disclosure = editor.getByTestId('cost-editor-disclosure');
  assert.equal(await disclosure.evaluate(element => element.open), false, 'detailed scenario fields are collapsed initially');
  await tap(disclosure.locator(':scope > summary'));
  const original = await page.evaluate(async () => await window.crystalDeveloper.getInputs());
  const scenarioName = Object.keys(original.inputs.costScenarios)[0];
  assert.ok(scenarioName);
  const originalScenario = original.inputs.costScenarios[scenarioName];
  assert.equal(await editor.getByLabel('Named cost scenario').inputValue(), scenarioName);
  const beforeRun = await snapshot(page);
  const date = page.getByLabel('Price date · explicit');
  let sourceEvidenceCheck = 'not-exercised-no-source-money-fixture';
  const sourceQuote = editor.locator('.cost-money').getByRole('button', { name: 'Replace with my assumption', exact: true });
  if (await sourceQuote.count()) {
    const sourceQuotePanel = sourceQuote.first().locator('xpath=ancestor::fieldset[contains(@class,"cost-money")]');
    assert.equal(await sourceQuotePanel.getByRole('textbox').first().isDisabled(), true, 'source-backed amount is read-only before conversion');
    sourceEvidenceCheck = 'dynamic-source-money-fixture';
  }

  await onPhase('cost-scenario-editor-invalid-draft');
  await date.fill('');
  await tap(editor.getByRole('button', { name: 'Save input revision', exact: true }));
  await page.getByTestId('cost-editor-message').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="cost-editor-message"]')?.textContent?.includes('Native validation rejected'));
  assert.equal(await date.inputValue(), '', 'invalid date remains in the user draft');
  const invalidState = await page.evaluate(async () => {
    const value = await window.crystalDeveloper.getInputs();
    return { revision: value.revision, hash: value.hash, runId: window.crystalWorkbench.snapshot.runId ?? null };
  });
  assert.equal(invalidState.revision, original.revision, 'rejected inputs do not advance the revision');
  assert.equal(invalidState.hash, original.hash, 'rejected inputs do not change the saved hash');
  assert.equal(invalidState.runId, beforeRun.runId ?? null, 'validation never submits a run');

  await onPhase('cost-scenario-editor-conflict');
  const draftDate = '2026-12-02';
  await date.fill(draftDate);
  const external = await page.evaluate(async name => {
    const current = await window.crystalDeveloper.getInputs();
    const inputs = JSON.parse(JSON.stringify(current.inputs));
    inputs.costScenarios[name].version = String(inputs.costScenarios[name].version) + '.external';
    const saved = await window.crystalDeveloper.setInputs({ expectedRevision: current.revision, inputs });
    return { revision: saved.revision, hash: saved.hash };
  }, scenarioName);
  await page.getByRole('alert').filter({ hasText: 'Input revision conflict' }).waitFor();
  assert.equal(await date.inputValue(), draftDate, 'revision conflict preserves the local draft');
  assert.equal(await editor.getByRole('button', { name: 'Save input revision', exact: true }).isDisabled(), true);
  const conflicted = await page.evaluate(() => ({ runId: window.crystalWorkbench.snapshot.runId ?? null,
    inputRevision: window.crystalWorkbench.snapshot.inputRevision, inputHash: window.crystalWorkbench.snapshot.inputHash }));
  assert.equal(conflicted.runId, beforeRun.runId ?? null, 'external input edit does not submit a run');
  assert.equal(conflicted.inputRevision, external.revision);
  assert.equal(conflicted.inputHash, external.hash);

  await onPhase('cost-scenario-editor-explicit-reload');
  await tap(editor.getByRole('button', { name: 'Discard draft and load current inputs', exact: true }));
  await page.waitForFunction(revision => document.querySelector('[data-testid="cost-input-revision"]')?.textContent?.includes(String(revision)), external.revision);
  assert.equal(await date.inputValue(), originalScenario.priceDate, 'only explicit discard reloads over the draft');

  const currentSourceQuote = editor.locator('.cost-money').getByRole('button', { name: 'Replace with my assumption', exact: true });
  if (await currentSourceQuote.count()) {
    const sourceQuotePanel = currentSourceQuote.first().locator('xpath=ancestor::fieldset[contains(@class,"cost-money")]');
    const amount = sourceQuotePanel.getByRole('textbox').first();
    assert.equal(await amount.isDisabled(), true);
    await tap(currentSourceQuote.first());
    assert.equal(await amount.isDisabled(), false, 'explicit assumption conversion unlocks the quote');
    const assumptionFields = sourceQuotePanel.locator('.cost-evidence');
    await assumptionFields.locator('input').fill('Hosted editor assumption reference');
    await assumptionFields.locator('textarea').fill('Explicit user replacement for the source-backed quote in this synthetic UI check.');
  }

  // Exercise fresh user-assumption evidence on a category transition, then restore unknown coverage.
  const categories = page.locator('.cost-category');
  const categoryCount = await categories.count();
  let selectedCategory;
  for (let index = 0; index < categoryCount; index++) {
    const row = categories.nth(index);
    const categoryId = await row.getAttribute('data-cost-category');
    const categoryStatus = row.getByLabel(`${categoryId} status`, { exact: true });
    const status = await categoryStatus.inputValue();
    if (status === 'unknown') {
      selectedCategory = categoryId;
      await categoryStatus.selectOption('not-applicable');
      assert.equal(await row.locator('.cost-evidence input').inputValue(), '', 'new category coverage starts with a blank assumption reference');
      assert.equal(await row.locator('.cost-evidence textarea').inputValue(), '', 'new category coverage starts with a blank assumption rationale');
      await categoryStatus.selectOption('unknown');
      break;
    }
  }
  assert.ok(selectedCategory, 'scenario has unknown category coverage to exercise fresh assumption evidence');
  await date.fill(draftDate);
  const selectedRow = page.locator(`[data-cost-category="${selectedCategory}"]`);
  await selectedRow.getByLabel(`${selectedCategory} status`, { exact: true }).selectOption('unknown');
  const unknownReason = 'Hosted UI fixture: no declared category value.';
  await selectedRow.getByLabel(`${selectedCategory} unknown reason(s)`, { exact: true }).fill(unknownReason);
  const beforeSave = await page.evaluate(async () => ({ runId: window.crystalWorkbench.snapshot.runId ?? null,
    saved: await window.crystalDeveloper.getInputs() }));
  await tap(editor.getByRole('button', { name: 'Save input revision', exact: true }));
  await page.waitForFunction(() => document.querySelector('[data-testid="cost-editor-message"]')?.textContent?.startsWith('Saved input revision'));
  const saved = await page.evaluate(async () => ({ snapshot: window.crystalWorkbench.snapshot,
    inputs: await window.crystalDeveloper.getInputs() }));
  assert.ok(saved.inputs.revision > beforeSave.saved.revision);
  assert.notEqual(saved.inputs.hash, beforeSave.saved.hash);
  assert.equal(saved.snapshot.runId ?? null, beforeSave.runId, 'saving revised inputs never submits a run');
  assert.equal(saved.inputs.inputs.costScenarios[scenarioName].priceDate, draftDate);
  assert.equal(saved.inputs.inputs.costScenarios[scenarioName].categories.find(value => value.category === selectedCategory)?.status, 'unknown');
  assert.deepEqual(saved.inputs.inputs.costScenarios[scenarioName].categories.find(value => value.category === selectedCategory)?.reasons, [unknownReason]);
  if (sourceEvidenceCheck === 'dynamic-source-money-fixture') {
    const retained = JSON.stringify(saved.inputs.inputs.costScenarios[scenarioName]);
    assert.ok(retained.includes('Hosted editor assumption reference'));
    assert.ok(retained.includes('Explicit user replacement for the source-backed quote in this synthetic UI check.'));
  }
  return { scenarioName, originalInputRevision: original.revision, conflictInputRevision: external.revision,
    savedInputRevision: saved.inputs.revision, savedInputHash: saved.inputs.hash, priceDate: draftDate,
    unknownCategory: selectedCategory, sourceEvidenceCheck, categoryEvidenceCheck: 'dynamic-reset-to-unknown', runIdBeforeManualRun: saved.snapshot.runId ?? null };
}

/** Called only by the parent's guarded hosted browser runner after navigation.
 * No server, build, package installation, browser launch or deployment occurs here.
 * `touch` requires a real Playwright hasTouch context; it is not a physical-device claim.
 */
export async function checkWorkbenchInterface(page, { profile = 'r0', mode = 'standalone', touch = false, r1Enabled = false, onPhase = () => {}, onVisual = () => {} } = {}) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  await onPhase('startup-and-editor-switch');
  const checks = [];
  const tap = locator => touch ? locator.tap() : locator.click();
  await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 90000 });
  assert.equal((await snapshot(page)).profile, profile);
  assert.equal((await snapshot(page)).mode, mode);
  if (!r1Enabled) assert.equal(await page.getByRole('link', { name: 'Open R1 candidate', exact: true }).count(), 0);

  // Rich and plain presentation must share the same exact document and revision.
  const initial = await snapshot(page);
  assert.equal(initial.source, profile === 'r1' ? r1TutorialStudy : tutorialStudy, 'fresh native profile uses its exact tutorial');
  const usePlain = page.getByRole('button', { name: 'Use plain editor', exact: true });
  if (await usePlain.count()) await tap(usePlain);
  const editor = page.getByRole('textbox', { name: 'Study source, plain editor', exact: true });
  await editor.waitFor();
  assert.equal(await editor.inputValue(), initial.source);
  assert.equal((await snapshot(page)).revision, initial.revision);
  if (mode !== 'headless') {
    await tap(page.getByRole('button', { name: 'Use rich editor', exact: true }));
    const rich = await snapshot(page);
    assert.equal(rich.source, initial.source); assert.equal(rich.revision, initial.revision);
    await tap(page.getByRole('button', { name: 'Use plain editor', exact: true }));
  }
  checks.push({ name: 'one-document-editor-switch', sourceSHA256: hash(initial.source), revision: initial.revision });

  await onPhase('clipboard');
  await tap(page.getByRole('button', { name: 'Copy source', exact: true }));
  await page.waitForFunction(() => /^(Source copied\.|Clipboard access is unavailable\.)/.test(document.querySelector('.notice')?.textContent ?? ''));
  const manualCopy = page.getByRole('textbox', { name: 'Source to copy', exact: true });
  const copyFallback = await manualCopy.count() > 0;
  if (copyFallback) {
    assert.equal(await manualCopy.inputValue(), initial.source);
    await tap(page.getByRole('button', { name: 'Close clipboard field', exact: true }));
  }
  await tap(page.getByRole('button', { name: 'Paste source', exact: true }));
  await page.waitForFunction(() => /^(Source replaced\.|Paste into the field below)/.test(document.querySelector('.notice')?.textContent ?? ''));
  const manualPaste = page.getByRole('textbox', { name: 'Source to paste', exact: true });
  const pasteFallback = await manualPaste.count() > 0;
  if (pasteFallback) {
    await manualPaste.fill(initial.source);
    await tap(page.getByRole('button', { name: 'Replace source', exact: true }));
  }
  assert.equal((await snapshot(page)).source, initial.source, 'normal clipboard or manual paste preserves exact source');
  checks.push({ name: 'clipboard-or-labelled-fallback', copyFallback, pasteFallback, touch });

  let costScenarioCheck;
  if (profile === 'r1') costScenarioCheck = await checkCostScenarioEditor(page, { tap, onPhase });

  await onPhase('exact-tutorial-run');
  await tap(page.getByRole('button', { name: 'Run study', exact: true }));
  await page.waitForFunction(() => !window.crystalWorkbench.snapshot.busy && window.crystalWorkbench.snapshot.state === 'succeeded', null, { timeout: 120000 });
  const tutorial = await snapshot(page);
  assert.ok(tutorial.artifacts.length > 0);
  assert.equal(await page.evaluate(() => window.crystalWorkbench.latestResult.run.source.hash), hash(initial.source));
  checks.push({ name: 'exact-tutorial-explicit-ui-run', sourceSHA256: hash(initial.source), artifacts: tutorial.artifacts.length, runId: tutorial.runId,
    ...(costScenarioCheck ? { costScenarioInputRevision: costScenarioCheck.savedInputRevision, costScenarioInputHash: costScenarioCheck.savedInputHash } : {}) });
  if (profile === 'r0') await onVisual('r0-tutorial');
  if (profile === 'r1') {
    await onPhase('durable-table-and-linked-inspection');
    await page.getByTestId('scientific-table').first().waitFor();
    const select = page.locator('#output-panel').getByRole('button', { name: /^Select / }).first();
    await select.waitFor(); await select.press('Enter');
    const selected = page.getByTestId('linked-selection');
    const routeId = await selected.getAttribute('data-route-id'), evaluationId = await selected.getAttribute('data-evaluation-id');
    assert.ok(routeId && evaluationId);
    await tap(page.getByRole('tab', { name: 'Routes', exact: true }));
    await page.locator('#output-panel [data-renderer="cytoscape"]').waitFor();
    assert.equal(await selected.getAttribute('data-route-id'), routeId);
    await tap(page.getByRole('tab', { name: 'Costs', exact: true }));
    await page.locator('#output-panel [data-renderer="chartjs"]').waitFor();
    assert.equal(await selected.getAttribute('data-evaluation-id'), evaluationId);
    assert.ok(await page.locator('#output-panel').innerText().then(value => value.includes(`price date ${costScenarioCheck.priceDate}`)), 'CostsPanel reflects the explicitly saved price date');
    assert.ok(await page.locator('#output-panel').innerText().then(value => value.includes(costScenarioCheck.unknownCategory)), 'CostsPanel shows the explicitly unknown category');
    const retainedInput = await page.evaluate(async () => await window.crystalDeveloper.getInputs());
    assert.equal(retainedInput.revision, costScenarioCheck.savedInputRevision, 'manual run used the saved input revision');
    assert.equal(retainedInput.hash, costScenarioCheck.savedInputHash, 'manual run retained the saved input hash');
    const provenance = page.getByText('Exact totals, unknowns, missing inputs, conditions, method and provenance', { exact: true });
    await tap(provenance);
    await page.locator('#output-panel pre').filter({ hasText: costScenarioCheck.unknownCategory }).waitFor();
    assert.ok(await page.locator('#output-panel pre').filter({ hasText: 'user-assumption' }).count() > 0, 'existing user-assumption provenance remains visible');
    if (!touch) await onVisual('r1-costs');
    await tap(page.getByRole('tab', { name: 'Table', exact: true }));
    await page.getByTestId('scientific-table').first().waitFor();
    if (touch) await onVisual('r1-table');
    assert.equal((await snapshot(page)).runId, tutorial.runId, 'linked inspection does not submit science');
    checks.push({ name: 'actual-durable-table-linked-route-cost-inspection', routeId, evaluationId });
  }

  await onPhase('keyboard-run-and-stale-results');
  const before = await snapshot(page);
  await editor.fill(source);
  await page.waitForFunction(expected => window.crystalWorkbench.snapshot.source === expected, source);
  assert.equal((await snapshot(page)).runId, before.runId, 'editing does not submit a run');
  await page.waitForFunction(() => window.crystalWorkbench.snapshot.ready && !window.crystalWorkbench.snapshot.busy, null, { timeout: 90000 });
  await onPhase('keyboard-run-ready');
  await editor.press('Control+Enter');
  await onPhase('keyboard-run-submitted');
  await page.waitForFunction(previous => {
    const value = window.crystalWorkbench.snapshot;
    return value.runId !== previous && !value.busy && value.state === 'succeeded';
  }, before.runId ?? null, { timeout: 90000 });
  await onPhase('keyboard-run-terminal');
  const executed = await snapshot(page);
  assert.ok(executed.artifacts.length > 0);
  assert.equal(await page.evaluate(() => window.crystalWorkbench.latestResult.run.source.source), source);
  assert.equal(await page.evaluate(() => window.crystalWorkbench.latestResult.run.source.hash), hash(source));
  await editor.fill(source + '\n// Next revision, deliberately not run.\n');
  await page.getByTestId('stale-results').waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const stale = await snapshot(page);
  assert.equal(stale.runId, executed.runId); assert.equal(stale.busy, false);
  assert.deepEqual(stale.artifacts, executed.artifacts);
  checks.push({ name: 'keyboard-run-and-stale-retained-results', runId: stale.runId, revision: stale.revision, originalSourceSHA256: hash(source) });

  if (!touch) {
    await onPhase('splitter');
    await page.setViewportSize({ width: 1440, height: 1000 });
    const separator = page.getByRole('separator', { name: 'Resize source and results' });
    await separator.focus(); await separator.press('ArrowRight');
    assert.equal(await separator.getAttribute('aria-valuenow'), '55');
    await separator.press('End'); assert.equal(await separator.getAttribute('aria-valuenow'), '70');
    await separator.press('Home'); assert.equal(await separator.getAttribute('aria-valuenow'), '30');
    await separator.press('Enter'); assert.equal(await separator.getAttribute('aria-valuenow'), '50');
    const bounds = await separator.boundingBox(); assert.ok(bounds);
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 60);
    await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 + 80, bounds.y + 60); await page.mouse.up();
    assert.ok(Number(await separator.getAttribute('aria-valuenow')) > 50);
    await tap(page.getByRole('button', { name: 'Focus results', exact: true }));
    assert.equal(await page.locator('#source-pane').isVisible(), false);
    await tap(page.getByRole('button', { name: 'Restore split', exact: true }));
    assert.equal(await page.locator('#source-pane').isVisible(), true);
    assert.equal(await separator.getAttribute('aria-valuenow'), '50');
    checks.push({ name: 'keyboard-and-pointer-splitter-focus-restore', limits: [30, 70] });
  }

  await onPhase('visible-semantic-diagnostic');
  const invalid = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { const count: number = "invalid"; }\n';
  const previous = (await snapshot(page)).runId;
  await editor.fill(invalid);
  await tap(page.getByRole('button', { name: 'Run study', exact: true }));
  await page.waitForFunction(before => {
    const value = window.crystalWorkbench.snapshot;
    return value.runId !== before && !value.busy && value.state === 'failed';
  }, previous, { timeout: 90000 });
  assert.ok(await page.locator('.diagnostic-list').innerText());
  const diagnostic = await page.evaluate(() => ({ codes: window.crystalWorkbench.snapshot.diagnostics.map(item => item.code), vmCreated: window.crystalWorkbench.latestResult.runtime?.stats.vmCreated ?? null }));
  assert.ok(diagnostic.codes.includes(2322)); assert.notEqual(diagnostic.vmCreated, true);
  checks.push({ name: 'visible-type-diagnostic-before-runtime', ...diagnostic });

  await onPhase('loop-start');
  await editor.fill(loop);
  await tap(page.getByRole('button', { name: 'Run study', exact: true }));
  await page.waitForFunction(() => window.crystalWorkbench.snapshot.state === 'running', null, { timeout: 90000 });
  await onPhase('intentional-stop');
  if (touch) await tap(page.getByRole('button', { name: 'Stop', exact: true }));
  else await page.keyboard.press('Escape');
  await page.waitForFunction(() => !window.crystalWorkbench.snapshot.busy && window.crystalWorkbench.snapshot.state === 'cancelled', null, { timeout: 30000 });
  await onPhase('stop-complete');
  const stopped = await snapshot(page);
  await onPhase('fresh-recovery');
  await editor.fill(source);
  await tap(page.getByRole('button', { name: 'Run study', exact: true }));
  await page.waitForFunction(previous => {
    const value = window.crystalWorkbench.snapshot;
    return value.runId !== previous && !value.busy && value.state === 'succeeded';
  }, stopped.runId, { timeout: 90000 });
  checks.push({ name: 'explicit-stop-and-fresh-recovery', stopInput: touch ? 'Playwright touch context' : 'keyboard Escape', final: safeSnapshot(await snapshot(page)) });

  if (profile === 'r1') {
    await onPhase('project-save-export-open');
    await tap(page.getByRole('button', { name: 'Save project', exact: true }));
    await page.getByText('Project saved in this browser.', { exact: true }).waitFor();
    const saved = await snapshot(page); assert.equal(saved.project.durability, 'indexeddb');
    const downloadPromise = page.waitForEvent('download');
    await tap(page.getByRole('button', { name: 'Export project', exact: true }));
    const downloaded = await downloadPromise, file = await downloaded.path(); assert.ok(file);
    assert.ok(statSync(file).size <= 8 * 1024 * 1024);
    const bytes = readFileSync(file), portable = JSON.parse(bytes.toString('utf8'));
    assert.equal(portable.id, saved.project.id);
    assert.equal(portable.revisions.at(-1).document.source.source, source);
    assert.ok(portable.runs.length >= 2);
    await page.getByText('Open saved project', { exact: true }).click();
    await page.getByLabel('Project ID in this browser', { exact: true }).fill(saved.project.id);
    const openedPromise = page.context().waitForEvent('page');
    await tap(page.getByRole('link', { name: 'Open project in new tab', exact: true }));
    const opened = await openedPromise;
    await opened.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 90000 });
    const reopened = await snapshot(opened);
    assert.equal(reopened.project.id, saved.project.id); assert.equal(reopened.source, source);
    assert.equal(reopened.runId, undefined, 'opening does not rerun a study');
    assert.deepEqual(reopened.artifacts, saved.artifacts);
    await opened.close();
    checks.push({ name: 'actual-project-save-export-open-inert', projectId: saved.project.id, portableBytes: bytes.length, portableSHA256: hash(bytes), restoredArtifacts: reopened.artifacts.length });
  }

  await onPhase('narrow-layout');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'narrow layout overflows horizontally');
  checks.push({ name: 'narrow-stacked-layout', width: 390, physicalMobile: 'unmeasured', touch });
  return { profile, mode, checks, limitations: ['Hosted browser interaction proof; not physical mobile, Safari/iOS or accessibility certification.',
    'Clipboard fallback records the actual permission outcome; it does not claim every browser grants clipboard access.'] };
}
