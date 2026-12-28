import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dispatchEnergyOnlyBandVelocityAgent as dispatch, inspectEnergyOnlyBandVelocityEvidence as inspect }
  from '../packages/sdk/src/materials-project-energy-only-band-velocity.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const scale = (x,v) => v.map(y => x*y);
const gradient = [0.8,-0.3,0.2], HBAR=6.582119569e-16, ANGSTROM=1e-10;
const direct = [[3,0,0],[1,2,0],[0.4,0.2,4]];
const basisRows = rows => {
  const volume = dot(rows[0],cross(rows[1],rows[2]));
  return [cross(rows[1],rows[2]),cross(rows[2],rows[0]),cross(rows[0],rows[1])].map(row=>scale(2*Math.PI/volume,row));
};
const reciprocal = basisRows(direct);
const cart = (f,basis=reciprocal) => [0,1,2].map(axis => f.reduce((sum,c,i) => sum+c*basis[i][axis],0));
const frac = (k,rows=direct) => rows.map(row => dot(row,k)/(2*Math.PI));

function make({spin='nonpolarized',selectedBand=4,sourceK=70,duplicate=false,otherCrossing=false,sampling='uniform',periodicAlias=false,gammaEquivalentCenter=false,orderedStructure=false}={}) {
  const cellDirect=periodicAlias?[[50*Math.PI,0,0],[0,2,0],[0,0,4]]:direct;
  const basis=basisRows(cellDirect);
  const centerCartesian=gammaEquivalentCenter?basis[0]:[0.12,-0.08,0.04], centerFractional=frac(centerCartesian,cellDirect);
  const points=[centerFractional], steps=[0.04,0.02,0.01], stencil=[];
  for (const step of steps) for (let axis=0;axis<3;axis++) for (const side of [-1,1]) {
    const k=centerCartesian.map((value,i)=>value+(i===axis?side*step:0)); points.push(frac(k,cellDirect));
    stencil.push({axisId:'xyz'[axis],side:side>0?'plus':'minus',step,kIndex:points.length-1});
  }
  if (duplicate) points[18]=[...points[17]];
  const energy = points.map(point => 0.25+dot(gradient,cart(point,basis)));
  const energyAtCenter=energy[0];
  const channel=Array.from({length:6},(_,band)=>band===selectedBand?energy:points.map(()=>-10+band*2));
  if (otherCrossing) channel[selectedBand===5?4:5][7]=energy[7]+0.0000001;
  const cell={id:'mp-fixture',lattice:{vectors:cellDirect}};
  const structure=orderedStructure?{id:'mp-fixture:structure',kind:'structure',phaseId:'mp-fixture:phase',
    lattice:{vectors:cellDirect,unit:'angstrom',convention:'row_vectors'},sites:[
      {id:'mp-fixture:site-a',fractional:[0,0,0],species:[{element:'Si',occupancy:1}]},
      {id:'mp-fixture:site-b',fractional:[0.5,0.5,0.5],species:[{element:'O',occupancy:1}]}],
    periodic:[true,true,true],symmetry:{kind:'synthetic-fixture'},provenance:{origin:'synthetic_fixture',extraction:'direct_record',
      review:'unreviewed',phaseMatch:'unresolved',sources:[],methodId:'fixture:structure',methodVersion:'1',inputIds:[],
      limitations:['Synthetic ordered structure identity fixture.']}}:null;
  const structureSHA256=sha(canonical(structure??cell));
  const bands=spin==='nonpolarized' ? {'1':channel} : {'1':channel,'-1':channel.map((row,index)=>index===selectedBand?row.map(x=>x+0.5):row.map(x=>x-0.5))};
  const data={schema:'mp-projected-band-slice@1',materialId:'mp-fixture',taskId:'demo',structureSHA256,
    methodSHA256:sha('method'),sourceSHA256:sha('energy-slice'),rightsSHA256:sha('rights'),sampling,spin,
    coordinateConvention:'fractional-reciprocal-includes-2pi',energyUnit:'eV',energyZero:'fixture-zero',siteIds:['site'],
    orbitals:null,kpoints:points,bands,projections:null,
    sourceIndices:{bands:[0,1,2,3,4,5],kpoints:points.map((_,i)=>sourceK+i),sites:[9],orbitals:null}};
  const sourceText=JSON.stringify(data), selectedSpin=spin==='nonpolarized'?'nonpolarized':'up';
  return {schema:'mp-energy-only-refined-band-velocity@1',sourceText,
    expected:{materialId:data.materialId,taskId:data.taskId,structureSHA256,exportSHA256:sha(sourceText),
      methodSHA256:data.methodSHA256,sourceSHA256:data.sourceSHA256,rightsSHA256:data.rightsSHA256,
      sourcePoint:{spin:selectedSpin,bandIndex:selectedBand,kIndex:sourceK,sampling,kFractional:centerFractional,
        energyEV:selectedSpin==='down'?energyAtCenter+0.5:energyAtCenter,energyZero:'fixture-zero'}},
    selection:{spin:selectedSpin,bandIndex:selectedBand,kIndex:0,siteId:null,orbital:null},pathOnly:false,sourceBandCount:6,
    reciprocalConvention:'includes-2pi',geometry:{directLatticeRowsAngstrom:cellDirect,
      reciprocalBasisRowsAngstromInverse:basis,frameId:'fixture-frame',reciprocalConvention:'includes-2pi',
      ...(structure?{orderedStructure:structure}:{})},
    stateDeclaration:{degeneracyState:'nondegenerate',stateContinuity:'isolated-away-from-crossings'},
    stencil:{levels:steps.map(step=>({step,stepUnit:'angstrom^-1',samples:stencil.filter(x=>x.step===step)
      .map(({axisId,side,kIndex})=>({axisId,side,kIndex}))}))},
    derivative:{basisId:'fixture-frame:cartesian-angstrom^-1',components:gradient,hbarEVSeconds:HBAR,
      hbarSource:'CODATA-2022-eV-s',sourceId:'independent-fixture',sourceSHA256:sha('independent-derivative'),unit:'eV*angstrom'},
    velocity:{components:gradient.map(x=>x*ANGSTROM/HBAR),reciprocalConvention:'includes-2pi',unit:'m/s'}};
}

test('nonorthogonal reciprocal rows map 19 positions and retain the original band occurrence',async()=>{
  const request=make();
  const result=await inspect(request);
  assert.equal(result.selection.sourceBandIndex,4);
  assert.equal(result.selection.bandIndexOneBased,5);
  assert.equal(result.selection.exportSHA256,sha(request.sourceText));
  assert.match(result.selection.inspectionSHA256,/^[a-f0-9]{64}$/);
  assert.equal(result.selection.methodSHA256,sha('method'));
  assert.equal(result.selection.sourceSHA256,sha('energy-slice'));
  assert.equal(result.selection.rightsSHA256,sha('rights'));
  assert.equal(result.stencil.distinctPositions,19);
  assert.equal(result.stencil.originalKIndices[0],70);
  assert.equal(result.geometry.dualityVerified,true);
  assert.equal(result.geometry.orderedStructureBinding,'lattice-only-no-ordered-structure-authentication');
  assert.equal(result.geometry.structureAuthentication,false);
  assert.equal(result.physicalQualification,false);
  assert.equal(result.scientificQualification,false);
  assert.equal(result.solverExecuted,false);
  assert.equal(result.stateDeclaration.degeneracy,'caller-declared-nondegenerate-unverified');
  assert.equal(Object.isFrozen(result.stencil.crossing.sourceBandIndices),true);
  assert.equal((await inspect(make({selectedBand:0}))).stencil.crossing.lowerEdge,true);
  assert.equal((await inspect(make({selectedBand:5}))).stencil.crossing.upperEdge,true);
  await assert.rejects(inspect(make({periodicAlias:true})),error=>error.code==='DUPLICATE_POSITION');
  await assert.rejects(inspect(make({gammaEquivalentCenter:true})),error=>error.code==='RECIPROCAL_GAMMA_CENTER_REQUIRED');
});

test('binds ordered structure records separately from lattice-only identity and withholds stale sites, order and convention',async()=>{
  const original=make({orderedStructure:true});
  const inspected=await inspect(original);
  assert.equal(inspected.geometry.orderedStructureBinding,'caller-ordered-structure-record-hash-and-lattice-matched');
  assert.equal(inspected.geometry.structureAuthentication,false);
  const originalData=JSON.parse(original.sourceText),originalHash=original.expected.structureSHA256;
  for(const mutate of [
    structure=>{structure.sites[0].species[0].element='C';},
    structure=>{structure.sites.reverse();}
  ]) {
    const stale=structuredClone(original);
    mutate(stale.geometry.orderedStructure);
    assert.deepEqual(stale.geometry.orderedStructure.lattice.vectors,direct);
    assert.equal(stale.sourceText.includes('mp-fixture'),true);
    await assert.rejects(inspect(stale),error=>error.code==='STRUCTURE_PIN_MISMATCH');
  }
  for(const mutate of [
    structure=>{structure.sites[1].id=structure.sites[0].id;},
    structure=>{structure.sites[0].species[0].occupancy=0.5;},
    structure=>{structure.sites[0].species.push({element:'C',occupancy:0.5});},
    structure=>{structure.sites[0].species[0].element='Xx';},
    structure=>{structure.phaseId=structure.id;},
    structure=>{structure.periodic[2]=false;},
    structure=>{structure.provenance={sources:[]};}
  ]) {
    const stale=structuredClone(original);
    mutate(stale.geometry.orderedStructure);
    assert.deepEqual(stale.geometry.orderedStructure.lattice.vectors,direct);
    assert.equal(stale.sourceText.includes('mp-fixture'),true);
    await assert.rejects(inspect(stale),error=>error.code==='INVALID_ORDERED_STRUCTURE');
  }

  const changed=structuredClone(original);
  changed.geometry.orderedStructure.sites.reverse();
  const changedData=JSON.parse(changed.sourceText);
  changedData.structureSHA256=sha(canonical(changed.geometry.orderedStructure));
  changed.sourceText=JSON.stringify(changedData);
  changed.expected.structureSHA256=changedData.structureSHA256;
  changed.expected.exportSHA256=sha(changed.sourceText);
  const changedResult=await inspect(changed);
  assert.equal(changedData.materialId,originalData.materialId);
  assert.deepEqual(changed.geometry.orderedStructure.lattice.vectors,original.geometry.orderedStructure.lattice.vectors);
  assert.notEqual(changedData.structureSHA256,originalHash);
  assert.equal(changedResult.geometry.orderedStructureBinding,'caller-ordered-structure-record-hash-and-lattice-matched');
  assert.equal(changedResult.geometry.structureAuthentication,false);

  const latticeMismatch=structuredClone(original);
  latticeMismatch.geometry.orderedStructure.lattice.vectors=structuredClone(latticeMismatch.geometry.orderedStructure.lattice.vectors);
  latticeMismatch.geometry.orderedStructure.lattice.vectors[0][0]+=0.125;
  await assert.rejects(inspect(latticeMismatch),error=>error.code==='STRUCTURE_LATTICE_MISMATCH');
  const conventionMismatch=structuredClone(original);
  conventionMismatch.geometry.reciprocalConvention='excludes-2pi';
  await assert.rejects(inspect(conventionMismatch),error=>error.code==='INVALID_GEOMETRY');

  const slab=structuredClone(original);
  slab.geometry.orderedStructure.periodic[2]=false;
  const slabData=JSON.parse(slab.sourceText);
  slabData.structureSHA256=sha(canonical(slab.geometry.orderedStructure));
  slab.sourceText=JSON.stringify(slabData);
  slab.expected.structureSHA256=slabData.structureSHA256;
  slab.expected.exportSHA256=sha(slab.sourceText);
  await assert.rejects(inspect(slab),error=>error.code==='INVALID_ORDERED_STRUCTURE');
});

test('collinear spin is bound and stale spin, crossing, duplicate positions and path-only packets are refused',async()=>{
  const valid=make({spin:'collinear'});
  valid.selection.spin='down';
  valid.expected.sourcePoint.spin='down';
  valid.expected.sourcePoint.energyEV+=0.5;
  const down=await inspect(valid);
  assert.equal(down.refinedVelocity.status,'consistent-unverified');
  for (const edit of [
    x=>x.selection.spin='up',
    x=>x.pathOnly=true,
    x=>x.expected.sourcePoint.bandIndex=5,
    x=>x.expected.sourcePoint.kIndex=71,
    x=>x.expected.exportSHA256='0'.repeat(64),
    x=>x.selection.kIndex=1,
    x=>x.sourceBandCount=5,
    x=>x.stencil.levels[2].samples[0].kIndex=x.stencil.levels[2].samples[1].kIndex
  ]) {
    const changed=structuredClone(valid); edit(changed);
    await assert.rejects(inspect(changed));
  }
  await assert.rejects(inspect(make({duplicate:true})));
  await assert.rejects(inspect(make({otherCrossing:true})),error=>error.code==='AMBIGUOUS_CROSSING');
  await assert.rejects(inspect(make({sampling:'line'})),error=>error.code==='PATH_ONLY_SOURCE');
  const saved=make();
  const original=await inspect(saved);
  saved.expected.inspectionSHA256=original.selection.inspectionSHA256;
  const edited=JSON.parse(saved.sourceText); edited.bands['1'][0][1]+=0.125;
  saved.sourceText=JSON.stringify(edited); saved.expected.exportSHA256=sha(saved.sourceText);
  await assert.rejects(inspect(saved),error=>error.code==='STALE_SELECTION');
});

test('JSON agent and headless command agree on success, stale selection and bounded errors',async t=>{
  const request=make(),method='catalogue.materials-project-energy-only-band-velocity';
  const command=fileURLToPath(new URL('../apps/headless/commands/materials-project-energy-only-band-velocity.mjs',import.meta.url));
  const wire={requestId:'fixture-request',protocolVersion:1,method,arguments:[request]};
  const agent=JSON.parse(await dispatch(JSON.stringify(wire)));
  assert.equal(agent.ok,true);
  assert.deepEqual(agent.value,await inspect(request));
  const cliAgent=spawnSync(process.execPath,[command,'agent'],{input:JSON.stringify(wire),encoding:'utf8'});
  assert.equal(cliAgent.status,0,cliAgent.stderr);
  assert.deepEqual(JSON.parse(cliAgent.stdout),agent);

  const root=mkdtempSync(join(tmpdir(),'energy-only-band-velocity-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const requestFile=join(root,'request.json');
  const {sourceText,...receipt}=request;
  writeFileSync(requestFile,JSON.stringify(receipt),{flag:'wx'});
  const cliInspect=spawnSync(process.execPath,[command,'inspect',requestFile],{input:sourceText,encoding:'utf8'});
  assert.equal(cliInspect.status,0,cliInspect.stderr);
  assert.deepEqual(JSON.parse(cliInspect.stdout),agent.value);

  const stale=structuredClone(wire); stale.arguments[0].expected.exportSHA256='0'.repeat(64);
  const staleAgent=JSON.parse(await dispatch(JSON.stringify(stale)));
  assert.equal(staleAgent.ok,false); assert.equal(staleAgent.error.code,'STALE_SELECTION');
  const staleCLI=spawnSync(process.execPath,[command,'agent'],{input:JSON.stringify(stale),encoding:'utf8'});
  assert.equal(staleCLI.status,1); assert.equal(JSON.parse(staleCLI.stdout).error.code,'STALE_SELECTION');
  const malformed=JSON.parse(await dispatch('{"bad":true}'));
  assert.equal(malformed.ok,false); assert.equal(malformed.error.code,'VALIDATION_FAILED');
  const abort=new AbortController(); abort.abort();
  const cancelled=JSON.parse(await dispatch(JSON.stringify(wire),abort.signal));
  assert.equal(cancelled.ok,false); assert.equal(cancelled.error.code,'CANCELLED');
});
