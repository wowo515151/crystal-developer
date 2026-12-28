export const fixtureSelection = Object.freeze({
  spin: 'down', bandIndex: 1, kIndex: 2, siteId: 'second', orbital: 'px'
});

export function createSelectionFixtureSlice() {
  const slice = {
    schema: 'mp-projected-band-slice@1', materialId: 'mp-fixture', taskId: 'demo',
    structureSHA256: '6'.repeat(64), methodSHA256: '7'.repeat(64), sourceSHA256: '8'.repeat(64),
    rightsSHA256: '9'.repeat(64), sampling: 'line', spin: 'collinear', energyUnit: 'eV', energyZero: 'fixture-zero',
    coordinateConvention: 'fractional-reciprocal-includes-2pi', siteIds: ['first', 'second'], orbitals: ['s', 'px'],
    kpoints: [[0, 0, 0], [0.5, 0, 0], [0, 0, 0]],
    bands: { '1': [[1, 2, 1], [4, 5, 4]], '-1': [[6, 7, 6], [9, 10, 9]] },
    sourceIndices: { bands: [20, 21], kpoints: [70, 71, 95], sites: [2, 7], orbitals: [0, 3] },
    projections: {}
  };
  for (const spin of ['1', '-1'])
    slice.projections[spin] = slice.bands[spin].map(row => row.map(energy => [[0.1, 0.2], [0.3, energy / 20]]));
  return slice;
}

export function createSelectionFixtureReceipt(slice, exportSHA256) {
  return { expected: { materialId: slice.materialId, taskId: slice.taskId, structureSHA256: slice.structureSHA256,
    exportSHA256 }, selection: { ...fixtureSelection } };
}

const dot = (a,b) => a.reduce((sum,value,index) => sum + value*b[index],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);

export async function createEnergyOnlyVelocityFixture(sha256) {
  const direct=[[3,0,0],[1,2,0],[0.4,0.2,4]],gradient=[0.8,-0.3,0.2];
  const volume=dot(direct[0],cross(direct[1],direct[2]));
  const reciprocal=[cross(direct[1],direct[2]),cross(direct[2],direct[0]),cross(direct[0],direct[1])]
    .map(row=>row.map(value=>value*2*Math.PI/volume));
  const toCartesian=fractional=>[0,1,2].map(axis=>fractional.reduce((sum,value,row)=>sum+value*reciprocal[row][axis],0));
  const toFractional=cartesian=>direct.map(row=>dot(row,cartesian)/(2*Math.PI));
  const center=[0.12,-0.08,0.04],steps=[0.04,0.02,0.01],points=[toFractional(center)],samples=[];
  for(const step of steps) for(let axis=0;axis<3;axis++) for(const side of [-1,1]) {
    const position=center.map((value,index)=>value+(index===axis?side*step:0));
    points.push(toFractional(position));
    samples.push({axisId:'xyz'[axis],side:side>0?'plus':'minus',step,kIndex:points.length-1});
  }
  points.push([...points[0]]);
  const energies=points.map(point=>0.25+dot(gradient,toCartesian(point)));
  const bandCount=6,selectedBand=4,channel=Array.from({length:bandCount},(_,band)=>
    band===selectedBand?energies:points.map(()=>-10+band*2));
  const cell={id:'mp-fixture',lattice:{vectors:direct}};
  const slice={schema:'mp-projected-band-slice@1',materialId:'mp-fixture',taskId:'demo',
    structureSHA256:await sha256(canonical(cell)),methodSHA256:'7'.repeat(64),sourceSHA256:'8'.repeat(64),rightsSHA256:'9'.repeat(64),
    sampling:'uniform',spin:'nonpolarized',coordinateConvention:'fractional-reciprocal-includes-2pi',energyUnit:'eV',
    energyZero:'fixture-zero',siteIds:['site'],orbitals:null,kpoints:points,bands:{'1':channel},projections:null,
    sourceIndices:{bands:[0,1,2,3,4,5],kpoints:points.map((_,index)=>70+index),sites:[9],orbitals:null}};
  const sourceText=JSON.stringify(slice),exportSHA256=await sha256(sourceText);
  const selection={spin:'nonpolarized',bandIndex:selectedBand,kIndex:0,siteId:null,orbital:null};
  const sourcePoint={spin:'nonpolarized',bandIndex:selectedBand,kIndex:70,sampling:'uniform',kFractional:points[0],
    energyEV:channel[selectedBand][0],energyZero:slice.energyZero};
  const expected={materialId:slice.materialId,taskId:slice.taskId,structureSHA256:slice.structureSHA256,exportSHA256,
    methodSHA256:slice.methodSHA256,sourceSHA256:slice.sourceSHA256,rightsSHA256:slice.rightsSHA256,sourcePoint};
  const repeatedReceipt={expected:{...expected,sourcePoint:{...sourcePoint,kIndex:89,kFractional:points[19],energyEV:channel[selectedBand][19]}},
    selection:{...selection,kIndex:19}};
  const hbar=6.582119569e-16,angstrom=1e-10;
  const claim={schema:'mp-energy-only-refined-band-velocity-claim@1',pathOnly:false,sourceBandCount:bandCount,
    reciprocalConvention:'includes-2pi',geometry:{directLatticeRowsAngstrom:direct,reciprocalBasisRowsAngstromInverse:reciprocal,
      frameId:'fixture-frame',reciprocalConvention:'includes-2pi'},
    stateDeclaration:{degeneracyState:'nondegenerate',stateContinuity:'isolated-away-from-crossings'},
    stencil:{levels:steps.map(step=>({step,stepUnit:'angstrom^-1',samples:samples.filter(row=>row.step===step)
      .map(({axisId,side,kIndex})=>({axisId,side,kIndex}))}))},
    derivative:{basisId:'fixture-frame:cartesian-angstrom^-1',components:gradient,hbarEVSeconds:hbar,
      hbarSource:'CODATA-2022-eV-s',sourceId:'synthetic-independent-fixture',sourceSHA256:'a'.repeat(64),unit:'eV*angstrom'},
    velocity:{components:gradient.map(value=>value*angstrom/hbar),reciprocalConvention:'includes-2pi',unit:'m/s'}};
  return {sourceText,receipt:{expected,selection},repeatedReceipt,claim};
}
