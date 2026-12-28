import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const command=fileURLToPath(new URL('../apps/headless/commands/materials-project-band-custody.mjs',import.meta.url));
const sha=x=>createHash('sha256').update(x).digest('hex');
function run(paths){return spawnSync(process.execPath,[command,...paths],{encoding:'utf8',timeout:5000,env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''},windowsHide:true});}
function writeFixture(root,recordEdits={}) {
  const sourceRecordText=recordEdits.sourceRecordText??'synthetic source record\n';
  const methodRecordText=recordEdits.methodRecordText??'synthetic method record\n';
  const rightsRecordText=recordEdits.rightsRecordText??'synthetic rights record\n';
  const data={schema:'mp-projected-band-slice@1',materialId:'mp-149',taskId:'mp-987654321',
    structureSHA256:sha(recordEdits.structure ?? 'synthetic structure'),methodSHA256:sha(methodRecordText),sourceSHA256:sha(sourceRecordText),rightsSHA256:sha(rightsRecordText),
    sampling:'line',spin:'nonpolarized',coordinateConvention:'fractional-reciprocal-includes-2pi',energyUnit:'eV',energyZero:'synthetic-zero',
    siteIds:['a','b'],orbitals:['s','px'],kpoints:[[0,0,0]],bands:{1:[[1]]},
    projections:{1:[[[[0.2,0.8],[0.1,0.9]]]]},projectorDefinition:'synthetic basis',
    sourceIndices:{bands:[2],kpoints:[4],sites:[7,9],orbitals:[0,3]}};
  const sourceText=JSON.stringify(data);
  const receipt={expected:{materialId:data.materialId,taskId:data.taskId,structureSHA256:data.structureSHA256,
    exportSHA256:sha(sourceText),sourceSHA256:sha(sourceRecordText),methodSHA256:sha(methodRecordText),rightsSHA256:sha(rightsRecordText),
    sourcePoint:{spin:'nonpolarized',sampling:'line',bandIndex:2,kIndex:4,kFractional:[0,0,0],energyEV:1,energyZero:'synthetic-zero'},
    sourceChecks:[{siteId:'a',orbital:'s',siteIndex:0,orbitalIndex:0,sourceSiteIndex:7,sourceOrbitalIndex:0,energyEV:1,rawValue:0.2},
      {siteId:'b',orbital:'s',siteIndex:1,orbitalIndex:0,sourceSiteIndex:9,sourceOrbitalIndex:0,energyEV:1,rawValue:0.8}],projectorDefinition:data.projectorDefinition},
    selection:{spin:'nonpolarized',bandIndex:0,kIndex:0,siteId:'a',orbital:'s'}};
  const texts=[JSON.stringify(receipt),sourceText,sourceRecordText,methodRecordText,rightsRecordText];
  const paths=texts.map((text,index)=>{const path=join(root,`input-${index}.txt`);writeFileSync(path,text,{flag:'wx'});return path;});
  return {paths,texts};
}
function makeEnergyOnly(paths) {
  const receipt=JSON.parse(requireText(paths[0]));
  const source=JSON.parse(requireText(paths[1]));
  source.projections=null;source.orbitals=null;delete source.projectorDefinition;delete source.sourceIndices;
  delete receipt.expected.sourceChecks;delete receipt.expected.projectorDefinition;delete receipt.expected.sourcePoint;
  receipt.selection.siteId=null;receipt.selection.orbital=null;
  const sourceText=JSON.stringify(source);receipt.expected.exportSHA256=sha(sourceText);
  writeFileSync(paths[0],JSON.stringify(receipt));writeFileSync(paths[1],sourceText);
}
function requireText(path){return readFileSync(path,'utf8');}
test('independent original row catches a mutually repinned slice and selection',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-row-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {paths}=writeFixture(root);
  const receipt=JSON.parse(requireText(paths[0])),slice=JSON.parse(requireText(paths[1]));
  const original={schema:'mp-calculation-row@1',release:'synthetic release',collection:'private synthetic collection',
    materialId:'mp-149',taskId:'mp-987654321',structureSHA256:sha('synthetic structure'),
    methodSHA256:sha('synthetic method record\n'),coordinateConvention:'fractional-reciprocal-includes-2pi',
    energyUnit:'eV',point:{spin:'nonpolarized',bandIndex:2,kIndex:4,sampling:'line',kFractional:[0,0,0],
      energyEV:1,energyZero:'synthetic-zero'},projection:{
      siteIds:['c','d','e','f','g','h','i','a','j','b'],orbitals:['s','py','pz','px'],
      projectorDefinition:'synthetic basis',weights:Array.from({length:4},()=>Array(10).fill(0))}};
  original.projection.weights[0][7]=0.2;
  original.projection.weights[0][9]=0.8;
  original.projection.weights[3][7]=0.1;
  original.projection.weights[3][9]=0.9;
  function save() {
    const row=JSON.stringify(original);
    writeFileSync(paths[2],row);
    slice.sourceSHA256=receipt.expected.sourceSHA256=sha(row);
    const encoded=JSON.stringify(slice);
    receipt.expected.exportSHA256=sha(encoded);
    writeFileSync(paths[0],JSON.stringify(receipt));writeFileSync(paths[1],encoded);
  }
  save();
  const compare=()=>run(['--source-row',...paths]);
  const matched=compare();
  assert.equal(matched.status,0,matched.stderr);
  const result=JSON.parse(matched.stdout);
  assert.deepEqual(result.sourceRow,{point:'matched',projection:'matched',compared:2,mappedWeights:4});
  assert.equal(result.receipt.sourceVerified,false);
  assert.doesNotMatch(matched.stdout,/private synthetic collection|weights|rawValue|synthetic basis/);
  // The two independent witnesses stay in s. Repinning px must not bypass the table.
  slice.projections[1][0][0][1][1]=0.81;
  save();
  assert.equal(run(paths).status,0);
  assert.equal(compare().status,1);
  slice.projections[1][0][0][1][1]=0.9;
  save();
  slice.sourceIndices.orbitals.reverse();
  slice.orbitals.reverse();
  slice.projections[1][0][0].reverse();
  for(const check of receipt.expected.sourceChecks) check.orbitalIndex=1;
  save();
  assert.equal(JSON.parse(compare().stdout).sourceRow.mappedWeights,4);
  slice.sourceIndices.orbitals.reverse();
  slice.orbitals.reverse();
  slice.projections[1][0][0].reverse();
  for(const check of receipt.expected.sourceChecks) check.orbitalIndex=0;
  save();
  const routePath=join(root,'property.json');
  const route={schema:'mp-band-task-route@1',release:original.release,collection:original.collection,
    sampling:'line',bandProperty:{material_id:original.materialId,task_id:original.taskId}};
  const trace=(record=route,pin=sha(JSON.stringify(record)))=>{
    writeFileSync(routePath,JSON.stringify(record));
    return run(['--task-route',pin,routePath,...paths]);
  };
  function propertyPage(page,pin=sha(JSON.stringify(page))) {
    writeFileSync(routePath,JSON.stringify(page));
    return run(['--electronic-property',pin,routePath,...paths]);
  }
  const page={data:[route.bandProperty],meta:{total_doc:1,private:'hidden query marker'}};
  const direct=propertyPage(page);
  assert.equal(direct.status,0,direct.stderr);
  assert.deepEqual(JSON.parse(direct.stdout).taskRoute,{
    status:'matched-identifiers',sha256:sha(JSON.stringify(page))
  });
  assert.doesNotMatch(direct.stdout,/hidden query marker|private synthetic collection|weights|rawValue/);
  for(const [bad,pin,code] of [
    [page,'0'.repeat(64),'STALE_SELECTION'],
    [{data:[{...route.bandProperty,task_id:'mp-12'}]},undefined,'STALE_SELECTION'],
    [{data:[{...route.bandProperty,material_id:'mp-13'}]},undefined,'STALE_SELECTION'],
    [{data:[{material_id:original.materialId,dos:{task_id:original.taskId}}]}],
    [{data:[route.bandProperty,route.bandProperty]}],
    [{data:[]}],[{...page,meta:{total_doc:2}}],[route]
  ]) {
    const rejected=propertyPage(bad,pin);
    assert.equal(rejected.status,1);
    assert.equal(rejected.stdout,'');
    assert.equal(JSON.parse(rejected.stderr).error.code,code??'VALIDATION_FAILED');
  }
  assert.equal(trace(page).status,1);
  const linked=trace();
  assert.equal(linked.status,0,linked.stderr);
  const checked=JSON.parse(linked.stdout);
  assert.deepEqual(checked.taskRoute,{status:'matched',sha256:sha(JSON.stringify(route)),sampling:'line'});
  assert.equal(checked.receipt.sourceVerified,false);
  assert.doesNotMatch(linked.stdout,/private synthetic collection|weights|rawValue/);
  function rejectRoute(record,pin,code='STALE_SELECTION') {
    const rejected=trace(record,pin);
    assert.equal(rejected.status,1);
    assert.equal(rejected.stdout,'');
    assert.equal(JSON.parse(rejected.stderr).error.code,code);
  }
  rejectRoute(route,'0'.repeat(64));
  rejectRoute({...route,sampling:'uniform'});
  rejectRoute({...route,release:'another release'});
  rejectRoute({...route,collection:'another collection'});
  rejectRoute({...route,bandProperty:{...route.bandProperty,material_id:'mp-13'}});
  rejectRoute({...route,bandProperty:{dos:{task_id:original.taskId}}},undefined,'VALIDATION_FAILED');
  rejectRoute({...route,release:'x'.repeat(1048576)},undefined,'RESOURCE_LIMIT');
  original.taskId=slice.taskId=receipt.expected.taskId='mp-1234';
  save();
  assert.equal(compare().status,0);
  rejectRoute(route);
  original.taskId=slice.taskId=receipt.expected.taskId=route.bandProperty.task_id;
  save();
  const group={spin:'nonpolarized',kIndex:4,siteIndex:7,orbitalIndex:0,
    members:[{bandIndex:8,energyEV:1,rawValue:0.35},{bandIndex:2,energyEV:1,rawValue:0.2}]};
  const grouped={...route,sourceGroup:group};
  rejectRoute(grouped);
  receipt.expected.sourceGroup={...group,groupId:'private-doublet',multiplicity:2,
    members:group.members.toReversed().map(member=>({...member}))};
  save();
  const summary=record=>{
    const outcome=trace(record);
    assert.equal(outcome.status,0,outcome.stderr);
    assert.doesNotMatch(outcome.stdout,/private-doublet|rawSum|rawValue|0\.35/);
    return JSON.parse(outcome.stdout).taskRoute.group;
  };
  assert.deepEqual(summary(grouped),{status:'withheld',compared:2});
  slice.sourceIndices.bands.push(8);
  slice.bands[1].push([1]);
  slice.projections[1].push([[[0.35,0.65],[0.3,0.7]]]);
  save();
  assert.deepEqual(summary(route),{status:'missing-independent-record'});
  assert.deepEqual(summary(grouped),{status:'matched-declaration',compared:2});
  rejectRoute({...route,sourceGroup:{...group,kIndex:0}});
  rejectRoute({...route,sourceGroup:{...group,siteIndex:9}});
  rejectRoute({...route,sourceGroup:{...group,members:[group.members[1],group.members[1]]}});
  rejectRoute({...route,sourceGroup:{...group,members:group.members.slice(1)}});
  slice.projections[1][1][0][0][0]=receipt.expected.sourceGroup.members[1].rawValue=0.45;
  save();
  assert.equal(compare().status,0);
  rejectRoute(grouped);
  slice.bands[1][1][0]=receipt.expected.sourceGroup.members[1].energyEV=1.0000005;
  slice.projections[1][1][0][0][0]=receipt.expected.sourceGroup.members[1].rawValue=0.35;
  save();
  rejectRoute(grouped);
  delete receipt.expected.sourceGroup;
  slice.sourceIndices.bands.pop();
  slice.bands[1].pop();
  slice.projections[1].pop();
  save();
  const first=[sha(JSON.stringify(route)),routePath,...paths];
  writeFileSync(routePath,JSON.stringify(route));
  const secondDir=join(root,'other');
  mkdirSync(secondDir);
  const secondPaths=writeFixture(secondDir).paths;
  const other={...original,materialId:'mp-13',taskId:'mp-1234',structureSHA256:sha('other phase')};
  const secondProperty={...route,bandProperty:{material_id:other.materialId,task_id:other.taskId}};
  const otherPath=join(secondDir,'property.json');
  writeFileSync(otherPath,JSON.stringify(secondProperty));
  const second=[sha(JSON.stringify(secondProperty)),otherPath,...secondPaths];
  const otherSlice={...slice,materialId:other.materialId,taskId:other.taskId,
    structureSHA256:other.structureSHA256,sourceSHA256:sha(JSON.stringify(other))};
  const expected={...receipt.expected,materialId:other.materialId,taskId:other.taskId,
    structureSHA256:other.structureSHA256,sourceSHA256:otherSlice.sourceSHA256,exportSHA256:sha(JSON.stringify(otherSlice))};
  writeFileSync(secondPaths[0],JSON.stringify({...receipt,expected}));
  writeFileSync(secondPaths[1],JSON.stringify(otherSlice));
  writeFileSync(secondPaths[2],JSON.stringify(other));
  const paired=(a,b)=>{
    const outcome=run(['--task-pair',...a,...b]);
    assert.equal(outcome.status,0,outcome.stderr);
    assert.doesNotMatch(outcome.stdout,/private synthetic collection|weights|rawValue|synthetic basis|property.json/);
    return JSON.parse(outcome.stdout);
  };
  function taskSummary(a,b) {
    const result=run(['--task-pair-summary',...a,...b]);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    return JSON.parse(result.stdout);
  }
  const inspected={status:'inspected'};
  assert.deepEqual(taskSummary(first,second),{phases:[inspected,inspected]});
  const phases=paired(first,second);
  assert.equal(phases.reuse.structure,false);
  assert.equal(phases.pointAgreement,null);
  assert.equal(phases.projectionAgreement,null);
  for(const [index,entry] of phases.phases.entries()) {
    assert.equal(entry.status,'inspected');
    assert.equal(entry.taskRoute.sha256,[first,second][index][0]);
    assert.equal(entry.sourceRow.compared,2);
    assert.equal(entry.value.sourceVerified,false);
  }
  const repeated=paired(first,first);
  assert.equal(repeated.reuse.sameMappedOccurrence,true);
  assert.deepEqual(repeated.projectionAgreement,{status:'consistent',compared:4,conflicts:0});
  for(const index of [0,1]) {
    const sets=[first,second];
    sets[index]=['0'.repeat(64),...sets[index].slice(1)];
    const partial=paired(...sets);
    const expected=[inspected,inspected];
    expected[index]={status:'unavailable',code:'STALE_SELECTION'};
    assert.deepEqual(taskSummary(...sets),{phases:expected});
    assert.deepEqual(partial.phases[index],{status:'unavailable',code:'STALE_SELECTION'});
    assert.equal(partial.phases[1-index].taskRoute.sha256,sets[1-index][0]);
    assert.equal(partial.reuse.structure,null);
    assert.equal(partial.pointAgreement,null);
    assert.equal(partial.projectionAgreement,null);
  }
  assert.equal(run(['--task-pair',...first]).status,1);
  const missing=[first[0],join(root,'absent.json'),...first.slice(2)];
  const stale=['0'.repeat(64),...second.slice(1)];
  assert.deepEqual(taskSummary(missing,stale),{phases:[
    {status:'unavailable',code:'VALIDATION_FAILED'},{status:'unavailable',code:'STALE_SELECTION'}
  ]});
  for(const args of [['--task-pair-summary',...first],
    ['--task-pair',...first,...second.slice(0,-1),'--task-pair-summary'],
    [first[2],'--task-pair-summary',...first.slice(4)]]) {
    const result=run(args);
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.equal(JSON.parse(result.stderr).error.code,'VALIDATION_FAILED');
  }
  assert.equal(run(['--task-pair',...first,...second.slice(0,-1),'--task-pair']).status,1);
  function rejectRepinned() {
    save();
    assert.equal(run(paths).status,0);
    const rejected=compare();
    assert.equal(rejected.status,1);
    assert.equal(rejected.stdout,'');
    assert.equal(JSON.parse(rejected.stderr).error.code,'STALE_SELECTION');
  }
  slice.taskId=receipt.expected.taskId='mp-1234';
  rejectRepinned();
  slice.taskId=receipt.expected.taskId=original.taskId;
  slice.sourceIndices.kpoints[0]=receipt.expected.sourcePoint.kIndex=29;
  rejectRepinned();
  slice.sourceIndices.kpoints[0]=receipt.expected.sourcePoint.kIndex=4;
  slice.projections[1][0][0][0][1]=receipt.expected.sourceChecks[1].rawValue=0.6;
  rejectRepinned();
  slice.projections[1][0][0][0][1]=receipt.expected.sourceChecks[1].rawValue=0.8;
  const table=original.projection;
  original.projection=null;
  rejectRepinned();
  original.projection=table;
  [table.siteIds[7],table.siteIds[9]]=[table.siteIds[9],table.siteIds[7]];
  rejectRepinned();
  [table.siteIds[7],table.siteIds[9]]=[table.siteIds[9],table.siteIds[7]];
  table.weights[3].pop();
  save();
  assert.equal(JSON.parse(compare().stderr).error.code,'VALIDATION_FAILED');
  table.weights[3].push(0);
  rejectRepinned();
  table.weights[3][9]=0.9;
  // Both witnesses use s. A separately repinned px mapping must still agree.
  slice.sourceIndices.orbitals[1]=2;
  rejectRepinned();
  slice.sourceIndices.orbitals[1]=3;
  slice.siteIds.push('c');
  slice.sourceIndices.sites.push(1);
  for(const weights of slice.projections[1][0][0]) weights.push(0);
  rejectRepinned();
  slice.sourceIndices.sites[2]=0;
  save();
  assert.equal(JSON.parse(compare().stdout).sourceRow.mappedWeights,6);
  slice.projections=null;slice.orbitals=null;slice.sourceIndices.orbitals=null;
  delete slice.projectorDefinition;delete receipt.expected.projectorDefinition;delete receipt.expected.sourceChecks;
  receipt.selection.siteId=null;receipt.selection.orbital=null;
  save();
  assert.equal(JSON.parse(compare().stdout).sourceRow.projection,'omitted-from-slice');
  slice.sourceIndices.sites[2]=1;
  rejectRepinned();
  slice.sourceIndices.sites[2]=0;
  original.projection=null;
  save();
  assert.deepEqual(JSON.parse(compare().stdout).sourceRow,{point:'matched',projection:'absent-in-record',compared:0,mappedWeights:0});
  delete receipt.expected.sourcePoint;
  rejectRepinned();
});
function saveSelection(paths) {
  const baseline=run(paths);
  assert.equal(baseline.status,0,baseline.stderr);
  const expected=JSON.parse(requireText(paths[0]));
  expected.expected.inspectionSHA256=JSON.parse(baseline.stdout).inspectionSHA256;
  writeFileSync(paths[0],JSON.stringify(expected));
  return expected.expected.inspectionSHA256;
}
function prepareRepeatedEndpointPair(firstPaths,secondPaths) {
  const source=JSON.parse(requireText(firstPaths[1]));
  source.kpoints.push([...source.kpoints[0]]);
  source.bands['1'][0].push(source.bands['1'][0][0]);
  source.projections['1'][0].push(source.projections['1'][0][0].map(row=>[...row]));
  source.sourceIndices.kpoints=[4,58];
  const sourceText=JSON.stringify(source);
  for(const [paths,localIndex,sourceIndex] of [[firstPaths,0,4],[secondPaths,1,58]]) {
    const receipt=JSON.parse(requireText(paths[0]));
    receipt.expected.exportSHA256=sha(sourceText);
    receipt.expected.sourcePoint.kIndex=sourceIndex;
    receipt.selection.kIndex=localIndex;
    writeFileSync(paths[0],JSON.stringify(receipt));writeFileSync(paths[1],sourceText);
  }
}
function transposeAndRepinDiagonalWitness(paths) {
  const receipt=JSON.parse(requireText(paths[0]));
  const source=JSON.parse(requireText(paths[1]));
  const table=source.projections['1'][0][0];
  source.projections['1'][0][0]=table[0].map((_,site)=>table.map(orbital=>orbital[site]));
  const sourceText=JSON.stringify(source);
  receipt.expected.exportSHA256=sha(sourceText);
  receipt.expected.sourceChecks=[
    {siteId:'a',orbital:'s',siteIndex:0,orbitalIndex:0,sourceSiteIndex:7,sourceOrbitalIndex:0,energyEV:1,rawValue:0.2},
    {siteId:'b',orbital:'px',siteIndex:1,orbitalIndex:1,sourceSiteIndex:9,sourceOrbitalIndex:3,energyEV:1,rawValue:0.9},
  ];
  writeFileSync(paths[0],JSON.stringify(receipt));writeFileSync(paths[1],sourceText);
}

test('offline CLI reads five local files and emits only a minimal custody receipt',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-cli-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {paths}=writeFixture(root),result=run(paths);assert.equal(result.status,0,result.stderr);
  const receipt=JSON.parse(result.stdout);assert.equal(receipt.status,'full-raw-control');
  assert.equal(receipt.sourceVerified,false);assert.equal(receipt.rightsVerified,false);assert.equal(receipt.modelAdmissionCount,0);
  for(const text of ['synthetic source record','synthetic method record','synthetic rights record'])assert.equal(result.stdout.includes(text),false);
});
test('rejects EOL edits, BOM, oversized aggregate and unreadable siblings without leaking paths',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-cli-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const base=writeFixture(root);let paths=[...base.paths];
  writeFileSync(paths[2],base.texts[2]+'\r\n');let result=run(paths);assert.equal(result.status,1);assert.match(result.stderr,/STALE_SELECTION/);
  writeFileSync(paths[2],Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(base.texts[2])]));result=run(paths);assert.equal(result.status,1);assert.match(result.stderr,/STALE_SELECTION/);
  const bigroot=join(root,'big');mkdirSync(bigroot);const big=writeFixture(bigroot);writeFileSync(big.paths[4],'x'.repeat(1048576));result=run(big.paths);assert.equal(result.status,1);assert.match(result.stderr,/RESOURCE_LIMIT/);
  const dir=join(root,'directory');mkdirSync(dir);const unreadable=[...base.paths];unreadable[3]=dir;result=run(unreadable);
  assert.equal(result.status,1);assert.match(result.stderr,/VALIDATION_FAILED/);assert.equal(result.stderr.includes(dir),false);
});

test('paired custody retains both synthetic projected and energy-only results with minimal reuse flags',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-pair-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const aroot=join(root,'a'),broot=join(root,'b');mkdirSync(aroot);mkdirSync(broot);
  const a=writeFixture(aroot),b=writeFixture(broot);makeEnergyOnly(b.paths);
  const result=run(['--pair',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  const pair=JSON.parse(result.stdout);assert.deepEqual(pair.phases.map(x=>x.status),['inspected','inspected'],result.stdout);
  assert.equal(pair.phases[0].value.status,'full-raw-control');assert.equal(pair.phases[1].value.status,'energy-only');
  assert.deepEqual(pair.reuse,{source:true,structure:true,sameInspection:false,sameSelection:false,sameMappedOccurrence:null});
  for(const text of ['synthetic source record','synthetic method record','synthetic rights record'])assert.equal(result.stdout.includes(text),false);
  assert.equal(result.stdout.includes(a.paths[0]),false);
});

test('source and structure reuse are independent even under identical task labels', t => {
  const root = mkdtempSync(join(tmpdir(), 'band-record-matrix-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const first = writeFixture(root);
  for (const source of [true, false]) {
    for (const structure of [true, false]) {
      const sibling = join(root, String(source) + '-' + String(structure));
      mkdirSync(sibling);
      const second = writeFixture(sibling, {
        sourceRecordText: source ? undefined : 'different synthetic source\n',
        structure: structure ? undefined : 'different ordered structure',
      });
      const result = run(['--pair', ...first.paths, ...second.paths]);
      assert.equal(result.status, 0, result.stderr);
      const pair = JSON.parse(result.stdout);
      assert.deepEqual(pair.phases.map(row => row.status), ['inspected', 'inspected']);
      assert.deepEqual(pair.reuse, {
        source, structure, sameInspection: source&&structure, sameSelection: true,
        sameMappedOccurrence: source&&structure,
      });
    }
  }
});

test('paired custody distinguishes identical inspections from distinct mapped repeated endpoints',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-occurrences-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const aroot=join(root,'a'),broot=join(root,'b');mkdirSync(aroot);mkdirSync(broot);
  const a=writeFixture(aroot),b=writeFixture(broot);
  let result=run(['--pair',...a.paths,...a.paths]);assert.equal(result.status,0,result.stderr);
  let pair=JSON.parse(result.stdout);
  assert.deepEqual(pair.reuse,{source:true,structure:true,sameInspection:true,sameSelection:true,sameMappedOccurrence:true});
  assert.deepEqual(pair.projectionAgreement,{status:'consistent',compared:4,conflicts:0});
  const changed=JSON.parse(requireText(b.paths[1])),pin=JSON.parse(requireText(b.paths[0]));
  changed.projections[1][0][0][1][1]=0.81;
  pin.expected.exportSHA256=sha(JSON.stringify(changed));
  writeFileSync(b.paths[1],JSON.stringify(changed));
  writeFileSync(b.paths[0],JSON.stringify(pin));
  const conflict=run(['--pair',...a.paths,...b.paths]);
  assert.equal(conflict.status,0,conflict.stderr);
  assert.deepEqual(JSON.parse(conflict.stdout).projectionAgreement,{status:'conflict',compared:4,conflicts:1});
  assert.doesNotMatch(conflict.stdout,/0\.81|rawValue|weights/);
  writeFileSync(b.paths[1],requireText(a.paths[1]));
  writeFileSync(b.paths[0],requireText(a.paths[0]));

  const reordered=JSON.parse(requireText(b.paths[0]));
  reordered.selection=Object.fromEntries(Object.entries(reordered.selection).reverse());
  writeFileSync(b.paths[0],JSON.stringify(reordered));
  result=run(['--pair',...a.paths,...b.paths]);
  assert.equal(result.status,0,result.stderr);
  const same=JSON.parse(result.stdout);
  assert.equal(same.reuse.sameSelection,true);
  assert.equal(same.reuse.sameInspection,true);
  assert.equal(same.reuse.sameMappedOccurrence,true);

  prepareRepeatedEndpointPair(a.paths,b.paths);
  assert.equal(requireText(a.paths[1]),requireText(b.paths[1]));
  result=run(['--pair',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  pair=JSON.parse(result.stdout);
  assert.deepEqual(pair.reuse,{source:true,structure:true,sameInspection:false,sameSelection:false,sameMappedOccurrence:false});
  assert.deepEqual(pair.phases.map(phase=>phase.value.sourcePosition.kIndex),[4,58]);
  assert.equal(pair.projectionAgreement,null);
  assert.deepEqual(pair.phases.map(phase=>phase.value.selection.kIndex),[0,1]);
});

test('paired custody keeps a successful sibling when the other set is stale or over its own budget',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-pair-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const aroot=join(root,'a'),broot=join(root,'b');mkdirSync(aroot);mkdirSync(broot);
  const a=writeFixture(aroot),b=writeFixture(broot);writeFileSync(b.paths[2],'changed record');
  let result=run(['--pair',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  let pair=JSON.parse(result.stdout);assert.equal(pair.phases[0].status,'inspected');assert.deepEqual(pair.phases[1],{status:'unavailable',code:'STALE_SELECTION'});
  writeFileSync(b.paths[2],'synthetic source record\n');writeFileSync(b.paths[4],'x'.repeat(1048577));
  result=run(['--pair',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  pair=JSON.parse(result.stdout);assert.equal(pair.phases[0].status,'inspected');assert.deepEqual(pair.phases[1],{status:'unavailable',code:'RESOURCE_LIMIT'});
});

test('paired summary accepts baseline-derived saved selections and exposes only slot statuses, not private control values',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-summary-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const aroot=join(root,'private-slot-alpha'),broot=join(root,'private-slot-beta');mkdirSync(aroot);mkdirSync(broot);
  const a=writeFixture(aroot,{sourceRecordText:'PRIVATE_CONTROL_SOURCE_ALPHA\n'});
  const b=writeFixture(broot,{sourceRecordText:'PRIVATE_CONTROL_SOURCE_BETA\n'});
  saveSelection(a.paths);saveSelection(b.paths);
  const result=run(['--pair-summary',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{phases:[{status:'inspected'},{status:'inspected'}]});
  for(const secret of [...a.paths,...b.paths,...a.texts,...b.texts,'mp-149','mp-987654321','PRIVATE_CONTROL_SOURCE_ALPHA','PRIVATE_CONTROL_SOURCE_BETA']) {
    assert.equal(result.stdout.includes(secret),false,`summary leaked ${secret}`);
  }
  for(const forbidden of ['value','reuse','SHA256','fingerprint','sourceVerified','rightsVerified','modelAdmissionCount']) {
    assert.equal(result.stdout.includes(forbidden),false,`summary leaked ${forbidden}`);
  }
});

test('single, pair, and pair-summary accept saved selections and reject tampering while preserving a valid sibling',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-saved-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const aroot=join(root,'saved-a'),broot=join(root,'saved-b');mkdirSync(aroot);mkdirSync(broot);
  const a=writeFixture(aroot),b=writeFixture(broot);
  saveSelection(a.paths);saveSelection(b.paths);
  let result=run(a.paths);assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(result.stdout).status,'full-raw-control');
  for(const mode of ['--pair','--pair-summary']) {
    result=run([mode,...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).phases.map(phase=>phase.status),['inspected','inspected']);
  }
  const tampered=JSON.parse(requireText(b.paths[0]));
  tampered.selection.siteId='b';
  writeFileSync(b.paths[0],JSON.stringify(tampered));
  result=run(b.paths);assert.equal(result.status,1);assert.match(result.stderr,/STALE_SELECTION/);
  for(const mode of ['--pair','--pair-summary']) {
    result=run([mode,...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
    const pair=JSON.parse(result.stdout);
    assert.deepEqual(pair.phases.map(phase=>phase.status),['inspected','unavailable']);
    assert.equal(pair.phases[1].code,'STALE_SELECTION');
  }
});

test('paired summary preserves slot order and emits only bounded generic errors for either failed slot',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-summary-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const aroot=join(root,'private-slot-alpha'),broot=join(root,'private-slot-beta');mkdirSync(aroot);mkdirSync(broot);
  const a=writeFixture(aroot),b=writeFixture(broot);writeFileSync(b.paths[2],'stale source record');
  let result=run(['--pair-summary',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{phases:[{status:'inspected'},{status:'unavailable',code:'STALE_SELECTION'}]});
  assert.equal(result.stdout.includes(b.paths[0]),false);assert.equal(result.stdout.includes('stale source record'),false);

  writeFileSync(a.paths[2],'stale source record');writeFileSync(b.paths[2],b.texts[2]);
  result=run(['--pair-summary',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{phases:[{status:'unavailable',code:'STALE_SELECTION'},{status:'inspected'}]});
  assert.equal(result.stdout.includes(a.paths[0]),false);assert.equal(result.stdout.includes('stale source record'),false);

  writeFileSync(a.paths[2],a.texts[2]);writeFileSync(b.paths[2],b.texts[2]);
  const dir=join(root,'private-unreadable-directory');mkdirSync(dir);
  const firstFailure=[...a.paths];firstFailure[3]=dir;
  const secondFailure=[...b.paths];writeFileSync(secondFailure[4],'x'.repeat(1048577));
  result=run(['--pair-summary',...firstFailure,...secondFailure]);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{phases:[
    {status:'unavailable',code:'VALIDATION_FAILED'},{status:'unavailable',code:'RESOURCE_LIMIT'},
  ]});
  assert.equal(result.stdout.includes(dir),false);
  assert.equal(result.stdout.includes('private-slot-alpha'),false);
  assert.equal(result.stdout.includes('private-slot-beta'),false);
  assert.equal(result.stdout.includes('RESOURCE_LIMITSENSITIVE'),false);
});

test('paired summary rejects a malformed path count before treating its option as a file',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-summary-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {paths}=writeFixture(root);
  const result=run(['--pair-summary',...paths.slice(0,4)]);
  assert.equal(result.status,1);
  assert.match(result.stderr,/VALIDATION_FAILED/);
  assert.equal(result.stderr.includes(root),false);
});

test('reserved mode tokens in either input slot reject the whole invocation without revealing paths',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-layout-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {paths}=writeFixture(root);
  for(const mode of ['--pair-summary','--pair']) {
    for(const token of ['--pair-summary','--pair']) {
      for(const index of [1,10]) {
        const args=[mode,...paths,...paths];
        args[index]=token;
        const result=run(args);
        assert.equal(result.status,1);
        assert.equal(result.stdout,'');
        assert.deepEqual(JSON.parse(result.stderr),{error:{code:'VALIDATION_FAILED',message:'Offline band custody check failed.'}});
      }
    }
  }
});

test('paired summary token cannot be displaced into the five positional private-input mode',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-summary-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {paths}=writeFixture(root);
  const result=run([paths[0],'--pair-summary',...paths.slice(2)]);
  assert.equal(result.status,1);
  assert.match(result.stderr,/VALIDATION_FAILED/);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr.includes(root),false);
});

test('paired summary rejects a freshly repinned diagonal-only transpose in either slot and preserves its sibling',t=>{
  const root=mkdtempSync(join(tmpdir(),'band-custody-summary-transpose-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const aroot=join(root,'slot-alpha'),broot=join(root,'slot-beta');mkdirSync(aroot);mkdirSync(broot);
  const a=writeFixture(aroot),b=writeFixture(broot);
  transposeAndRepinDiagonalWitness(a.paths);

  let result=run(['--pair-summary',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{phases:[
    {status:'unavailable',code:'VALIDATION_FAILED'},{status:'inspected'},
  ]});
  for(const secret of [...a.paths,...b.paths,...a.texts,...b.texts,'mp-149','mp-987654321','0.2','0.9'])
    assert.equal(result.stdout.includes(secret),false,`summary leaked ${secret}`);

  transposeAndRepinDiagonalWitness(b.paths);
  result=run(['--pair-summary',...a.paths,...b.paths]);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{phases:[
    {status:'unavailable',code:'VALIDATION_FAILED'},{status:'unavailable',code:'VALIDATION_FAILED'},
  ]});
  for(const secret of [...a.paths,...b.paths,'mp-149','mp-987654321','0.2','0.9'])
    assert.equal(result.stdout.includes(secret),false,`summary leaked ${secret}`);

  transposeAndRepinDiagonalWitness(a.paths);
  transposeAndRepinDiagonalWitness(b.paths);
  const full=run(['--pair',...a.paths,...b.paths]);assert.equal(full.status,0,full.stderr);
  const privatePair=JSON.parse(full.stdout);
  assert.deepEqual(privatePair.phases.map(phase=>phase.status),['unavailable','unavailable']);
});
