import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NativeThermoelectricAuthority } from '../../packages/thermoelectric/src/curves.ts';
import { calculateTeBi2Te3OutOfPlaneReference } from '../../packages/thermoelectric/src/source-reference.ts';
import { teBi2Te3CurveInputs, teBi2Te3SourceSnapshot, teBi2Te3SourceSnapshotJson, teBi2Te3SourceSnapshotSha256 } from '../../packages/data/src/te-bi2te3-reference.mjs';

async function sha256(text) {
  assert.ok(globalThis.crypto?.subtle, 'Node runtime must provide Web Crypto');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

test('Curated factual snapshot is bounded, attributed, and bound to its own exact bytes', async () => {
  assert.equal(await sha256(teBi2Te3SourceSnapshotJson), teBi2Te3SourceSnapshotSha256);
  assert.equal(teBi2Te3SourceSnapshot.source.doi, '10.1038/srep19129');
  assert.equal(teBi2Te3SourceSnapshot.source.license, 'CC BY 4.0');
  assert.match(teBi2Te3SourceSnapshot.source.attributionNotice, /changes include exact native unit normalization/u);
  assert.match(teBi2Te3SourceSnapshot.limits.identity, /no unique physical film/u);
  assert.equal(teBi2Te3CurveInputs.length, 3);
});

test('Pinned source curves use native units and return conditional nominal PF/ZT with provenance intact', async () => {
  const result = await calculateTeBi2Te3OutOfPlaneReference();
  assert.equal(result.scope, 'source-reference-only');
  assert.equal(result.scientificAdmission, false);
  assert.equal(result.sourceSnapshotSHA256, teBi2Te3SourceSnapshotSha256);
  assert.deepEqual(result.curves.map(curve => curve.quantity), ['seebeck', 'conductivity', 'kappa-total']);
  for (const curve of result.curves) {
    assert.equal(curve.identity.source.origin, 'declared-source');
    assert.equal(curve.identity.source.sha256, result.sourceSnapshotSHA256);
    assert.equal(curve.identity.paperId, '10.1038/srep19129');
    assert.equal(curve.context.carrierType, 'n');
    assert.equal(curve.context.carrierConcentration, null);
    assert.equal(curve.context.dopingModel, null);
    assert.equal(curve.relaxation.kind, 'measured');
    assert.equal(curve.relaxation.tauSeconds, null);
    assert.equal(curve.uncertainty.kind, 'reported');
    assert.equal(curve.samples.length, 1);
    assert.equal(curve.samples[0].temperatureK, 300);
    assert.equal(curve.samples[0].sourceIndex, 0);
  }
  const seebeck = result.curves[0], conductivity = result.curves[1], thermal = result.curves[2];
  assert.equal(seebeck.canonicalUnit, 'V/K');
  assert.ok(Math.abs(seebeck.samples[0].value - (-50e-6)) < 1e-20);
  assert.equal(seebeck.samples[0].inputValue, -50);
  assert.ok(Math.abs(seebeck.uncertainty.minus - 5e-6) < 1e-20);
  assert.deepEqual(seebeck.sourceInput.uncertainty, { kind: 'reported', minus: 5, plus: 5, unit: 'uV/K' });
  assert.equal(conductivity.canonicalUnit, 'S/m');
  assert.equal(conductivity.samples[0].value, 320000);
  assert.equal(conductivity.samples[0].inputValue, 0.32);
  assert.equal(conductivity.normalization.inputUnit, '(μΩ·m)−1');
  assert.equal(conductivity.uncertainty.minus, 40000);
  assert.deepEqual(conductivity.sourceInput.uncertainty, { kind: 'reported', minus: 0.04, plus: 0.04, unit: '(μΩ·m)−1' });
  assert.equal(conductivity.method.id, 'manzano-2016-four-probe-out-of-plane-conductivity');
  assert.equal(thermal.samples[0].value, 2.3);
  assert.equal(thermal.method.id, 'manzano-2016-photoacoustic-out-of-plane-effective-kappa');
  assert.equal(thermal.electricalBoundary, 'open-circuit');
  assert.match(thermal.method.version, /conditional zero-applied-current/u);
  assert.equal(thermal.uncertainty.minus, 0.2);
  assert.deepEqual(thermal.sourceInput.uncertainty, { kind: 'reported', minus: 0.2, plus: 0.2, unit: 'W/(m*K)' });
  const { powerFactor, zt } = result.calculation;
  assert.equal(powerFactor.status, 'known');
  assert.ok(Math.abs(powerFactor.value - 0.0008) < 1e-15);
  assert.equal(powerFactor.conditional, true);
  assert.equal(powerFactor.conductivityProvenance.sourceUnit, '(μΩ·m)−1');
  assert.equal(powerFactor.conductivityProvenance.sourceValue, 0.32);
  assert.equal(powerFactor.conductivityProvenance.sourceIndex, 0);
  assert.equal(powerFactor.conductivityProvenance.uncertainty, 'reported-input-retained-unpropagated');
  assert.equal(zt.status, 'known');
  assert.ok(Math.abs(zt.value - (0.0008 * 300 / 2.3)) < 1e-15);
  assert.equal(zt.conditional, true);
  assert.equal(zt.totalKappaWPerMK, 2.3);
  assert.equal(result.calculation.uncertainty.kind, 'unknown');
  assert.equal(result.calculation.measurementStatus, 'not-a-measured-derived-property');
  assert.equal(result.calculation.scientificAdmission, false);
  assert.equal(result.calculation.publicAvailability, 'unavailable');
  assert.equal(teBi2Te3SourceSnapshot.point.reportedZT.value, 0.104);
  assert.match(teBi2Te3SourceSnapshot.point.reportedZT.status, /not a measurement of ZT/u);
});

test('Native source-reference authority rejects any changed approved input bytes', async () => {
  const result = await calculateTeBi2Te3OutOfPlaneReference();
  const conductivity = teBi2Te3CurveInputs[1];
  const approvedHash = result.curves[1].normalization.curveSHA256;
  const authority = new NativeThermoelectricAuthority([{ curveSHA256: approvedHash, scope: 'source-reference' }], sha256);
  const tampered = structuredClone(conductivity);
  tampered.samples[0].value = 0.321;
  await assert.rejects(authority.admit(JSON.stringify(tampered)), { code: 'REFERENCE_NOT_ADMITTED' });
});

test('Standalone UI card invokes native calculation and keeps the point out of saved material/MgO flows', async () => {
  const source = await readFile(new URL('../../apps/web/src/shared-material-study.tsx', import.meta.url), 'utf8');
  assert.match(source, /data-testid="te-bi2te3-source-reference"/u);
  assert.match(source, /calculateTeBi2Te3OutOfPlaneReference\(\)/u);
  assert.match(source, /CC BY 4\.0/u);
  assert.match(source, /Save this source reference/u);
  assert.match(source, /Inspect saved reference/u);
  assert.match(source, /inspectTeBi2Te3SourceReferenceCapture\(project\.id, project\.revision\)/u);
  assert.match(source, /saveTeBi2Te3SourceReferenceCapture\(result, project\.id, project\.revision\)/u);
  assert.match(source, /stored arithmetic remains unverified until you recompute/u);
  assert.match(source, /separate TDTR value is 2\.4 ± 0\.2/u);
  assert.doesNotMatch(source, /PF ≈ 0\.0008|ZT ≈ 0\.104/u);
  assert.equal(teBi2Te3SourceSnapshot.point.temperature.value, 300);
});
