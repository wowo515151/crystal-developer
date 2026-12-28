import { createHash } from 'node:crypto';

const sha = text => createHash('sha256').update(text).digest('hex');
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const scale = (x,v) => v.map(y => x*y);

export function energyOnlyBandVelocityPanelFixture() {
  const gradient=[0.8,-0.3,0.2], hbar=6.582119569e-16, angstrom=1e-10;
  const direct=[[3,0,0],[1,2,0],[0.4,0.2,4]];
  const volume=dot(direct[0],cross(direct[1],direct[2]));
  const reciprocal=[cross(direct[1],direct[2]),cross(direct[2],direct[0]),cross(direct[0],direct[1])]
    .map(row=>scale(2*Math.PI/volume,row));
  const cartesian=fractional=>[0,1,2].map(axis=>fractional.reduce((sum,coefficient,row)=>sum+coefficient*reciprocal[row][axis],0));
  const fractional=cartesianPoint=>direct.map(row=>dot(row,cartesianPoint)/(2*Math.PI));
  const center=[0.12,-0.08,0.04], steps=[0.04,0.02,0.01], points=[fractional(center)], stencil=[];
  for(const step of steps) for(let axis=0;axis<3;axis++) for(const side of [-1,1]) {
    const point=center.map((value,index)=>value+(index===axis?side*step:0));
    points.push(fractional(point));
    stencil.push({axisId:'xyz'[axis],side:side>0?'plus':'minus',step,kIndex:points.length-1});
  }
  points.push([...points[0]]); // Same coordinates, distinct original occurrence for the stale-selection control.
  const energies=points.map(point=>0.25+dot(gradient,cartesian(point)));
  const selectedBand=4;
  const channel=Array.from({length:6},(_,band)=>band===selectedBand?energies:points.map(()=>-10+band*2));
  const materialId='mp-fixture',taskId='demo';
  const structureSHA256=sha(canonical({id:materialId,lattice:{vectors:direct}}));
  const data={schema:'mp-projected-band-slice@1',materialId,taskId,structureSHA256,
    methodSHA256:sha('fixture method'),sourceSHA256:sha('fixture energy slice'),rightsSHA256:sha('fixture rights'),
    sampling:'uniform',spin:'nonpolarized',coordinateConvention:'fractional-reciprocal-includes-2pi',
    energyUnit:'eV',energyZero:'fixture-zero',siteIds:['site'],orbitals:null,kpoints:points,
    bands:{'1':channel},projections:null,sourceIndices:{bands:[0,1,2,3,4,5],kpoints:points.map((_,i)=>70+i),sites:[9],orbitals:null}};
  const sourceText=JSON.stringify(data),selection={spin:'nonpolarized',bandIndex:selectedBand,kIndex:0,siteId:null,orbital:null};
  const expected={materialId,taskId,structureSHA256,exportSHA256:sha(sourceText),methodSHA256:data.methodSHA256,
    sourceSHA256:data.sourceSHA256,rightsSHA256:data.rightsSHA256,
    sourcePoint:{spin:'nonpolarized',bandIndex:selectedBand,kIndex:70,sampling:'uniform',kFractional:points[0],
      energyEV:channel[selectedBand][0],energyZero:data.energyZero}};
  const claim={schema:'mp-energy-only-refined-band-velocity-claim@1',pathOnly:false,sourceBandCount:channel.length,
    reciprocalConvention:'includes-2pi',geometry:{directLatticeRowsAngstrom:direct,
      reciprocalBasisRowsAngstromInverse:reciprocal,frameId:'fixture-frame',reciprocalConvention:'includes-2pi'},
    stateDeclaration:{degeneracyState:'nondegenerate',stateContinuity:'isolated-away-from-crossings'},
    stencil:{levels:steps.map(step=>({step,stepUnit:'angstrom^-1',samples:stencil.filter(row=>row.step===step)
      .map(({axisId,side,kIndex})=>({axisId,side,kIndex}))}))},
    derivative:{basisId:'fixture-frame:cartesian-angstrom^-1',components:gradient,hbarEVSeconds:hbar,
      hbarSource:'CODATA-2022-eV-s',sourceId:'independent-fixture',sourceSHA256:sha('fixture derivative'),unit:'eV*angstrom'},
    velocity:{components:gradient.map(value=>value*angstrom/hbar),reciprocalConvention:'includes-2pi',unit:'m/s'}};
  return {sourceText,receipt:{expected,selection},claim};
}
