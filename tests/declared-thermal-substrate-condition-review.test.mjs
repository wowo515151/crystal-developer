import assert from 'node:assert/strict';
import test from 'node:test';
import { createSyntheticThermalSubstrateExample } from '../apps/web/owned-workbench/thermal-substrate-example.mjs';
import { screenDeclaredThermalSubstrate, reassessDeclaredThermalSubstrateConditions }
  from '../packages/chains/src/declared-thermal-substrate-service.ts';
import { screenDeclaredThermalSubstrate as sdkScreen, reassessDeclaredThermalSubstrateConditions as sdkReassess }
  from '../packages/sdk/src/declared-thermal-substrate-native.mjs';
import { dispatchDeclaredThermalSubstrateAgent } from '../packages/sdk/src/declared-thermal-substrate-agent.mjs';
import { screenThermalSubstrate, reassessThermalSubstrateConditions }
  from '../apps/headless/src/declared-thermal-substrate.mjs';
import { mountThermalSubstrateScreen } from '../apps/web/owned-workbench/thermal-substrate-screen-view.mjs';

test('retained declared selection is condition-bound across native, SDK, headless, agent and workbench callers',async()=>{
  const retained=screenDeclaredThermalSubstrate(createSyntheticThermalSubstrateExample());
  assert.equal(retained.status,'pass');
  assert.equal(retained.thermal.nominal.value,20);
  assert.equal(retained.resistance.value,0.049999999999999996);
  assert.deepEqual(await sdkScreen(retained.input),retained);
  assert.deepEqual(await screenThermalSubstrate(retained.input),retained);
  for(const [index,changes] of [
    {temperature:{value:301,unit:'K'}},
    {direction:'x'},
    {form:'powder'},
    {contribution:'lattice'}
  ].entries()) {
    const native=await reassessDeclaredThermalSubstrateConditions(retained,changes);
    const sdk=await sdkReassess(retained,changes);
    const headless=await reassessThermalSubstrateConditions(retained,changes);
    const command=JSON.parse(await dispatchDeclaredThermalSubstrateAgent(JSON.stringify({protocolVersion:1,
      requestId:'thermal-condition-'+index,method:'materials.thermalSubstrate.reassessConditions',
      arguments:[retained,changes]})));
    assert.equal(command.ok,true);
    for(const value of [native,sdk,headless,command.value]) assert.deepEqual(value,native);
    assert.equal(native.method,'declared-thermal-substrate-condition-review-v1');
    assert.equal(native.status,'unknown');
    assert.equal(native.screen.thermal.status,'unknown');
    assert.ok(native.screen.thermal.reasons.length>0);
    assert.equal(native.screen.insulation.status,'unknown');
    if(changes.direction || changes.form) assert.equal(native.screen.resistance.status,'unknown');
    if(changes.contribution) assert.ok(native.screen.thermal.reasons.includes('TOTAL_CONDUCTIVITY_REQUIRED'));
    assert.equal(native.screen.qualifications.scientificAdmission,false);
    assert.equal(native.scientificAdmission,false);
    assert.equal(native.authority,'none');
    assert.equal(native.executed,false);
    assert.deepEqual(native.changedConditions.map(row=>row.key),Object.keys(changes));
    assert.equal(native.selectionSHA256,(await sdkReassess(retained,{temperature:{value:301,unit:'K'}})).selectionSHA256);
    assert.deepEqual(native.screen.input.thermal.evidence,retained.input.thermal.evidence);
    assert.deepEqual(native.screen.input.insulation.evidence,retained.input.insulation.evidence);
  }
  const tampered=structuredClone(retained);tampered.thermal.nominal.value=999;
  await assert.rejects(reassessDeclaredThermalSubstrateConditions(tampered,{direction:'x'}),{code:'STALE_SELECTION'});
  await assert.rejects(reassessDeclaredThermalSubstrateConditions(retained,{direction:'z'}),{code:'NO_CONDITION_CHANGE'});
  await assert.rejects(reassessDeclaredThermalSubstrateConditions(retained,{energyLevel:2}),{code:'VALIDATION_FAILED'});
  await assert.rejects(reassessDeclaredThermalSubstrateConditions(retained,{subject:{kind:'specimen',id:'other'}}),{code:'VALIDATION_FAILED'});
  await assert.rejects(reassessDeclaredThermalSubstrateConditions(retained,{direction:'x'},AbortSignal.abort()),{code:'CANCELLED'});
});

test('workbench keeps a screened selection for an explicit changed-condition review and clears stale selections',async()=>{
  class Element {
    value='';textContent='';disabled=false;listeners=new Map();dataset={};
    addEventListener(type,handler){this.listeners.set(type,handler);}
    async fire(type){return this.listeners.get(type)?.();}
    remove(){}
  }
  class Root extends Element {
    elements=new Map();
    constructor(){super();for(const key of ['request','changes','example','estimate','reassess','cancel','status','result'])
      this.elements.set(key,new Element());}
    querySelector(selector){return this.elements.get(selector.slice(6,-1));}
  }
  const root=new Root(),container={ownerDocument:{createElement:()=>root},replaceChildren(value){assert.equal(value,root);}};
  const view=mountThermalSubstrateScreen(container);
  await root.querySelector('[data-example]').fire('click');
  await root.querySelector('[data-estimate]').fire('click');
  const initial=JSON.parse(root.querySelector('[data-result]').textContent);
  assert.equal(initial.status,'pass');
  root.querySelector('[data-changes]').value='{"direction":"x"}';
  await root.querySelector('[data-changes]').fire('input');
  await root.querySelector('[data-reassess]').fire('click');
  const changed=JSON.parse(root.querySelector('[data-result]').textContent);
  assert.equal(changed.status,'unknown');
  assert.equal(changed.screen.thermal.status,'unknown');
  assert.match(root.querySelector('[data-status]').textContent,/unsupported/);
  root.querySelector('[data-request]').value='{}';
  await root.querySelector('[data-request]').fire('input');
  await root.querySelector('[data-reassess]').fire('click');
  assert.match(root.querySelector('[data-status]').textContent,/unavailable/);
  view.dispose();
});
