import test from 'node:test';
import assert from 'node:assert/strict';
import { mountAbsorberComparison } from '../apps/web/owned-workbench/absorber-comparison-view.mjs';
import { createSyntheticAbsorberComparisonEvidence } from '../apps/web/owned-workbench/absorber-comparison-example.mjs';

class Element {
  constructor(tag='div'){this.tagName=tag;this.dataset={};this.children=[];this.listeners=new Map();this.value='';this.textContent='';
    this.innerHTML='';this.hidden=false;this.disabled=false;this.removed=false;this.attributes={};}
  addEventListener(type,listener){this.listeners.set(type,listener);}
  async fire(type){return this.listeners.get(type)?.({target:this});}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;if(this.tagName==='select'&&nodes.length&&!nodes.some(node=>node.value===this.value))this.value=nodes[0].value;}
  remove(){this.removed=true;}
  querySelector(selector){return this.parts.get(selector.slice(6,-1));}
}
function harness(){const doc={createElement:tag=>new Element(tag)};const container=new Element();container.ownerDocument=doc;
  const replace=container.replaceChildren.bind(container);container.replaceChildren=(root)=>{replace(root);root.ownerDocument=doc;root.parts=new Map();
    for(const name of ['incumbent','challenger','inspect','export','status','conditions','cost-reasons','result','exported'])
      root.parts.set(name,new Element(name==='incumbent'||name==='challenger'?'select':'div'));};
  return container;}

const settle=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};

test('workbench reads host-only evidence, reports independent reasons, and exports only its current result',async()=>{
  const evidence=await createSyntheticAbsorberComparisonEvidence();
  assert.equal(evidence.illustrativeOnly,true);assert.equal(evidence.receipts.length,0);
  const container=harness(),panel=mountAbsorberComparison(container,{hostEvidence:evidence}),root=container.children[0];
  const part=name=>root.parts.get(name);
  await settle();assert.equal(part('inspect').disabled,false,part('status').textContent);
  part('incumbent').value='synthetic-synthetic-A';part('challenger').value='synthetic-synthetic-B';
  await part('inspect').fire('click');
  const result=JSON.parse(part('result').textContent);
  assert.equal(result.incumbent.binding.candidateId,'synthetic-A');
  assert.equal(result.rows[0].points[0].reason,'NO_ORDERED_APPLICATION_RECEIPT');
  assert.ok(part('conditions').children.some(node=>node.textContent==='Incumbent spectrum SHA-256: '+result.incumbent.binding.spectrumSHA256));
  assert.ok(part('conditions').children.some(node=>node.textContent==='Challenger 0 phase: synthetic-phase-B'));
  assert.match(part('cost-reasons').children[0].textContent,/NO_MATCHED_INSPECTED_FILM_LOT/);
  assert.match(part('cost-reasons').children[1].textContent,/EXACT_SLME_POWER_DENOMINATOR_NOT_BOUND/);
  await part('export').fire('click');assert.deepEqual(JSON.parse(part('exported').value).result,result);
  panel.updateHostEvidence({...evidence,receipts:[{unverified:'host-change-control'}]});
  assert.equal(part('result').textContent,'');assert.equal(part('export').disabled,true);assert.equal(part('exported').value,'');
  await settle();assert.match(part('status').textContent,/failed validation/);
  panel.updateHostEvidence(evidence);await settle();
  await part('challenger').fire('change');
  assert.equal(part('result').textContent,'');assert.equal(part('export').disabled,true);assert.equal(part('exported').value,'');
  panel.dispose();assert.equal(root.removed,true);
});

test('stale asynchronous host initialization cannot replace changed host evidence',async()=>{
  const container=harness(),valid=await createSyntheticAbsorberComparisonEvidence();
  const panel=mountAbsorberComparison(container);
  // Host updates are the only path for changing receipts; no file or request field can supply them.
  panel.updateHostEvidence(valid);
  panel.updateHostEvidence(null);
  await settle();
  const root=container.children[0];assert.match(root.parts.get('status').textContent,/No host-pinned inventory/);
  assert.equal(root.parts.get('inspect').disabled,true);
  panel.dispose();
});
