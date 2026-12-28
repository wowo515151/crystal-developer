import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { createConditionReader, observationTemplate, studyCandidates, studyPlan } from '../apps/web/generated-discovery/condition-study.mjs';
import { mountConditionTable } from '../apps/web/generated-discovery/condition-table.mjs';
import { mountGeneratedDiscoveryCampaign } from '../apps/web/generated-discovery/campaign-view.mjs';

// Same synthetic finite-band projection used by the SDK controls.
const h = n => String(n).padStart(64,'0');
const orientation = 'isotropic-polycrystal';
const binding = {candidateId:'fixture-A',phaseId:'phase-1',inputSHA256:h(1),temperatureK:303,
  orientation,spectrumSHA256:h(2),methodSHA256:h(3)};
const thicknessM = 1e-6;
const source = n => ({id:'fixture-'+n,version:'v1',origin:'synthetic-fixture',sha256:h(n)});
const reference = {source:source(2),axis:'nm',unit:'W/(m2*nm)',min:400,max:800,
  orientation:'normal',quantity:'irradiance',wavelength:'vacuum'};
const absorption = {source:source(4),axis:'eV',unit:'1/m',min:.5,max:5,orientation,
  quantity:'absorption',wavelength:'vacuum'};
const scenario = {schemaVersion:1,id:'stub',version:'v1',fundamentalGapEV:1,directAllowedGapEV:1.2,
  temperatureK:303,thicknessM,absorptionOrientation:orientation,referenceOrientation:'normal',
  opticalModel:'ideal-double-pass-screening',subGapPolicy:'cutoff-below-direct-allowed',thermalBandEV:{min:1,max:4}};
function finite() {
  return structuredClone({recordId:'f',route:'finite-band',binding,reference,absorption,thicknessM,result:{
    method:'finite-band-yu-zunger-slme-v1',scope:'finite-band-screening-only',scenario,
    status:'calculated-finite-band',efficiencyFraction:.13,incidentPowerWPerM2:1,
    referenceSource:reference.source,absorptionSource:absorption.source,
    referenceBand:{axis:'nm',min:400,max:800},solarBandEV:{min:1.55,max:3.1},
    interpolation:{reference:{axis:'nm',kind:'linear',maxGap:30},absorption:{axis:'eV',kind:'linear',maxGap:.1}},
    coverage:{incidentReference:'full',absorptionSolar:'full',absorptionThermal:'full'},
    thermalTruncation:{integratedBandEV:scenario.thermalBandEV,outsideBand:'not-integrated',
      infiniteBandEquivalent:false,omittedTailBound:null},experimentalUncertainty:null,
    refinementEstimates:{solarPhotons:.01,thermalPhotons:.02}}});
}
async function retain(records) {
  return Promise.all(records.map(async record=>({recordId:record.recordId,sha256:await sha256Text(canonical(record)),
    review:record.route==='fixed-model'?'held-out-model':'conditional-screen',reviewSHA256:h(20),rightsReceiptSHA256:h(21)})));
}
const input={temperatures:'303',route:'finite-band',thicknesses:'2e-6 1e-6',carrier:'n-type',direction:'zz',density:'1e18'};
function evidence(id='1') {
  const row=(domain,k)=>{
    const fingerprint=k.repeat(64),phaseId='phase-'+k;
    const c={id:'fixture-'+k,phase:{id:phaseId,formulaLabel:'fixture '+k},structure:{id:'cell:'+k,phaseId},
      generation:{fingerprint},geometryStatus:'hypothetical_unrelaxed'};
    const decision={candidateId:c.id,decision:{candidateId:c.id,disposition:'retained',fingerprint},
      reason:'EARLIER_SOURCE',outcome:'assessed',[domain==='thermoelectric'?'te':'pv']:{
        candidateId:c.id,inputSHA256:h(1),geometrySHA256:'a'.repeat(64)}};
    return {domain,proposal:{batch:{candidates:[c]}},decisions:[decision]};
  };
  return {evidenceSHA256:id.repeat(64),rows:[row('photovoltaic','1'),row('thermoelectric','2')]};
}
const read = createConditionReader();
const signal = () => new AbortController().signal;

test('live order and digest identity, missing phase, prior observations, duplicates and excluded cases',async()=>{
  const live=evidence();
  const pv=live.rows[0].decisions[0];
  live.rows.push({domain:'ceramic',decisions:[pv]});
  live.rows[0].decisions.push({...pv,outcome:'duplicate'},{candidateId:null,decision:null,outcome:'cancelled'});
  delete pv.pv;
  const rows=studyCandidates(live);
  assert.deepEqual(rows.map(r=>r.available),[true,false,false,true]);
  const points=studyPlan(live,[3,0],{...input,temperatures:'303 300 303'});
  assert.deepEqual(points.map(p=>p.identity.condition.temperatureK),[303,300,303,303,303,300,300,303,303]);
  assert.equal(points[0].identity.index,3);
  assert.equal(points[3].identity.inputSHA256,null);
  const result=await read(points,'',signal());
  assert(result.every(r=>!r.evidence.value));
  assert.equal(result[3].evidence.reason,'NO_NATIVE_FEATURE_INPUT');
  assert.throws(()=>studyPlan(live,[0,1],input));
  assert.throws(()=>studyPlan(live,[3,3],input));
  assert.throws(()=>studyPlan(live,[0],{...input,thicknesses:'1e-6,0'}));
  assert.throws(()=>studyPlan(live,[0],{...input,temperatures:'1 2 3 4 5 6 7 8 9'}));
});

test('no caller authority, stale campaign notes or point substitution',async()=>{
  const points=studyPlan(evidence(),[1,0],input);
  const notes=JSON.parse(observationTemplate(points));
  notes[0].observation='<b>caller</b>';
  notes[0].source='stub';
  const rows=await read(points,JSON.stringify(notes),signal());
  assert.equal(rows[0].caller,'stub · <b>caller</b>');
  assert.equal(rows[0].evidence.status,'unknown');
  assert.equal(rows[1].caller,null);
  await assert.rejects(read(studyPlan(evidence('2'),[1,0],input),JSON.stringify(notes),signal()));
  await assert.rejects(read(points,JSON.stringify([...notes].reverse()),signal()));
  await assert.rejects(read(points,JSON.stringify([{...notes[0],retention:[]},...notes.slice(1)]),signal()));
  await assert.rejects(read(points,'[{"identity":null,"identity":null}]',signal()));
  await assert.rejects(read(points,'',AbortSignal.abort()));
});

test('host-only exact phase and feature input, unsupported thickness, competing protocol, wire parity of witness',async()=>{
  const record=finite();
  record.binding.candidateId='fixture-1';
  const points=studyPlan(evidence(),[0],{...input,thicknesses:'1e-6 2e-6'});
  const host=async records=>createConditionReader({absorber:{records,retention:await retain(records)}});
  const installed=await host([record]);
  const rows=await installed(points,'',signal());
  assert.match(rows[0].evidence.value,/0\.13/);
  assert.match(rows[0].evidence.origin,/Fixture/);
  assert.equal(rows[1].evidence.status,'excluded');
  assert(rows[1].evidence.excluded[0].includes('UNRETAINED_THICKNESS'));
  const other=structuredClone(record);
  other.binding.methodSHA256=h(25);other.recordId='other';
  const ambiguous=await host([record,other]);
  assert.equal((await ambiguous(points,'',signal()))[0].evidence.reason,'AMBIGUOUS_PROTOCOL');
  const altered=evidence();
  altered.rows[0].decisions[0].pv.inputSHA256=h(22);
  assert.equal((await installed(studyPlan(altered,[0],input),'',signal()))[1].evidence.status,'unknown');
  const untrusted=createConditionReader({absorber:{records:[record],retention:[]}});
  const declined=await untrusted(points,'',signal());
  assert.equal(declined[0].evidence.value,null);
  assert(declined[0].evidence.excluded[0].includes('NO_CUSTODY'));
});

test('held-out thermoelectric point never enters calculation',async()=>{
  const target={binding:{structureId:'cell:2',phaseId:'phase-2',structureSHA256:'a'.repeat(64),component:'zz'},
    temperatureK:303,carrierType:'n-type',densityCm3:1e18};
  const record={recordId:'te',target};
  const pin={recordId:'te',recordSHA256:h(9),sourceRecord:'synthetic',sourceSHA256:h(10),
    purpose:'held-out',paperId:'stub',meshSHA256:[],approvals:[]};
  const installed=createConditionReader({transport:{records:[record],retention:[pin]}});
  const rows=await installed(studyPlan(evidence(),[1],{...input,temperatures:'303 302'}),'',signal());
  assert.equal(rows[0].evidence.reason,'HOLDOUT_EXCLUDED');
  assert.equal(rows[1].evidence.reason,'NO_BOUND_STATE_POINT');
  assert(rows.every(row=>!row.evidence.value));
});

// Inert controls only. No renderer, network, browser, model or numerical solver.
class Control {
  constructor(name='div',doc={createElement:n=>new Control(n,doc)}) {
    this.ownerDocument=doc; this.name=name; this.dataset={}; this.children=[]; this.handlers={}; this.value='';
  }
  set innerHTML(text) {
    this.registry={};
    for (const [,tag,key,value] of text.matchAll(/<([a-z]+)[^>]*?data-([a-z]+)(?: value="([^"]*)")?/g)) {
      const el=new Control(tag,this.ownerDocument);
      el.value=value??'';
      this.registry[key]=el;
    }
    if (this.registry.choice) return;
    Object.assign(this.registry.route,{value:'finite-band'});
    this.registry.carrier.value='n-type';
    this.registry.direction.value='zz';
  }
  querySelector(s){return this.registry[s.slice(6,-1)];}
  setAttribute(name,value){this[name]=value;}
  append(n){this.children.push(n);}
  replaceChildren(...children){this.children=children;}
  remove(){this.removed=true;}
  addEventListener(name,fn,{signal}) {
    this.handlers[name]=ev=>signal.aborted?undefined:fn(ev);
  }
  fire(name,target=this){return this.handlers[name]({target});}
}
test('mounted table preserves order, text safety, clear and cancellation through late settlement',async()=>{
  let active=evidence(), release;
  const publicSummary={schemaVersion:1,sourceMethod:'generated-discovery-campaign@1',
    trust:'supplied-inert-unverified',scientificQualification:false,counts:null};
  const exports=[];
  const outer=new Control();
  const table=mountConditionTable(outer,()=>active,async (points,text,signal)=>{
    await new Promise(done=>{release=done;});
    return read(points,text,signal);
  },undefined,async input=>{exports.push(input);return publicSummary;});
  table.replace(active);
  const root=outer.children[0],ui=root.registry;
  const check=()=>ui.check.fire('click');
  const stale=check();
  ui.stop.fire('click');
  release();await stale;
  assert.equal(ui.table.children.length,0);
  const prior=check();
  active=evidence('2');
  release();await prior;
  assert.equal(root.hidden,true);
  table.replace(active);
  ui.template.fire('click');
  const rows=JSON.parse(ui.notes.value);
  rows[0].source='fixture';rows[0].observation='<img src=x>';
  ui.notes.value=JSON.stringify(rows);
  const done=check();release();await done;
  const result=ui.table.children[0];
  const body=result.children[2];
  assert.equal(body.children.length,3);
  assert.equal(body.children[0].children[4].textContent,'fixture · <img src=x>');
  assert.equal(body.children[0].children[4].children.length,0);
  assert(body.children.every(row=>row.children[0].scope==='row'));
  assert.equal(result.children[1].children[0].children.length,6);
  assert.match(ui.feedback.textContent,/0 of 3/);
  assert.equal(ui.summary.disabled,false);
  await ui.summary.fire('click');
  assert.deepEqual(JSON.parse(ui.export.value),publicSummary);
  assert.equal(exports.length,1);
  assert.equal(exports[0].evidence,active);
  assert.equal(exports[0].studyRows.length,3);
  assert(!ui.export.value.includes('fixture-A'));
  root.fire('input',ui.temperatures);
  assert.equal(ui.notes.value,'');
  assert.equal(ui.summary.disabled,true);
  assert.equal(ui.export.value,'');
  assert.equal(ui.table.children.length,0);
  const other=check();table.replace(null);release();await other;
  assert.equal(ui.table.children.length,0);
  table.replace(active);
  ui.clear.fire('click');
  assert.equal(ui.check.disabled,true);
  assert.equal(ui.notes.value,'');
  assert.equal(ui.temperatures.value,'');
  table.dispose();
  assert(root.removed);
});

test('issued campaign only, project revision reset and native handle disposal',async()=>{
  const parent=new Control();
  const project={state:{project:{id:'synthetic',revision:1}}};
  const handle={}, campaign={...evidence(),accounting:{pending:0}};
  const view=mountGeneratedDiscoveryCampaign(parent,{
    save:async()=>{
      project.state.project.revision++;
      return {projectId:'synthetic',publicationAllowed:true,recordSHA256:h(8),revision:2};
    },
    changed:current=>view.projectChanged(current),
    current:()=>project, choices:async()=>[{parentId:'stub',policyId:'declared',label:'Fixture'}],
    createHost:()=>({run:async()=>handle}),
    read:key=>{assert.equal(key,handle);return campaign;}
  });
  await Promise.resolve();
  const root=parent.children[0], study=root.children[0], ui=study.registry;
  assert.equal(study.hidden,true);
  root.registry.choice.value='0';
  root.registry.run.fire('click');
  await Promise.resolve();
  assert.equal(study.hidden,false);
  assert.equal(ui.options.children.length,2);
  await ui.check.fire('click');
  assert.equal(ui.table.children.length,1);
  assert.equal(view.coverage(),null);
  await root.registry.save.fire('click');
  const recorded=view.coverage();
  assert.equal(recorded.recordSHA256,h(8));
  assert.equal(recorded.revision,2);
  assert.equal(recorded.report.points.length,3);
  assert.equal(view.coverage().report,recorded.report);
  ui.temperatures.value='345';
  assert.equal(view.coverage(),null);
  study.fire('input',ui.temperatures);
  assert.equal(view.coverage(),null);
  await ui.check.fire('click');
  assert.notEqual(recorded.report,view.coverage().report);
  project.state.project.revision++;
  view.projectChanged(project);
  assert.equal(study.hidden,true);
  assert.equal(ui.table.children.length,0);
  view.dispose();
  assert(study.removed && root.removed);
});
