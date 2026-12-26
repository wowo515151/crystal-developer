import assert from 'node:assert/strict';
import { test } from 'node:test';
import silicon from '../packages/data/src/documentary-evidence/nist-jv1002-transport-observation-v1.json' with { type:'json' };
import { compareTransportGridDeclarations } from '../packages/data/src/transport-comparison-metadata.ts';

function makePoints(shape, shift = 0) {
  const [xCount,yCount,zCount] = shape;
  const points = [];
  for (let x = 0; x < xCount; x++) for (let y = 0; y < yCount; y++) for (let z = 0; z < zCount; z++) {
    const fractional = [x/xCount + shift/xCount, y/yCount + shift/yCount, z/zCount + shift/zCount]
      .map(value => value >= 0.5 ? value - 1 : value);
    points.push({fractionalReciprocal:fractional,weight:1/(xCount*yCount*zCount)});
  }
  return points;
}

function declaration(structureId, shape, changes = {}) {
  return {
    structureId, referenceId:`reference:${structureId}`, siteMappingId:`sites:${structureId}`,
    calculationMethodId:'boltzwann:postw90:constant-tau', spinCount:2,
    carrierType:'n-type', carrierCondition:{kind:'carrier-density',value:1e20,unit:'cm^-3'},
    tensorFrame:'crystal-cartesian', volume:{value:160,unit:'angstrom^3'}, temperatureK:600,
    timeConvention:'constant-relaxation-time',
    units:{seebeck:'V/K',conductivity:{basis:'conductivity-over-tau',unit:'S/(m*s)',relaxationTime:'factored-out'}},
    grid:{kind:'periodic-3d-mesh',shape,points:makePoints(shape,1/2)},
    ...changes
  };
}

test('checks successive meshes for multiple caller-bound structures', () => {
  const report = compareTransportGridDeclarations([
    declaration('silicon',[2,2,2]), declaration('oxide',[2,2,2]),
    declaration('silicon',[4,2,2],{grid:{kind:'periodic-3d-mesh',shape:[4,2,2],points:makePoints([4,2,2],1/4)}}),
    declaration('oxide',[2,4,2],{grid:{kind:'periodic-3d-mesh',shape:[2,4,2],points:makePoints([2,4,2],1/4)}})
  ]);
  assert.equal(report.status,'metadata-comparable');
  assert.deepEqual(report.comparisons.map(pair => [pair.structureId,pair.status]),
    [['silicon','metadata-comparable'],['oxide','metadata-comparable']]);
  assert.equal(report.comparisons.every(pair => pair.convergenceEvaluated === false),true);
  assert.deepEqual(report.comparisons[0].propertiesReservedForSeparateReview,
    ['Seebeck','conductivity-over-relaxation-time']);

  const sourceConductivity = declaration('silicon',[2,2,2],{
    units:{seebeck:'V/K',conductivity:{basis:'source-conductivity',unit:'S/m',relaxationTime:'included'}}
  });
  const sourcePair = compareTransportGridDeclarations([sourceConductivity,
    {...sourceConductivity,grid:{kind:'periodic-3d-mesh',shape:[4,2,2],points:makePoints([4,2,2],1/4)}}]);
  assert.equal(sourcePair.status,'metadata-comparable');
});

test('rejects path, degenerate, duplicate, mislabeled diagonal, and non-normalized meshes', () => {
  const base = declaration('silicon',[2,2,2]);
  assert.throws(() => compareTransportGridDeclarations([{...base,grid:{...base.grid,kind:'path'}}]),
    /Only periodic three-dimensional/u);
  assert.throws(() => compareTransportGridDeclarations([{...base,
    grid:{kind:'periodic-3d-mesh',shape:[1,2,2],points:makePoints([2,2,2])}}]),/Degenerate/u);
  const duplicate = makePoints([2,2,2]);
  duplicate[7] = structuredClone(duplicate[0]);
  assert.throws(() => compareTransportGridDeclarations([{...base,
    grid:{kind:'periodic-3d-mesh',shape:[2,2,2],points:duplicate}}]),/Duplicate/u);
  const diagonal = Array.from({length:8},(_,index)=>({
    fractionalReciprocal:[index/8,index/8,index/8].map(value=>value>=0.5?value-1:value),weight:1/8
  }));
  assert.throws(() => compareTransportGridDeclarations([{...base,
    grid:{kind:'periodic-3d-mesh',shape:[2,2,2],points:diagonal}}]),/Cartesian product/u);
  const unnormalized = makePoints([2,2,2]);
  unnormalized[0].weight *= 2;
  assert.throws(() => compareTransportGridDeclarations([{...base,
    grid:{kind:'periodic-3d-mesh',shape:[2,2,2],points:unnormalized}}]),/normalized/u);
});

test('marks inconsistent calculation and conditions incomparable without unit conversion', () => {
  const first = declaration('silicon',[2,2,2]);
  const second = declaration('silicon',[4,2,2],{grid:{kind:'periodic-3d-mesh',shape:[4,2,2],points:makePoints([4,2,2])},
    calculationMethodId:'boltztraP2:constant-tau',
    units:{seebeck:'µV/K',conductivity:{basis:'source-conductivity',unit:'S/m',relaxationTime:'included'}}});
  const report = compareTransportGridDeclarations([first,second]);
  assert.equal(report.status,'incomparable');
  assert(report.comparisons[0].reasons.includes('calculationMethodId differs.'));
  assert(report.comparisons[0].reasons.includes('Transport units or conductivity basis differs.'));
  assert.equal(report.comparisons[0].convergenceEvaluated,false);
  const changedBinding = declaration('silicon',[4,2,2],{
    referenceId:'other-reference',siteMappingId:'other-sites',spinCount:1,carrierType:'p-type',
    carrierCondition:{kind:'carrier-density',value:2e20,unit:'cm^-3'},tensorFrame:'laboratory-cartesian',
    volume:{value:161,unit:'angstrom^3'},temperatureK:500,
    grid:{kind:'periodic-3d-mesh',shape:[4,2,2],points:makePoints([4,2,2])}
  });
  const changedReport = compareTransportGridDeclarations([declaration('silicon',[2,2,2]),changedBinding]);
  assert.equal(changedReport.status,'incomparable');
  for (const reason of ['referenceId differs.','siteMappingId differs.','spinCount differs.','carrierType differs.',
    'Carrier condition differs.','tensorFrame differs.','Tensor volume or unit differs.','temperatureK differs.'])
    assert(changedReport.comparisons[0].reasons.includes(reason));
  assert.throws(() => compareTransportGridDeclarations([declaration('silicon',[2,2,2],{carrierType:'unknown'})]),
    /Unknown carrier type/u);
});

test('blocks singleton structures in mixed batches and reports retained silicon gaps', () => {
  const report = compareTransportGridDeclarations([
    declaration('silicon',[2,2,2]),
    declaration('oxide',[2,2,2]), declaration('oxide',[4,2,2],
      {grid:{kind:'periodic-3d-mesh',shape:[4,2,2],points:makePoints([4,2,2])}})
  ]);
  assert.equal(report.status,'insufficient-grid-declarations');
  assert.deepEqual(report.missingInputs,['silicon: a second successively denser grid declaration is required.']);

  assert.equal(silicon.sourceIdentity.record,'JVASP-1002');
  assert.equal(silicon.conditions.carrierType,'n-type');
  assert.equal(silicon.conditions.temperatureK,600);
  assert.equal(silicon.conditions.dopingCmMinus3,'1e20');
  assert.equal(silicon.methodContext.tauForSeebeckRow,'unverified');
  assert.equal(silicon.quantity.unit,'µV/K');
  assert.equal(silicon.methodContext.text.includes('BoltzTrap'),true);
  assert.equal(Object.hasOwn(silicon,'grid'),false);
  const noMeshes = compareTransportGridDeclarations([]);
  assert.equal(noMeshes.status,'insufficient-grid-declarations');
  assert(noMeshes.missingInputs.some(input=>input.includes('fractional reciprocal points')));
  assert(noMeshes.missingInputs.some(input=>input.includes('reference ID and site mapping ID')));
  assert(noMeshes.missingInputs.some(input=>input.includes('tensor frame, volume')));
  assert(noMeshes.missingInputs.some(input=>input.includes('constant-relaxation-time')));
  console.log(`RETAINED_SILICON_TRANSPORT_GAPS ${JSON.stringify({record:silicon.sourceIdentity.record,
    carrier:silicon.conditions.carrierType,temperatureK:silicon.conditions.temperatureK,
    doping:silicon.conditions.dopingCmMinus3,tauForSeebeck:silicon.methodContext.tauForSeebeckRow,
    sourceUnit:silicon.quantity.unit,sourceColumns:silicon.quantity.sourceColumns,
    missing:['mesh shape and quadrature points/weights','transport calculation functional/version and spin count',
      'source-row site mapping and crystal tensor frame','source-row application of constant relaxation time',
      'a matching second denser transport mesh'],contractRequirements:noMeshes.missingInputs})}`);
});
