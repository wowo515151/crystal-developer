import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectRetainedElectronicChooser } from '../apps/headless/src/retained-electronic-chooser.ts';
import { inspectRetainedSpectralDensityMetadata } from '../packages/data/src/retained-spectral-density-metadata.ts';

const view = readFileSync(new URL('../apps/web/owned-workbench/retained-plane-view.mjs', import.meta.url), 'utf8');
const html = readFileSync(new URL('../apps/web/owned-workbench/index.html', import.meta.url), 'utf8');

test('workbench exposes exact-edge supplied intervals through the shared checker', () => {
  assert.match(view, /inspectRetainedSpectralDensityMetadata\(\{/);
  assert.match(view, /siteId: el\('projection-site'\)\.value/);
  assert.match(view, /orbitalIndex: Number\(el\('projection-orbital'\)\.value\)/);
  assert.match(view, /const edges = product\?\.energy\?\.edgesEV/);
  assert.match(view, /clearSpectralDensity\('Projection selection changed/);
  assert.match(view, /clearSpectralDensity\(el\('spectral-product'\)\.value\.trim\(\)/);
  assert.match(view, /outside supplied partial channels/);
  assert.match(html, /data-part="spectral-from"/);
  assert.match(html, /data-part="spectral-to"/);
  assert.match(html, /data-part="spectral-rows"/);
  assert.match(html, /states\/cell/);
  assert.equal(typeof inspectRetainedSpectralDensityMetadata, 'function');
});

test('workbench result scope stays declarative and does not claim solving or physical qualification', () => {
  assert.match(view, /Exact edge-aligned supplied-bin arithmetic only/);
  assert.match(view, /no occupation, interpolation, normalization, solver, rights or physical qualification/);
  assert.doesNotMatch(view, /inspectRetainedSpectralDensity\(/);
});

test('output chooser reports evidence levels and routes to existing bounded inspectors', () => {
  for (const output of ['orbital', 'group', 'density', 'spectrum', 'motion', 'transport', 'dynamics'])
    assert.match(html, new RegExp('value="' + output + '"'));
  assert.match(view, /function refreshCapabilities\(\)/);
  assert.match(view, /Archive index: .*archive not opened/);
  assert.match(view, /Electronic models admitted: 0/);
  assert.match(view, /complete degenerate groups/);
  assert.match(view, /bulk transport mesh, occupations or transport solver/);
  assert.match(view, /no native electron-dynamics solver is connected/);
  assert.match(view, /function routeCapability\(\)/);
  assert.match(view, /target\.focus\(\)/);
  assert.match(view, /clearProjection\(\);\s*status\('Operation cancelled/);
  for (const clear of ['clearDensity', 'clearSpectralDensity', 'clearMotion'])
    assert.match(view, new RegExp('function ' + clear + '\\([\\s\\S]*?refreshCapabilities\\(\\);'));
  assert.match(view, /function eligibilityInputsChanged\(\)[\s\S]*?refreshCapabilities\(\);/);
});

test('browser electronic chooser uses shared exact IDs and invalidates stale scope', async () => {
  const scope = { text: '', formula: '', availability: 'all' };
  const records = await inspectRetainedElectronicChooser({
    mode: 'record-first', output: 'orbital', structureId: null, scope
  });
  assert.equal(records.choices.length, 28);
  assert.equal(records.output.unit, 'eV; declared projection weight (dimensionless)');
  assert.equal(records.controls.archiveAcquisition, false);
  assert.equal(records.controls.modelAdmissionCount, 0);

  const selectedId = records.choices[0].structureId;
  const exact = await inspectRetainedElectronicChooser({
    mode: 'record-first', output: 'density', structureId: selectedId, scope
  });
  assert.equal(exact.selection.status, 'exact-match');
  assert.equal(exact.selection.record.structureId, selectedId);
  assert.equal(exact.output.unit, 'Å⁻³');

  const method = await inspectRetainedElectronicChooser({
    mode: 'method-first', output: 'spectrum', structureId: null, scope
  });
  assert.equal(method.choices.length, 3);
  assert.equal(method.method, 'JARVIS-WTB 3D v1');
  assert.ok(method.choices.every(row => row.candidate && row.structureId));

  for (const [output, unit] of [['transport', 'tensor quantities; no unit established'], ['dynamics', 'not established']]) {
    const withheld = await inspectRetainedElectronicChooser({
      mode: 'record-first', output, structureId: null, scope
    });
    assert.equal(withheld.output.availability, 'scoped-unsupported');
    assert.equal(withheld.output.unit, unit);
    assert.equal(withheld.controls.modelAdmissionCount, 0);
  }

  assert.match(html, /data-part="electronic-chooser-mode"/);
  assert.match(html, /data-part="electronic-chooser-output-select"/);
  assert.match(html, /data-part="electronic-chooser-rows"/);
  assert.match(view, /inspectRetainedElectronicChooser\(input, request\.signal\)/);
  assert.match(view, /JSON\.stringify\(input\) !== JSON\.stringify\(electronicChooserInput\(\)\)/);
  assert.match(view, /structure\.value = choice\.structureId/);
  assert.match(view, /Use exact record/);
});
