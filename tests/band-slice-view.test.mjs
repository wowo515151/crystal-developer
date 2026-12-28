import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolveObjectURL } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectBandPointPair } from '../packages/sdk/src/materials-project-band-pair.mjs';
import { dispatchEnergyOnlyBandVelocityAgent, inspectEnergyOnlyBandVelocityEvidence }
  from '../packages/sdk/src/materials-project-energy-only-band-velocity.mjs';
import { energyOnlyBandVelocityPanelFixture } from './fixtures/energy-only-band-velocity-panel.mjs';
import { mountBandSlice } from '../apps/web/owned-workbench/band-slice-view.mjs';
import { canonical } from '../packages/imports/src/json.ts';

const sha = text => createHash('sha256').update(text).digest('hex');
const file = text => new Blob([text]);
const html = readFileSync(new URL('../apps/web/owned-workbench/index.html',import.meta.url),'utf8');

// Exercise the actual input listeners against the controls declared by the page.
function panel(t) {
  const fields = {};
  for (const [,name] of html.matchAll(/data-band="([a-z]+)"/g)) {
    assert.ok(!Object.hasOwn(fields,name));
    fields[name] = {
      files:[], textContent:'', hidden:true, events:{},
      addEventListener(key,action) { this.events[key]=action; },
      removeAttribute(name) { delete this[name]; },
      replaceChildren(...options) { this.options=options; },
      set value(text) {
        if (text==='') this.files=[];
        this.selection=text;
      },
      get value() { return this.selection; }
    };
  }
  const prior=Object.getOwnPropertyDescriptor(globalThis,'Option');
  t.after(()=>{ if (prior) Object.defineProperty(globalThis,'Option',prior); else delete globalThis.Option; });
  globalThis.Option=class { constructor(text,value) { this.text=text; this.value=value; } };
  mountBandSlice({querySelector:selector=>fields[selector.split('"')[1]]});
  return fields;
}

function files(projected=true) {
  const slice={schema:'mp-projected-band-slice@1', materialId:'mp-149',taskId:'mp-987654321',
    structureSHA256:sha('fake structure'),methodSHA256:sha('fake method'),sourceSHA256:sha('fake source'),
    rightsSHA256:sha('fixture only'),sampling:'line',spin:'collinear',energyUnit:'eV',energyZero:'fixture-zero',
    coordinateConvention:'fractional-reciprocal-includes-2pi',siteIds:['first','second'],orbitals:['s','px'],
    kpoints:[[0,0,0],[0.5,0,0],[0,0,0]],bands:{1:[[1,2,1],[4,5,4]],'-1':[[6,7,6],[9,10,9]]},
    sourceIndices:{bands:[20,21],kpoints:[70,71,95],sites:[2,7],orbitals:[0,3]},projections:{}};
  for (const spin of ['1','-1']) {
    slice.projections[spin]=slice.bands[spin].map(row=>row.map(energy=>[[0.1,0.2],[0.3,energy/20]]));
  }
  if (!projected) slice.projections=slice.orbitals=slice.sourceIndices.orbitals=null;
  const sourceText=JSON.stringify(slice);
  const {materialId,taskId,structureSHA256}=slice;
  const receipt={expected:{materialId,taskId,structureSHA256,exportSHA256:sha(sourceText)},
    selection:{spin:'up',bandIndex:0,kIndex:0,siteId:projected?'first':null,orbital:projected?'s':null}};
  return {sourceText,receipt};
}

function attachStructure(sample, id) {
  const structure = { id: id + ':record', kind: 'structure', phaseId: id + ':phase',
    lattice: { vectors: [[4,0,0],[0,4,0],[0,0,4]], unit: 'angstrom', convention: 'row_vectors' },
    sites: [{ id: id + ':site-0', fractional: [0,0,0], species: [{ element: 'Si', occupancy: 1 }] },
      { id: id + ':site-1', fractional: [0.5,0.5,0.5], species: [{ element: 'O', occupancy: 0.75 }, { element: 'Si', occupancy: 0.25 }] }],
    periodic: [true,true,true], symmetry: { kind: 'synthetic-ui-fixture' },
    provenance: { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'unreviewed', phaseMatch: 'unresolved',
      sources: [], methodId: 'fixture:ui-structure', methodVersion: '1', inputIds: [], limitations: ['UI local control only.'] } };
  const source = JSON.parse(sample.sourceText);
  source.structureSHA256 = sha(canonical(structure));
  sample.sourceText = JSON.stringify(source);
  sample.receipt.expected.structureSHA256 = source.structureSHA256;
  sample.receipt.expected.exportSHA256 = sha(sample.sourceText);
  return { structure, structureText: canonical(structure) };
}

function supply(ui,{sourceText,receipt}) {
  ui.slice.files=[file(sourceText)];
  ui.receipt.files=[file(JSON.stringify(receipt))];
  ui.slice.events.change();
  return ui.load.events.click();
}

function bindVelocityClaim(sample, inspectionSHA256) {
  return { ...sample.claim, binding:{exportSHA256:sample.receipt.expected.exportSHA256,inspectionSHA256,
    selection:sample.receipt.selection} };
}

function velocityRequest(sample, claim, inspectionSHA256) {
  const { binding, ...declaration } = claim;
  return { ...declaration, schema:'mp-energy-only-refined-band-velocity@1',
    expected:{...sample.receipt.expected,inspectionSHA256},selection:sample.receipt.selection,sourceText:sample.sourceText };
}

function displayedVelocityComponents(text, prefix) {
  const line=text.split('\n').find(row=>row.startsWith(prefix));
  const match=/x ([+−])([0-9.eE+-]+), y ([+−])([0-9.eE+-]+), z ([+−])([0-9.eE+-]+)/.exec(line ?? '');
  assert.ok(match,`Missing signed vector for ${prefix}`);
  return [[match[1],match[2]],[match[3],match[4]],[match[5],match[6]]]
    .map(([sign,value])=>Number((sign==='−' ? '-' : '')+value));
}

test('exports the displayed occurrence and revokes stale selections before rechecking',async t=>{
  const ui=panel(t), example=files();
  await supply(ui,example);
  assert.match(ui.order.textContent,/Projection order check: missing-source-checks/);
  assert.doesNotMatch(ui.order.textContent,/rawValue|weight|provenance/i);
  const prior=ui.save.href;
  ui.point.value='2';
  const update=ui.point.events.change();
  assert.equal(ui.save.hidden,true);
  assert.equal(ui.save.href,undefined);
  assert.equal(resolveObjectURL(prior),undefined);
  await update;
  assert.equal(ui.save.hidden,false);
  const url=ui.save.href;
  const receipt=JSON.parse(await resolveObjectURL(url).text());
  assert.equal(receipt.selection.kIndex,2);
  assert.equal(receipt.expected.inspectionSHA256,JSON.parse(ui.trace.textContent).inspectionSHA256);
  assert.deepEqual(receipt,{
    expected:{...example.receipt.expected,inspectionSHA256:JSON.parse(ui.trace.textContent).inspectionSHA256},
    selection:{...example.receipt.selection,kIndex:2}
  });
  ui.clear.events.click();
  assert.equal(resolveObjectURL(url),undefined);
  assert.equal(ui.save.href,undefined);
  assert.equal(ui.slice.files.length,0);
  assert.equal(ui.receipt.files.length,0);
  assert.equal(ui.identity.textContent,'');
  assert.equal(ui.trace.textContent,'');
  for (const axis of ['spin','band','point','site','orbital']) assert.deepEqual(ui[axis].options,[]);
  await supply(ui,{...example,receipt});
  assert.equal(ui.result.hidden,false,ui.status.textContent);
  assert.equal(ui.point.value,'2');
  assert.match(ui.status.textContent,/Saved selection matches/);
  ui.point.value='0';
  await ui.point.events.change();
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.save.hidden,true);
  assert.equal(ui.trace.textContent,'');
  ui.clear.events.click();
});

test('reports energy-only as a distinct projection-order outcome',async t=>{
  const ui=panel(t);
  await supply(ui,files(false));
  assert.equal(ui.velocitycheck.disabled,true);
  assert.match(ui.order.textContent,/Projection order check: energy-only/);
  assert.match(ui.order.textContent,/no site projection order is available/i);
});

test('pins the energy-only reader transitive closure and hosted selection route',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../scripts/owned-workbench-manifest.json',import.meta.url),'utf8'));
  const modules=new Map(manifest.modules.map(item=>[item.path,item]));
  const closure=['packages/sdk/src/materials-project-energy-only-band-velocity.mjs',
    'packages/sdk/src/materials-project-bands.mjs','packages/sdk/src/refined-band-velocity.mjs',
    'packages/imports/src/json.ts','packages/contracts/src/json.ts','packages/chains/src/sha256.ts',
    'packages/core/src/structures.ts','packages/projects/src/owned-project-contracts.ts','packages/projects/src/store.ts'];
  for(const path of closure) {
    const item=modules.get(path);
    assert.ok(item,`Missing emitted closure member ${path}`);
    assert.equal(item.sha256,sha(readFileSync(new URL('../'+path,import.meta.url))));
  }
  const runner=readFileSync(new URL('../scripts/verify-owned-workbench-boot.mjs',import.meta.url),'utf8');
  assert.match(runner,/\/crystal-developer\/packages\/sdk\/src\/materials-project-energy-only-band-velocity\.mjs/);
  assert.match(runner,/\/crystal-developer\/packages\/sdk\/src\/refined-band-velocity\.mjs/);
  assert.match(runner,/\/crystal-developer\/packages\/core\/src\/structures\.js/);
  assert.match(runner,/\/crystal-developer\/packages\/projects\/src\/owned-project-contracts\.js/);
  assert.match(runner,/\/crystal-developer\/packages\/projects\/src\/store\.js/);
});

test('binds local energy-only velocity evidence to the exact inspected receipt and preserves signed values and limits',async t=>{
  const ui=panel(t), sample=energyOnlyBandVelocityPanelFixture();
  await supply(ui,sample);
  assert.equal(ui.velocitycheck.disabled,true);
  const inspectionSHA256=JSON.parse(ui.trace.textContent).inspectionSHA256;
  const claim=bindVelocityClaim(sample,inspectionSHA256);
  ui.velocityfile.files=[file(JSON.stringify(claim))];
  ui.velocityfile.events.change();
  assert.equal(ui.velocitycheck.disabled,false);
  await ui.velocitycheck.events.click();
  assert.equal(ui.velocityresult.hidden,false,ui.velocitystatus.textContent);
  assert.match(ui.velocityresult.textContent,/Arithmetic status: consistent-unverified/);
  assert.match(ui.velocityresult.textContent,/eV relative to fixture-zero/);
  assert.match(ui.velocityresult.textContent,/original point 70/);
  assert.match(ui.velocityresult.textContent,/Geometry binding: lattice-only-no-ordered-structure-authentication; structure authentication is not established\./);
  assert.match(ui.velocityresult.textContent,/Declared signed velocity: x \+[^,]+, y −[^,]+, z \+[^ ]+ m\/s/);
  const expected=[121541.3958396902,-45578.02343988382,30385.34895992255];
  const fixtureToleranceMetersPerSecond=1e-6;
  for(const vector of [displayedVelocityComponents(ui.velocityresult.textContent,'Declared signed velocity:'),
    displayedVelocityComponents(ui.velocityresult.textContent,'Velocity from the supplied derivative:')])
    assert.ok(vector.every((component,index)=>Math.abs(component-expected[index])<=fixtureToleranceMetersPerSecond),
      'fixture-only displayed velocity differs beyond 1e-6 m/s');
  assert.match(ui.velocityresult.textContent,/Three-level finite-difference gradients/);
  assert.match(ui.velocityresult.textContent,/Reader comparison tolerances: derivative gradient/);
  assert.match(ui.velocityresult.textContent,/Uncertainty: none supplied/);
  assert.match(ui.velocityresult.textContent,/between-position continuity, source authenticity and reuse rights are unverified/);
  assert.match(ui.velocityresult.textContent,/No physical or scientific qualification, model admission or solver execution/);

  const request=velocityRequest(sample,claim,inspectionSHA256);
  const sdk=await inspectEnergyOnlyBandVelocityEvidence(request);
  const agent=JSON.parse(await dispatchEnergyOnlyBandVelocityAgent(JSON.stringify({protocolVersion:1,requestId:'panel-fixture',
    method:'catalogue.materials-project-energy-only-band-velocity',arguments:[request]})));
  assert.equal(agent.ok,true);
  assert.deepEqual(agent.value,sdk);
  assert.deepEqual(sdk.selection,{
    spin:'nonpolarized',bandIndex:4,sourceBandIndex:4,bandIndexOneBased:5,kIndex:0,sourceKIndex:70,
    energyEV:sdk.selection.energyEV,exportSHA256:sample.receipt.expected.exportSHA256,
    inspectionSHA256,methodSHA256:sample.receipt.expected.methodSHA256,
    sourceSHA256:sample.receipt.expected.sourceSHA256,rightsSHA256:sample.receipt.expected.rightsSHA256,
    energyZero:'fixture-zero',materialId:'mp-fixture',taskId:'demo',structureSHA256:sample.receipt.expected.structureSHA256
  });
});

test('withholds an energy-only velocity claim after an exact repeated-coordinate occurrence changes',async t=>{
  const ui=panel(t), sample=energyOnlyBandVelocityPanelFixture();
  await supply(ui,sample);
  const claim=bindVelocityClaim(sample,JSON.parse(ui.trace.textContent).inspectionSHA256);
  ui.velocityfile.files=[file(JSON.stringify(claim))];
  ui.velocityfile.events.change();
  await ui.velocitycheck.events.click();
  assert.equal(ui.velocityresult.hidden,false);

  const data=JSON.parse(sample.sourceText);
  const nextReceipt=structuredClone(sample.receipt);
  nextReceipt.selection.kIndex=19;
  nextReceipt.expected.sourcePoint={...nextReceipt.expected.sourcePoint,kIndex:89,kFractional:data.kpoints[19],
    energyEV:data.bands['1'][4][19]};
  assert.deepEqual(data.kpoints[0],data.kpoints[19]);
  await supply(ui,{sourceText:sample.sourceText,receipt:nextReceipt});
  assert.equal(ui.velocityresult.hidden,true);
  assert.equal(ui.velocitystatus.textContent,'');
  ui.velocityfile.files=[file(JSON.stringify(claim))];
  ui.velocityfile.events.change();
  assert.equal(ui.velocitycheck.disabled,false);
  await ui.velocitycheck.events.click();
  assert.match(ui.velocitystatus.textContent,/withheld/);
  assert.equal(ui.velocityresult.hidden,true);
  assert.equal(ui.velocityresult.textContent,'');
});

test('clears a stale evidence replacement while the shared SDK reader is pending',async t=>{
  const ui=panel(t), sample=energyOnlyBandVelocityPanelFixture();
  await supply(ui,sample);
  const claim=bindVelocityClaim(sample,JSON.parse(ui.trace.textContent).inspectionSHA256);
  ui.velocityfile.files=[file(JSON.stringify(claim))];
  ui.velocityfile.events.change();
  const subtle=globalThis.crypto.subtle;
  const digest=subtle.digest.bind(subtle);
  const prior=Object.getOwnPropertyDescriptor(subtle,'digest');
  let release,entered=false,enter;
  const started=new Promise(resolve=>{enter=resolve;});
  Object.defineProperty(subtle,'digest',{configurable:true,writable:true,value:(algorithm,data)=>{
    if(!entered) {
      entered=true;
      enter();
      return new Promise((resolve,reject)=>{release=()=>digest(algorithm,data).then(resolve,reject);});
    }
    return digest(algorithm,data);
  }});
  t.after(()=>{
    if(prior) Object.defineProperty(subtle,'digest',prior);
    else delete subtle.digest;
  });
  const pending=ui.velocitycheck.events.click();
  await started;
  ui.velocityfile.files=[file('{"replacement":true}')];
  ui.velocityfile.events.change();
  release();
  await pending;
  assert.equal(ui.velocityresult.hidden,true);
  assert.equal(ui.velocityresult.textContent,'');
  assert.equal(ui.velocitystatus.textContent,'');
  assert.equal(ui.velocitycheck.disabled,false);
  assert.equal(ui.velocityfile.files.length,1);
});

test('aborts a delayed local velocity file read when the inspected slice is cleared',async t=>{
  const ui=panel(t), sample=energyOnlyBandVelocityPanelFixture();
  await supply(ui,sample);
  const claim=bindVelocityClaim(sample,JSON.parse(ui.trace.textContent).inspectionSHA256);
  const bytes=new TextEncoder().encode(JSON.stringify(claim));
  let finish;
  ui.velocityfile.files=[{size:bytes.byteLength,arrayBuffer:()=>new Promise(resolve=>{finish=resolve;})}];
  ui.velocityfile.events.change();
  const pending=ui.velocitycheck.events.click();
  assert.equal(typeof finish,'function');
  ui.clear.events.click();
  finish(bytes.buffer);
  await pending;
  assert.equal(ui.velocityresult.hidden,true);
  assert.equal(ui.velocityresult.textContent,'');
  assert.equal(ui.velocitystatus.textContent,'');
  assert.equal(ui.velocityfile.files.length,0);
});

test('switches band, repeated point, spin, ion and orbital and clears stale projections',async t=>{
  const ui=panel(t);
  assert.equal(ui.load.disabled,true);
  await supply(ui,files());
  assert.equal(ui.result.hidden,false,ui.status.textContent);
  assert.match(ui.identity.textContent,/mp-149.*mp-987654321/);
  assert.notEqual(ui.point.options[0].text,ui.point.options[2].text);
  assert.match(ui.band.options[1].text,/source 21/);
  assert.match(ui.point.options[0].text,/source 70/);
  assert.match(ui.point.options[2].text,/source 95/);
  assert.match(ui.site.options[1].text,/source 7/);
  assert.match(ui.orbital.options[1].text,/source 3/);
  for (const [axis,choice] of Object.entries({band:'1',point:'2',spin:'down',site:'second',orbital:'px'})) {
    ui[axis].value=choice;
    const reading=ui[axis].events.change();
    assert.equal(ui.result.hidden,true);
    await reading;
    assert.equal(ui.result.hidden,false,ui.status.textContent);
  }
  const trace=JSON.parse(ui.trace.textContent);
  assert.equal(trace.energyEV,9);
  assert.equal(trace.projection.rawValue,0.45);
  assert.match(ui.projection.textContent,/Projector definition unavailable/);
  assert.equal(trace.projectorDefinition,null);
  assert.deepEqual(trace.sourcePosition,{spin:'down',bandIndex:21,kIndex:95,siteIndex:7,orbitalIndex:3});
  assert.equal(trace.sourceVerified,false);
  assert.equal(trace.rightsVerified,false);
  assert.equal(trace.rightsQualification,
    'rightsSHA256 is identity evidence only; source authenticity and reuse rights are unverified.');
  assert.equal(trace.normalized,false);
  assert.equal(trace.omittedWeight,null);
  assert.equal(trace.stateDensity,null);
  assert.equal(trace.motionQualified,false);
  assert.equal(trace.modelAdmissionCount,0);
  assert.equal(trace.includedInJarvisReference,false);
  assert.match(trace.scope,/No cross-provider alignment/);
  await supply(ui,files(false));
  assert.equal(ui.site.disabled,true);
  assert.equal(ui.orbital.disabled,true);
  assert.equal(ui.site.options[0].text,'Unavailable');
  assert.equal(ui.orbital.options[0].text,'Unavailable');
  assert.equal(JSON.parse(ui.trace.textContent).projection,null);
  assert.match(ui.energy.textContent,/1 eV/);
  assert.match(ui.projection.textContent,/unavailable/);
  ui.clear.events.click();
  assert.equal(ui.trace.textContent,'');
  assert.equal(ui.load.disabled,true);
  assert.equal(ui.axes.hidden,true);
});

test('displays a pinned projector definition and clears the value on a changed receipt',async t=>{
  const ui=panel(t);
  const input=files();
  const definition='Fixture atomic orbitals, overlapping spheres <2 Å';
  input.sourceText=JSON.stringify({...JSON.parse(input.sourceText),projectorDefinition:definition});
  Object.assign(input.receipt.expected,{exportSHA256:sha(input.sourceText),projectorDefinition:definition});
  await supply(ui,input);
  assert.equal(ui.result.hidden,false,ui.status.textContent);
  assert.ok(ui.projection.textContent.includes(definition));
  assert.match(ui.comparison.textContent,/projector definition agrees/);
  const trace=JSON.parse(ui.trace.textContent);
  assert.equal(trace.projectorDefinition,definition);
  assert.equal(trace.matchedProjectorDefinition,true);
  assert.equal(trace.normalized,false);
  input.receipt.expected.projectorDefinition='Other basis';
  await supply(ui,input);
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.projection.textContent,'');
  assert.equal(ui.trace.textContent,'');
});

test('opens the documented slice and receipt with original point and projection checks',async t=>{
  const ui=panel(t);
  const example=kind=>readFileSync(new URL('../examples/materials-project-bands-synthetic-'+kind+'.json',import.meta.url),'utf8');
  await supply(ui,{sourceText:example('slice'),receipt:JSON.parse(example('receipt'))});
  assert.equal(ui.result.hidden,false,ui.status.textContent);
  const trace=JSON.parse(ui.trace.textContent);
  assert.equal(trace.sourcePosition.bandIndex,14);
  assert.equal(trace.sourcePosition.kIndex,58);
  assert.deepEqual(trace.matchedSourceChecks.map(row=>row.rawValue),[2.2,0.5]);
  assert.equal(trace.matchedProjectorDefinition,true);
  assert.equal(trace.sourceVerified,false);
  assert.equal(trace.rightsVerified,false);
});

test('renders the declared sum and then removes it for a split group and a stale occurrence',async t=>{
  const ui=panel(t);
  const example=kind=>readFileSync(new URL('../examples/materials-project-bands-synthetic-'+kind+'.json',import.meta.url),'utf8');
  const slice=JSON.parse(example('slice')),receipt=JSON.parse(example('receipt'));
  const source=receipt.expected.sourceChecks[0];
  slice.bands[1][0][2]=2;
  const first=slice.projections[1][0][2][1][2];
  receipt.expected.sourceGroup={groupId:'fixture-group',spin:'nonpolarized',kIndex:58,
    siteIndex:source.sourceSiteIndex,orbitalIndex:source.sourceOrbitalIndex,multiplicity:2,
    members:[{bandIndex:14,energyEV:2,rawValue:source.rawValue},{bandIndex:10,energyEV:2,rawValue:first}]};
  const show=async()=>{
    const sourceText=JSON.stringify(slice);
    receipt.expected.exportSHA256=sha(sourceText);
    await supply(ui,{sourceText,receipt});
    assert.equal(ui.result.hidden,false,ui.status.textContent);
    return JSON.parse(ui.trace.textContent);
  };
  const trace=await show();
  assert.equal(trace.sourceGroup.rawSum,first+2.2);
  assert.ok(ui.projection.textContent.includes('Raw sum for this site and orbital: '+trace.sourceGroup.rawSum));
  assert.match(ui.projection.textContent,/Completeness is unverified/);
  const saved=JSON.parse(await resolveObjectURL(ui.save.href).text());
  assert.deepEqual(saved.expected.sourceGroup,receipt.expected.sourceGroup);
  slice.sourceIndices.bands[0]=16;
  const split=await show();
  assert.equal(split.sourceGroup.rawSum,null);
  assert.match(ui.projection.textContent,/raw projection 2.2.*Group sum withheld/);
  assert.doesNotMatch(ui.projection.textContent,/Raw sum for this site/);
  ui.point.value='0';
  await ui.point.events.change();
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.trace.textContent,'');
  assert.equal(ui.projection.textContent,'');
});

test('switches calculations without carrying the previous phase or accepting its receipt',async t=>{
  const ui=panel(t);
  const first=files();
  await supply(ui,first);
  const next=files(false);
  const slice=JSON.parse(next.sourceText);
  Object.assign(slice,{materialId:'mp-301',taskId:'mp-999911',sampling:'uniform',
    structureSHA256:sha('other cell'),sourceSHA256:sha('other data')});
  slice.bands['1'][0][0]=-1.75;
  next.sourceText=JSON.stringify(slice);
  // Even a fresh export pin cannot bind an earlier receipt to a different phase.
  first.receipt.expected.exportSHA256=sha(next.sourceText);
  await supply(ui,{sourceText:next.sourceText,receipt:first.receipt});
  assert.equal(ui.identity.textContent,'');
  assert.equal(ui.axes.hidden,true);
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.trace.textContent,'');
  const {materialId,taskId,structureSHA256}=slice;
  next.receipt.expected={materialId,taskId,structureSHA256,exportSHA256:sha(next.sourceText)};
  await supply(ui,next);
  assert.equal(ui.result.hidden,false,ui.status.textContent);
  assert.match(ui.identity.textContent,/mp-301.*mp-999911.*uniform/);
  const trace=JSON.parse(ui.trace.textContent);
  assert.equal(trace.energyEV,-1.75);
  assert.equal(trace.structureSHA256,structureSHA256);
  assert.equal(trace.projection,null);
  assert.equal(trace.sampling,'uniform');
});

test('never drops a pinned source point while switching among repeated endpoints',async t=>{
  const ui=panel(t);
  const input=files();
  const {methodSHA256,sourceSHA256,rightsSHA256}=JSON.parse(input.sourceText);
  Object.assign(input.receipt.expected,{methodSHA256,sourceSHA256,rightsSHA256,
    sourcePoint:{spin:'up',sampling:'line',bandIndex:20,kIndex:70,kFractional:[0,0,0],energyEV:1,energyZero:'fixture-zero'}});
  await supply(ui,input);
  assert.equal(ui.result.hidden,false,ui.status.textContent);
  ui.point.value='2';
  await ui.point.events.change();
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.trace.textContent,'');
  assert.equal(ui.axes.hidden,false);
  assert.match(ui.status.textContent,/conflicts/);
  ui.point.value='0';
  await ui.point.events.change();
  assert.equal(JSON.parse(ui.trace.textContent).matchedSourcePoint.kIndex,70);
});

test('withholds mismatched, oversized and late file reads without exposing the old result',async t=>{
  const ui=panel(t);
  const input=files();
  await supply(ui,input);
  assert.equal(ui.result.hidden,false);
  await supply(ui,{...input,sourceText:input.sourceText+' '});
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.trace.textContent,'');
  assert.equal(ui.axes.hidden,true);
  let finish;
  const original=file(input.sourceText);
  ui.slice.files=[{size:original.size,arrayBuffer:()=>new Promise(resolve=>{finish=resolve;})}];
  const first=ui.load.events.click();
  await supply(ui,files(false));
  finish(await original.arrayBuffer());
  await first;
  assert.equal(JSON.parse(ui.trace.textContent).projection,null);
  let reads=0;
  ui.slice.files=[{size:1048577,arrayBuffer(){reads++;}}];
  ui.slice.events.change();
  await ui.load.events.click();
  assert.equal(reads,0);
  assert.equal(ui.result.hidden,true);
});

test('projection order follows the current point and never reuses a cleared result', async t=>{
  const ui = panel(t);
  function witnessed(mode) {
    const sample = files();
    const data = JSON.parse(sample.sourceText);
    const table = data.projections[1][0][0];
    const first = {siteId:'first',siteIndex:0,sourceSiteIndex:2,orbital:'s',orbitalIndex:0,
      sourceOrbitalIndex:0,energyEV:1,rawValue:table[0][0]};
    const second = {...first,siteId:'second',siteIndex:1,sourceSiteIndex:7,rawValue:table[0][1]};
    if (mode==='diagonal') {
      Object.assign(second,{orbital:'px',orbitalIndex:1,sourceOrbitalIndex:3,rawValue:table[1][1]});
    }
    if (mode==='unequal') {
      data.siteIds.push('third');
      data.sourceIndices.sites.push(10);
      for (const channel of Object.values(data.projections)) for (const band of channel)
        for (const point of band) for (const row of point) row.push(0);
    }
    if (mode==='transposed') [table[0][1],table[1][0]]=[table[1][0],table[0][1]];
    sample.sourceText=JSON.stringify(data);
    sample.receipt.expected.exportSHA256=sha(sample.sourceText);
    sample.receipt.expected.sourceChecks=[first,second];
    return sample;
  }
  for (const [mode,code] of [['diagonal','ambiguous-square'],['unequal','distinct-axis-lengths'],
      ['off-diagonal','transpose-distinguished']]) {
    await supply(ui,witnessed(mode));
    assert.equal(ui.result.hidden,false,ui.status.textContent);
    assert.ok(ui.order.textContent.includes(code),ui.order.textContent);
    assert.doesNotMatch(ui.order.textContent,/0\.2|0\.3|[a-f0-9]{64}/);
    if (mode==='diagonal') assert.match(ui.order.textContent,/mirror/);
  }
  const prior = ui.save.href;
  await supply(ui,witnessed('transposed'));
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.order.textContent,'');
  assert.equal(resolveObjectURL(prior),undefined);
  const old = supply(ui,witnessed('diagonal'));
  const latest = supply(ui,files(false));
  await Promise.all([old,latest]);
  assert.match(ui.order.textContent,/energy-only/);
  ui.clear.events.click();
  assert.equal(ui.order.textContent,'');
});

function rowExample() {
  const input=name=>readFileSync(new URL('../examples/materials-project-band-custody-synthetic/'+name,import.meta.url),'utf8');
  return {sourceText:input('row-slice.json'),receipt:JSON.parse(input('row-receipt.json')),
    row:input('row.json'),method:input('method.txt'),rights:input('rights.txt')};
}
function bindRecords(ui,example) {
  for(const key of ['row','method','rights']) {
    ui[key].files=[file(example[key])];
    ui[key].events.change();
  }
  assert.equal(ui.verify.disabled,false);
  return ui.verify.events.click();
}

test('the original energy column catches a third band omitted from a projected doublet',async t=>{
  const ui=panel(t), sample=rowExample();
  const row=JSON.parse(sample.row), slice=JSON.parse(sample.sourceText);
  slice.sourceIndices.bands.push(8);
  slice.bands[1].push([1]);
  slice.projections[1].push([[[0.35,0.65],[0.3,0.7]]]);
  sample.sourceText=JSON.stringify(slice);
  sample.receipt.expected.exportSHA256=sha(sample.sourceText);
  const group={spin:'nonpolarized',kIndex:4,siteIndex:7,orbitalIndex:0,
    members:[{bandIndex:8,energyEV:1,rawValue:0.35},{bandIndex:2,energyEV:1,rawValue:0.2}]};
  sample.receipt.expected.sourceGroup={...group,groupId:'test-doublet',multiplicity:2};
  await supply(ui,sample);
  await bindRecords(ui,sample);
  const route={schema:'mp-band-task-route@1',release:row.release,collection:row.collection,
    sampling:row.point.sampling,bandProperty:{material_id:row.materialId,task_id:row.taskId},sourceGroup:group};
  async function compare(column) {
    group.bandColumn=column;
    const text=JSON.stringify(route);
    ui.route.files=[file(text)];
    ui.route.events.change();
    ui.digest.value=sha(text);
    ui.digest.events.input();
    await ui.verify.events.click();
    return ui.evidence.textContent;
  }
  const column={bandCount:9,energyZero:row.point.energyZero,energiesEV:[-2,0,1,2,3,4,5,6,1]};
  assert.match(await compare(column),/Checked all 9 supplied band energies/);
  assert.match(ui.projection.textContent,/Raw sum/);
  for (const energy of [1,1.000001,0.999999]) {
    column.energiesEV[4]=energy;
    const message=await compare(column);
    assert.match(message,/Additional bands within the group tolerance.*1\./);
    assert.doesNotMatch(message,/matches all|0\.35|energiesEV/);
    assert.match(ui.projection.textContent,/raw projection 0\.2.*Group sum withheld/);
    assert.doesNotMatch(ui.projection.textContent,/Raw sum/);
    assert.equal(JSON.parse(ui.trace.textContent).sourceGroup.rawSum,null);
  }
  column.energiesEV[4]=1.000002;
  assert.match(await compare(column),/Checked all 9 supplied band energies/);
  for (const edit of [{bandCount:10},{energyZero:'another-zero'},
    {energiesEV:column.energiesEV.toReversed()},{energiesEV:[1,1],bandCount:2},{extra:true}]) {
    assert.match(await compare({...column,...edit}),/Record check withheld/);
  }
  ui.clear.events.click();
  assert.equal(ui.projection.textContent,'');
  assert.equal(ui.evidence.textContent,'');
});

test('checks the separate original calculation table locally and preserves the inspected value on record failure',async t=>{
  const ui=panel(t), example=rowExample();
  await supply(ui,example);
  assert.equal(ui.verify.disabled,true);
  const trace=ui.trace.textContent, prior=ui.save.href;
  await bindRecords(ui,example);
  assert.match(ui.evidence.textContent,/original band 2 .*point 4 .*nonpolarized.*Two raw entries match/);
  assert.match(ui.evidence.textContent,/reuse rights remain unverified/);
  assert.doesNotMatch(ui.evidence.textContent,/fabricated-1|synthetic basis|0\.8|0\.2|[a-f0-9]{64}/);
  const saved=JSON.parse(await resolveObjectURL(prior).text());
  assert.deepEqual(saved,{selection:example.receipt.selection,expected:{
    ...example.receipt.expected,inspectionSHA256:JSON.parse(trace).inspectionSHA256
  }});
  for(const key of ['row','method','rights']) {
    ui[key].files=[file(example[key]+'\r\n')];
    ui[key].events.change();
    assert.equal(ui.evidence.textContent,'');
    await ui.verify.events.click();
    assert.match(ui.evidence.textContent,/withheld/);
    assert.equal(ui.result.hidden,false);
    assert.equal(ui.trace.textContent,trace);
    assert.equal(ui.save.href,prior);
    await bindRecords(ui,example);
    assert.match(ui.evidence.textContent,/Two raw entries match/);
  }
  ui.forget.events.click();
  assert.equal(ui.verify.disabled,true);
  assert.equal(ui.evidence.textContent,'');
  assert.equal(ui.trace.textContent,trace);
  assert.equal(ui.save.href,prior);
  for(const key of ['row','method','rights']) assert.equal(ui[key].files.length,0);
});

test('check the independently pinned property route and invalidate it on change',async t=>{
  const ui=panel(t),example=rowExample();
  await supply(ui,example);
  await bindRecords(ui,example);
  assert.match(ui.evidence.textContent,/Task route unchecked/);
  const row=JSON.parse(example.row);
  const route={schema:'mp-band-task-route@1',release:row.release,collection:row.collection,
    sampling:row.point.sampling,bandProperty:{material_id:row.materialId,task_id:row.taskId}};
  const original=JSON.stringify(route);
  function choose(record,digest) {
    ui.route.files=[file(record)];
    ui.route.events.change();
    ui.digest.value=digest;
    ui.digest.events.input();
    assert.equal(ui.evidence.textContent,'');
    return ui.verify.events.click();
  }
  await choose(original,'');
  assert.match(ui.evidence.textContent,/Choose the task route/);
  await choose(original,sha(original));
  assert.match(ui.evidence.textContent,/pinned property record matches/);
  assert.doesNotMatch(ui.evidence.textContent,/fabricated-1|synthetic panel|[a-f0-9]{64}/);
  const saved=await resolveObjectURL(ui.save.href).text();
  assert.equal(saved.includes(sha(original)),false);
  const page=JSON.stringify({data:[route.bandProperty]});
  await choose(page,sha(page));
  assert.match(ui.evidence.textContent,/withheld/);
  ui.property.checked=true;
  ui.property.events.change();
  assert.equal(ui.evidence.textContent,'');
  await ui.verify.events.click();
  assert.match(ui.evidence.textContent,/material and band task match/);
  assert.doesNotMatch(ui.evidence.textContent,/property record matches|[a-f0-9]{64}/);
  assert.match(ui.evidence.textContent,/sampling remain unchecked/);
  ui.property.checked=false;
  ui.property.events.change();
  assert.equal(ui.evidence.textContent,'');
  const other=JSON.stringify({...route,bandProperty:{...route.bandProperty,task_id:'mp-123'}});
  for(const [record,digest] of [[other,sha(other)],[original+'\n',sha(original)]]) {
    await choose(record,digest);
    assert.match(ui.evidence.textContent,/withheld/);
    assert.doesNotMatch(ui.evidence.textContent,/digests match|property record matches/);
    assert.equal(ui.result.hidden,false);
  }
  const pending=choose(original,sha(original));
  ui.digest.value='';
  ui.digest.events.input();
  await pending;
  assert.equal(ui.evidence.textContent,'');
  ui.forget.events.click();
  assert.equal(ui.route.files.length,0);
  assert.equal(ui.digest.value,'');
  assert.equal(ui.verify.disabled,true);
});

test('an omitted projection, an absent source table and a swapped source axis give different original-row decisions',async t=>{
  const ui=panel(t);
  async function review(edit) {
    const example=rowExample(), row=JSON.parse(example.row), slice=JSON.parse(example.sourceText);
    const {expected,selection}=example.receipt;
    edit(row,slice,expected,selection);
    example.row=JSON.stringify(row);
    slice.sourceSHA256=expected.sourceSHA256=sha(example.row);
    example.sourceText=JSON.stringify(slice);
    expected.exportSHA256=sha(example.sourceText);
    await supply(ui,example);
    assert.equal(ui.result.hidden,false,ui.status.textContent);
    await bindRecords(ui,example);
    return ui.evidence.textContent;
  }
  const swapped=await review(row=>{ [row.projection.weights[0][7],row.projection.weights[0][9]]=[0.8,0.2]; });
  assert.match(swapped,/withheld/);
  assert.doesNotMatch(swapped,/digests match/);
  const matched=await review(()=>{});
  assert.match(matched,/all 4 exported weights/);
  const down=await review((row,slice,expected,selection)=>{
    row.point.spin=expected.sourcePoint.spin=selection.spin='down';
    slice.spin='collinear';
    slice.bands[-1]=slice.bands[1];
    slice.projections[-1]=structuredClone(slice.projections[1]);
    slice.projections[1][0][0][1][1]=0.81;
  });
  assert.match(down,/all 4 exported weights/);
  const otherOrbital=await review(row=>{ row.projection.weights[3][9]=0.81; });
  assert.match(otherOrbital,/withheld/);
  assert.doesNotMatch(otherOrbital,/digests match/);
  const energyOnly=(_row,slice,expected,selection)=>{
    slice.projections=slice.orbitals=slice.sourceIndices.orbitals=null;
    delete slice.projectorDefinition;
    delete expected.sourceChecks;
    delete expected.projectorDefinition;
    selection.siteId=selection.orbital=null;
  };
  assert.match(await review(energyOnly),/projections omitted from this slice/);
  assert.match(await review((row,...args)=>{row.projection=null;energyOnly(row,...args);}),/source row has no projections/);
  assert.match(ui.energy.textContent,/1 eV/);
});

test('fences delayed supporting records on phase change and refuses oversized files before reading them',async t=>{
  const ui=panel(t), sample=rowExample();
  await supply(ui,sample);
  await bindRecords(ui,sample);
  let reads=0,release;
  ui.method.files=[{size:1048576,arrayBuffer(){reads++;throw Error('private input');}}];
  ui.method.events.change();
  await ui.verify.events.click();
  assert.equal(reads,0);
  assert.match(ui.evidence.textContent,/input limit/);
  const method=file(sample.method);
  ui.method.files=[{size:method.size,arrayBuffer:()=>new Promise(resolve=>{release=()=>resolve(method.arrayBuffer());})}];
  ui.method.events.change();
  const late=ui.verify.events.click();
  assert.equal(ui.verify.disabled,true);
  await supply(ui,files(false));
  release();
  await late;
  assert.equal(ui.evidence.textContent,'');
  assert.equal(ui.verify.disabled,true);
  assert.match(ui.projection.textContent,/energy only/i);
  for(const key of ['row','method','rights']) assert.equal(ui[key].files.length,0);
  await supply(ui,sample);
  await bindRecords(ui,sample);
  ui.clear.events.click();
  assert.equal(ui.evidence.textContent,'');
  assert.equal(ui.result.hidden,true);
});

test('keeps a first inspected phase in memory and compares its selection with a second energy-only phase',async t=>{
  const ui=panel(t), first=files();
  await supply(ui,first);
  await ui.keep.events.click();
  assert.match(ui.first.textContent,/kept inspected selection/);
  assert.match(ui.first.textContent,/not saved or exported/);
  const second=files(false), data=JSON.parse(second.sourceText);
  Object.assign(data,{materialId:'mp-302',taskId:'mp-991122',sampling:'uniform',sourceSHA256:sha('second phase')});
  second.sourceText=JSON.stringify(data);
  Object.assign(second.receipt.expected,{materialId:data.materialId,taskId:data.taskId,
    structureSHA256:data.structureSHA256,exportSHA256:sha(second.sourceText)});
  ui.slice.files=[file(second.sourceText)];
  ui.receipt.files=[file(JSON.stringify(second.receipt))];
  ui.slice.events.change();
  assert.equal(ui.compare.disabled,true);
  await ui.load.events.click();
  assert.match(ui.projection.textContent,/energy only/i);
  await ui.compare.events.click();
  assert.match(ui.pair.textContent,/original point not independently pinned/);
  assert.match(ui.pair.textContent,/Both receipts need a matched original point/);
  assert.match(ui.pair.textContent,/Kept first phase .*kept inspected selection/);
  assert.match(ui.pair.textContent,/Current phase .*current local selection/);
  assert.match(ui.pair.textContent,/energy-only/);
  assert.match(ui.pair.textContent,/do not establish independent calculations/);
  assert.match(ui.first.textContent,/mp-149/);
  ui.removefirst.events.click();
  assert.equal(ui.first.textContent,'');
  assert.equal(ui.pair.textContent,'');
  assert.equal(ui.compare.disabled,true);
});

test('a failed second inspection leaves the first usable and fences a removed comparison',async t=>{
  const ui=panel(t), first=files();
  await supply(ui,first);
  await ui.keep.events.click();
  const second=files(false);
  await supply(ui,{...second,receipt:first.receipt});
  assert.match(ui.first.textContent,/mp-149/);
  assert.equal(ui.result.hidden,true);
  assert.equal(ui.compare.disabled,false);
  await ui.compare.events.click();
  assert.match(ui.pair.textContent,/Kept first phase .*missing-source-checks/);
  assert.match(ui.pair.textContent,/Current phase: unavailable \(STALE_SELECTION\)/);
  const late=ui.compare.events.click();
  ui.removefirst.events.click();
  await late;
  assert.equal(ui.pair.textContent,'');
  assert.equal(ui.first.textContent,'');
});

function endpoint(local,original,edit=()=>{}) {
  const sample=files();
  const slice=JSON.parse(sample.sourceText);
  edit(slice);
  sample.sourceText=JSON.stringify(slice);
  const {methodSHA256,sourceSHA256,rightsSHA256,energyZero}=slice;
  Object.assign(sample.receipt.expected,{methodSHA256,sourceSHA256,rightsSHA256,exportSHA256:sha(sample.sourceText)});
  sample.receipt.selection.kIndex=local;
  sample.receipt.expected.sourcePoint={spin:'up',sampling:slice.sampling,bandIndex:20,kIndex:original,
    kFractional:slice.kpoints[local],energyEV:slice.bands[1][0][local],energyZero};
  return sample;
}

test('compare all shared weights only after matching the occurrence, order and projector',async t=>{
  const ui=panel(t);
  function phase(index,weight,definition='synthetic axis',diagonal=false) {
    const input=endpoint(index,index===0?70:95,data=>{
      data.projectorDefinition=definition;
      data.projections[1][0][index][1][1]=weight;
    });
    const a={siteId:'first',siteIndex:0,sourceSiteIndex:2,orbital:'s',orbitalIndex:0,
      sourceOrbitalIndex:0,energyEV:1,rawValue:0.1};
    const b={...a,siteId:'second',siteIndex:1,sourceSiteIndex:7,rawValue:0.2};
    if(diagonal) Object.assign(b,{orbital:'px',orbitalIndex:1,sourceOrbitalIndex:3,rawValue:weight});
    Object.assign(input.receipt.expected,{sourceChecks:[a,b],projectorDefinition:definition});
    return input;
  }
  const request=sample=>({...sample.receipt,sourceText:sample.sourceText});
  const left=request(phase(0,0.05)),right=request(phase(0,0.81));
  const comparison=await inspectBandPointPair([left,right]);
  assert.equal(comparison.comparison.energyAgreement,true);
  assert.deepEqual(comparison.projectionAgreement,{status:'conflict',compared:4,conflicts:1});
  assert.doesNotMatch(JSON.stringify(comparison),/0\.81|synthetic axis|sourceText|rawValue|[a-f0-9]{64}/);
  const missing=await inspectBandPointPair([left,request(endpoint(0,70))]);
  assert.deepEqual(missing.projectionAgreement,{status:'missing-controls'});
  const bare=phase(0,0.05);
  const slice=JSON.parse(bare.sourceText);
  delete slice.projectorDefinition;
  delete bare.receipt.expected.projectorDefinition;
  bare.sourceText=JSON.stringify(slice);
  bare.receipt.expected.exportSHA256=sha(bare.sourceText);
  const undefinedBasis=await inspectBandPointPair([left,request(bare)]);
  assert.deepEqual(undefinedBasis.projectionAgreement,{status:'missing-projector'});
  await supply(ui,phase(0,0.05));
  await ui.keep.events.click();
  for(const [next,message] of [
    [phase(0,0.05),/All 4 shared projection entries match/],
    [phase(0,0.81),/1 of 4 shared projection entries disagree/],
    [phase(0,0.05,'other basis'),/Projector definitions differ/],
    [phase(0,0.05,'synthetic axis',true),/axis order is ambiguous/],
    [phase(2,0.05),/Different original occurrences/]
  ]) {
    await supply(ui,next);
    assert.equal(ui.pair.textContent,'');
    await ui.compare.events.click();
    assert.match(ui.pair.textContent,message);
    assert.doesNotMatch(ui.pair.textContent,/0\.81|synthetic axis|rawValue|[a-f0-9]{64}/);
    if(next.receipt.selection.kIndex===2)
      assert.doesNotMatch(ui.pair.textContent,/shared projection entries/);
  }
});

test('compares supplied energies only for a matched occurrence, clears prior decisions and preserves both readings',async t=>{
  const ui=panel(t);
  assert.match(html,/Compare energies and projection order/);
  await supply(ui,endpoint(0,70));
  await ui.keep.events.click();
  for(const [edit,decision] of [
    [()=>{},/Same original occurrence. The supplied energies match exactly/],
    [slice=>{slice.bands[1][0][0]=1.25;},/1 eV .*1.25 eV .*supplied energies disagree/],
    [slice=>{slice.energyZero='other-zero';},/other-zero.*Energy comparison withheld. Energy references differ/],
    [slice=>{slice.kpoints[0]=[0.125,0,0];},/Energy comparison withheld. Sampling or fractional coordinates differ/],
    [slice=>{slice.sourceSHA256=sha('separate');},/Energy comparison withheld. Calculation records differ/],
    [slice=>{slice.methodSHA256=sha('another method');},/Energy comparison withheld. Calculation records differ/],
    [slice=>{slice.sampling='uniform';},/Energy comparison withheld. Sampling or fractional coordinates differ/]
  ]) {
    await supply(ui,endpoint(0,70,edit));
    assert.equal(ui.pair.textContent,'');
    await ui.compare.events.click();
    assert.match(ui.pair.textContent,decision);
    assert.doesNotMatch(ui.pair.textContent,/SHA256|rawValue|sourceText|[a-f0-9]{64}/);
    assert.match(ui.pair.textContent,/kept inspected selection.*current local selection/);
  }
  ui.removefirst.events.click();
  assert.equal(ui.pair.textContent,'');
  assert.equal(ui.result.hidden,false);
});

test('recovers a repeated endpoint after a stale receipt and clears both original indices during comparison',async t=>{
  const ui=panel(t);
  await supply(ui,endpoint(0,70));
  await ui.keep.events.click();
  await supply(ui,endpoint(2,70));
  await ui.compare.events.click();
  assert.match(ui.pair.textContent,/Current phase: unavailable \(STALE_SELECTION\)/);
  assert.match(ui.pair.textContent,/Energy comparison withheld. Correct the unavailable selection/);
  await supply(ui,endpoint(2,95));
  assert.equal(ui.pair.textContent,'');
  await ui.compare.events.click();
  assert.match(ui.pair.textContent,/Kept first phase .*original point up · band 20 · point 70, .*"kIndex":0.*Current phase .*original point up · band 20 · point 95, .*"kIndex":2/);
  assert.doesNotMatch(ui.pair.textContent,/unavailable|STALE_SELECTION/);
  assert.match(ui.pair.textContent,/1 eV .*1 eV .*Different original occurrences/);
  assert.doesNotMatch(ui.pair.textContent,/energies match exactly|energies disagree/);
  const saved=ui.save.href;
  const pending=ui.compare.events.click();
  ui.clear.events.click();
  await pending;
  assert.equal(resolveObjectURL(saved),undefined);
  for (const key of ['first','pair','identity','trace','order']) assert.equal(ui[key].textContent,'');
  assert.equal(ui.compare.disabled,true);
  await supply(ui,endpoint(2,95));
  assert.equal(ui.compare.disabled,true);
  assert.equal(ui.first.textContent,'');
});

test('clear files and result also discards the locally retained first phase',async t=>{
  const ui=panel(t);
  await supply(ui,files());
  await ui.keep.events.click();
  assert.match(ui.first.textContent,/First phase kept/);
  ui.clear.events.click();
  assert.equal(ui.first.textContent,'');
  assert.equal(ui.pair.textContent,'');
  assert.equal(ui.compare.disabled,true);
  assert.equal(ui.slice.files.length,0);
  assert.equal(ui.receipt.files.length,0);
});

test('exports two selection receipts without slices and cold reopens each exact source independently',async t=>{
  const ui=panel(t), first=files(true), second=files(false);
  await supply(ui,first);
  await ui.keep.events.click();
  assert.match(ui.first.textContent,/kept inspected selection/);
  await supply(ui,second);
  assert.equal(ui.exportpair.disabled,false);
  await ui.exportpair.events.click();
  assert.equal(ui.pairdownload.hidden,false,ui.pairstatus.textContent);
  const packageText=await resolveObjectURL(ui.pairdownload.href).text();
  const parsed=JSON.parse(packageText);
  assert.deepEqual(parsed.slots.map(slot=>slot.slot),['first','second']);
  assert.equal(parsed.sourceInputsIncluded,false);
  assert.equal(packageText.includes(first.sourceText),false);
  assert.equal(packageText.includes(second.sourceText),false);

  ui.pairpackage.files=[file(packageText)];ui.pairpackage.events.change();
  ui.pairfirst.files=[file(first.sourceText)];ui.pairfirst.events.change();
  await ui.reopenpair.events.click();
  let reopened=JSON.parse(ui.reopenresult.textContent);
  assert.deepEqual(reopened.phases.map(phase=>phase.status),['reopened','held']);
  assert.equal(reopened.phases[0].energyEV,1);
  assert.equal(reopened.phases[0].projection.status,'supplied-raw-value-present');
  assert.equal(reopened.phases[1].code,'SOURCE_NOT_REBOUND');

  ui.pairsecond.files=[file(second.sourceText)];ui.pairsecond.events.change();
  await ui.reopenpair.events.click();
  reopened=JSON.parse(ui.reopenresult.textContent);
  assert.deepEqual(reopened.phases.map(phase=>phase.status),['reopened','reopened']);
  assert.equal(reopened.phases[1].projection.status,'unavailable-not-supplied');
  assert.equal(reopened.phases[1].energyEV,1);
  assert.equal(reopened.phases[1].geometry.status,'structure-reference-only');
  assert.equal(reopened.phases[1].rights.status,'unverified');
  assert.equal(ui.reopenresult.textContent.includes(first.sourceText),false);
  ui.cancelreopen.events.click();
  assert.equal(ui.reopenresult.hidden,true);
  assert.match(ui.reopenstatus.textContent,/cancelled/);
  ui.clear.events.click();
  assert.equal(ui.pairpackage.files.length,0);
  assert.equal(ui.pairfirst.files.length,0);
  assert.equal(ui.pairsecond.files.length,0);
});

test('edited cold reopen inputs supersede an outstanding local read and cannot publish its late result',async t=>{
  const ui=panel(t), first=files(false), second=files(false);
  await supply(ui,first);
  await ui.keep.events.click();
  await supply(ui,second);
  await ui.exportpair.events.click();
  const packageText=await resolveObjectURL(ui.pairdownload.href).text();
  ui.pairpackage.files=[file(packageText)];ui.pairpackage.events.change();
  ui.pairfirst.files=[file(first.sourceText)];ui.pairfirst.events.change();
  let release,started;
  const ready=new Promise(resolve=>{started=resolve;});
  ui.pairsecond.files=[{size:second.sourceText.length,arrayBuffer:()=>new Promise(resolve=>{
    release=()=>resolve(new Blob([second.sourceText]).arrayBuffer());started();
  })}];
  ui.pairsecond.events.change();
  const pending=ui.reopenpair.events.click();
  await ready;
  ui.pairsecond.files=[file(second.sourceText)];
  ui.pairsecond.events.change();
  release();
  await pending;
  assert.equal(ui.reopenresult.hidden,true);
  assert.match(ui.reopenstatus.textContent,/inputs changed/);
});

test('cold reopen UI binds each optional structure independently and retains energy when mapping is disputed',async t=>{
  const ui=panel(t), first=files(true), second=files(true);
  const firstStructure=attachStructure(first,'ui-structure-a'), secondStructure=attachStructure(second,'ui-structure-b');
  await supply(ui,first);
  await ui.keep.events.click();
  await supply(ui,second);
  await ui.exportpair.events.click();
  const packageText=await resolveObjectURL(ui.pairdownload.href).text();
  ui.pairpackage.files=[file(packageText)];ui.pairpackage.events.change();
  ui.pairfirst.files=[file(first.sourceText)];ui.pairfirst.events.change();
  ui.pairsecond.files=[file(second.sourceText)];ui.pairsecond.events.change();
  ui.pairstructurefirst.files=[file(firstStructure.structureText)];ui.pairstructurefirst.events.change();
  ui.pairstructuresecond.files=[file(secondStructure.structureText)];ui.pairstructuresecond.events.change();
  for (const which of ['first','second']) {
    ui['map'+which+'source'].value='2';
    ui['map'+which+'index'].value='1';
    ui['map'+which+'id'].value='ui-structure-'+(which==='first'?'a':'b')+':site-1';
  }
  await ui.reopenpair.events.click();
  let reopened=JSON.parse(ui.reopenresult.textContent);
  assert.ok(reopened.phases.every(phase=>phase.geometry.status==='verified-local-structure-digest'));
  assert.deepEqual(reopened.phases.map(phase=>phase.geometry.siteAttribution.status),
    ['caller-mapping-matched','caller-mapping-matched']);
  assert.deepEqual(reopened.phases[0].occupancy.values,[{element:'O',occupancy:0.75},{element:'Si',occupancy:0.25}]);
  ui.mapfirstindex.value='0';ui.mapfirstindex.events.change();
  assert.equal(ui.reopenresult.hidden,true);
  await ui.reopenpair.events.click();
  reopened=JSON.parse(ui.reopenresult.textContent);
  assert.equal(reopened.phases[0].energyEV,1);
  assert.equal(reopened.phases[0].geometry.status,'verified-local-structure-digest');
  assert.equal(reopened.phases[0].geometry.siteAttribution.reason,'MAPPED_SITE_INDEX_ID_DISAGREEMENT');
});
