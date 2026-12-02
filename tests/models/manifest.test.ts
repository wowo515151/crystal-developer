import { canonical, decode, metricUnits, modelLimits, parseManifest, STATIC_TREATMENT, staticMetrics } from '../../packages/models/src/manifest.ts';
import { modelContent } from '../../packages/models/src/admission.ts';
import { assert, clone, fixture, makeStaticFixture, rejects, type Observe } from './fixtures.ts';
import type { HashText } from '../../packages/models/src/admission.ts';
export async function runManifestChecks(hash: HashText, test: Observe) {
  const f = await fixture(hash);
  await test('closed synthetic manifest is immutable and preserves target conditions and unknown uncertainty', () => { const parsed = parseManifest(f.manifest); assert(Object.isFrozen(parsed) && Object.isFrozen(parsed.features.specs) && parsed.outputs[0].uncertainty.kind === 'unknown' && parsed.domain.conditionBounds.temperatureK!.min === 290); });
  for (const [name, mutate] of [
    ['unknown schema', (x: Record<string, unknown>) => { x.schemaVersion = 2; }], ['unknown format', (x: Record<string, unknown>) => { x.format = 'onnx-unproven'; }], ['unknown extension', (x: Record<string, unknown>) => { x.extphase = 'approved'; }],
  ] as const) await test(name + ' cannot become a model contract', async () => { const bad = clone(f.manifest) as unknown as Record<string, unknown>; mutate(bad); await rejects(() => parseManifest(bad)); });
  await test('zero normalization scale and missing-value imputation are rejected', async () => { const bad = clone(f.manifest); bad.features.scales[0] = 0; await rejects(() => parseManifest(bad)); (bad.features as unknown as Record<string, unknown>).missing = 'mean'; await rejects(() => parseManifest(bad)); });
  await test('feature dimensions ordering duplicates and condition units are bounded', async () => { for (const mode of ['dimension', 'duplicate', 'unit']) { const bad = clone(f.manifest); if (mode === 'dimension') bad.features.means.pop(); if (mode === 'duplicate') bad.features.specs[1].id = bad.features.specs[0].id; if (mode === 'unit') bad.features.specs[1].unit = 'degC'; await rejects(() => parseManifest(bad)); } });
  await test('composition models cannot claim geometry-sensitive feature certainty', async () => { const bad = clone(f.manifest); bad.domain.geometry = ['dft_relaxed']; await rejects(() => parseManifest(bad)); bad.domain.geometry = ['not_used']; bad.features.specs[0] = { id: 'volume', kind: 'cell_volume', unit: 'angstrom^3' }; await rejects(() => parseManifest(bad)); });
  await test('optional composition constraints preserve absent domain semantics and require a closed bounded explicit profile', () => {
    const legacy = parseManifest(f.manifest); assert(!Object.hasOwn(legacy.domain, 'compositionConstraints') && canonical(legacy) === canonical(f.manifest));
    const constrained = clone(f.manifest); constrained.domain.elements = ['O', 'Al', 'Si', 'Ti'];
    constrained.domain.compositionConstraints = { requiredElements: ['O'], minimumElements: 2, maximumElements: 3 };
    const parsed = parseManifest(constrained); assert(Object.isFrozen(parsed.domain.compositionConstraints) && parsed.domain.compositionConstraints!.requiredElements[0] === 'O' && parsed.domain.compositionConstraints!.maximumElements === 3);
    constrained.domain.compositionConstraints = { requiredElements: [], minimumElements: 1, maximumElements: 4 };
    assert(parseManifest(constrained).domain.compositionConstraints!.requiredElements.length === 0);
  });
  await test('invalid composition constraint fields subsets duplicates and cardinalities cannot silently widen the domain', async () => {
    for (const constraints of [null, {}, { requiredElements: ['O'], minimumElements: 2 },
      { requiredElements: ['O', 'O'], minimumElements: 2, maximumElements: 3 },
      { requiredElements: ['Na'], minimumElements: 2, maximumElements: 3 },
      { requiredElements: ['O', 'Al', 'Si'], minimumElements: 2, maximumElements: 3 },
      { requiredElements: ['O'], minimumElements: 0, maximumElements: 3 },
      { requiredElements: ['O'], minimumElements: 1.5, maximumElements: 3 },
      { requiredElements: ['O'], minimumElements: 3, maximumElements: 2 },
      { requiredElements: ['O'], minimumElements: 2, maximumElements: 5 },
      { requiredElements: ['O'], minimumElements: '2', maximumElements: 3 },
      { requiredElements: ['O'], minimumElements: 2, maximumElements: false },
      { requiredElements: ['O'], minimumElements: 2, maximumElements: 3, allowMissing: true }]) {
      const bad = clone(f.manifest); bad.domain.elements = ['O', 'Al', 'Si', 'Ti'];
      (bad.domain as unknown as Record<string, unknown>).compositionConstraints = constraints;
      await rejects(() => parseManifest(bad));
    }
  });
  await test('changed composition constraints change exact content and cannot reuse existing approval or receipt pins', async () => {
    const bound = await fixture(hash, m => { m.domain.compositionConstraints = { requiredElements: ['Cs'], minimumElements: 2, maximumElements: 2 }; });
    await bound.admit();
    const changed = clone(bound.manifest); changed.domain.compositionConstraints!.minimumElements = 1;
    assert(await hash(canonical(modelContent(changed))) !== bound.receipt.modelContentSHA256);
    await rejects(() => bound.authority.admit(JSON.stringify(changed), bound.coefficientText, bound.receiptText), 'MODEL_NOT_ADMITTED');
  });
  await test('unsupported geometry status and unresolved fixed context reject', async () => { const bad = clone(f.manifest); (bad.domain.geometry as string[])[0] = 'relaxed'; await rejects(() => parseManifest(bad)); bad.domain.geometry = ['not_used']; bad.domain.context.form = 'unknown'; await rejects(() => parseManifest(bad)); });
  await test('model output unit and finite physical bounds reject incompatible values', async () => { const bad = clone(f.manifest); bad.outputs[0].unit = 'g/cm3'; await rejects(() => parseManifest(bad)); bad.outputs[0].unit = 'kg/m3'; bad.outputs[0].bounds.min = -1; await rejects(() => parseManifest(bad)); });
  await test('partition identity reuse rejects', async () => { const bad = clone(f.manifest); bad.training.split.partitions.evaluation.sha256 = bad.training.split.partitions.training.sha256; await rejects(() => parseManifest(bad)); });
  await test('SLME requires declared thickness spectrum orientation and temperature context', async () => { const bad = clone(f.manifest); bad.outputs[0].metric = 'predicted_slme'; bad.outputs[0].unit = '1'; bad.outputs[0].bounds = { min: 0, max: 1 }; await rejects(() => parseManifest(bad)); });
  await test('duplicate escaped JSON keys unsafe prototype and nonfinite data reject', async () => { await rejects(() => decode('{"id":1,"\\u0069d":2}', 1000)); await rejects(() => decode('{"constructor":1}', 1000)); const bad = clone(f.manifest); bad.features.means[0] = NaN; await rejects(() => parseManifest(bad)); });
  await test('raw UTF8 and character limits are checked before model parse', async () => { await rejects(() => decode(' '.repeat(modelLimits.manifestBytes + 1), modelLimits.manifestBytes), 'RESOURCE_LIMIT'); await rejects(() => decode('"' + 'é'.repeat(70000) + '"', modelLimits.manifestBytes), 'RESOURCE_LIMIT'); });
  const staticF = await fixture(hash, (m, _r, c) => makeStaticFixture(m, c));
  await test('closed static computed target declarations omit temperature without claiming admission or zero kelvin', () => { for (const metric of staticMetrics) { const raw = clone(staticF.manifest); raw.purpose = 'candidate-prediction'; raw.training.datasets[0].targetKind = 'computed-method-specific'; raw.outputs[0].metric = metric; raw.outputs[0].unit = metricUnits[metric]; raw.outputs[0].target = 'Unadmitted static computed declaration used only for parser software checks.'; if (metric === 'energy_above_hull') raw.domain.context = { ...raw.domain.context, energyCorrectionId: 'correction:none-declared', energyCorrectionVersion: '1', competingPhaseSetId: 'phase-set:synthetic-declared', competingPhaseSetVersion: '1', competingPhaseSetSHA256: 'c'.repeat(64), competingPhaseCoverageSHA256: 'd'.repeat(64) }; const parsed = parseManifest(raw); assert(parsed.domain.context.thermodynamicTreatment === STATIC_TREATMENT && parsed.domain.conditionBounds.temperatureK === undefined); } });
  await test('static treatment prohibits temperature bounds and features including an invented zero kelvin', async () => { for (const min of [0, 300]) { const raw = clone(staticF.manifest); raw.domain.conditionBounds.temperatureK = { min, max: min }; await rejects(() => parseManifest(raw)); } const raw = clone(staticF.manifest); raw.features.specs[0] = { id: 'feature:forbidden-temperature', kind: 'condition', field: 'temperatureK', unit: 'K' }; await rejects(() => parseManifest(raw)); });
  await test('static treatment rejects transport SLME detector and mixed unsupported output groups', async () => { for (const metric of ['seebeck', 'predicted_slme', 'eqe', 'band_gap_direct_allowed', 'young_modulus'] as const) { const raw = clone(staticF.manifest); raw.outputs[0].metric = metric; raw.outputs[0].unit = metricUnits[metric]; raw.outputs[0].bounds = { min: 0.001, max: 0.9 }; await rejects(() => parseManifest(raw), 'UNSUPPORTED_MODEL'); } const raw = clone(staticF.manifest); raw.outputs.push({ ...raw.outputs[0], id: 'output:mixed-device', metric: 'eqe', unit: '1', bounds: { min: 0, max: 1 } }); await rejects(() => parseManifest(raw), 'UNSUPPORTED_MODEL'); });
  await test('static production target declarations reject experimental synthetic and mixed dataset kinds', async () => { for (const kind of ['experimental-source-qualified', 'synthetic-fixture'] as const) { const raw = clone(staticF.manifest); raw.purpose = 'candidate-prediction'; raw.training.datasets[0].targetKind = kind; await rejects(() => parseManifest(raw)); } const raw = clone(staticF.manifest); raw.purpose = 'candidate-prediction'; raw.training.datasets[0].targetKind = 'computed-method-specific'; raw.training.datasets.push({ ...raw.training.datasets[0], id: 'data:experimental-mixed', targetKind: 'experimental-source-qualified' }); await rejects(() => parseManifest(raw)); });
  await test('unknown static aliases do not exempt ordinary outputs from explicit temperature', async () => { for (const value of ['static', '0K', 'static-electronic-calculation']) { const raw = clone(staticF.manifest); raw.domain.context.thermodynamicTreatment = value; await rejects(() => parseManifest(raw), 'UNSUPPORTED_MODEL'); } const raw = clone(staticF.manifest); delete raw.domain.context.thermodynamicTreatment; await rejects(() => parseManifest(raw)); });
}
