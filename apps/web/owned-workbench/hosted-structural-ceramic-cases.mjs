// Authored synthetic values for contract tests. No material measurements are asserted.
export function ceramicCase(name = 'pass') {
  const subject = { kind: 'specimen', id: 'fixture:ceramic' };
  const context = { temperature: { value: 300, unit: 'K' }, pressure: { value: 0.1, unit: 'MPa' },
    form: 'synthetic-dense-pellet', direction: 'z', tensorConvention: 'Cartesian specimen axes' };
  const source = { id: 'fixture:ceramic-source', url: 'https://example.invalid/ceramic-fixture',
    originalRecord: 'Authored synthetic test values', snapshotVersion: '1', snapshotHash: '0'.repeat(64),
    license: 'CC0-1.0', retrievedAt: '2026-12-22T00:00:00Z' };
  const provenance = { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'reviewed_source',
    phaseMatch: 'exact', sources: [source], methodId: source.id, methodVersion: '1', inputIds: [],
    limitations: ['Synthetic contract fixture; no material measurements.'] };
  const metric = (propertyId, unit, value, directional, spread) => {
    const { direction, tensorConvention, ...common } = context;
    const conditions = { ...(directional ? context : common), measurementMethod: 'synthetic:' + propertyId };
    return { conditions, evidence: { id: 'fixture:' + propertyId, subject: { ...subject }, propertyId, unit,
      conditions: structuredClone(conditions), method: { id: source.id, version: '1' },
      value: { kind: 'scalar', value: { status: 'known', value } }, provenance: structuredClone(provenance),
      uncertainty: { kind: 'reported', minus: spread, plus: spread, unit, description: 'Synthetic interval',
        sourceIds: [source.id] }, applicability: { requiredConditions: [], limitations: ['Synthetic only'] } } };
  };
  const request = { schemaVersion: 1, subject, context,
    strength: metric('flexural_strength', 'MPa', 300, true, 10),
    porosity: metric('total_porosity', '1', 0.02, false, 0.001),
    modulus: metric('elastic_modulus', 'GPa', 200, true, 5),
    density: metric('density', 'kg/m3', 4000, false, 50),
    limits: { minFlexuralStrength: { value: 250, unit: 'MPa' }, maxTotalPorosity: { value: 0.03, unit: '1' },
      minSpecificStiffness: 4e7 }, uncertaintyPolicy: 'require-bounds' };
  if (name === 'fail') request.limits.minFlexuralStrength.value = 350;
  else if (name === 'crossing') request.limits.minFlexuralStrength.value = 300;
  else if (name === 'missing') request.strength.evidence = null;
  else if (name === 'wrong-property') request.strength.evidence = structuredClone(request.modulus.evidence);
  else if (name === 'wrong-form') request.density.evidence.conditions.form = 'powder';
  else if (name === 'wrong-subject') request.density.evidence.subject.id = 'fixture:other';
  else if (name === 'unreviewed') request.porosity.evidence.provenance.review = 'unreviewed';
  else if (name === 'unknown-bounds') request.modulus.evidence.uncertainty = { kind: 'unknown', reasons: ['Not supplied'] };
  else if (name !== 'pass') throw Error('Unknown fixture');
  return request;
}
