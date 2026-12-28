import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { mountDFTBReviewPanel } from '../apps/web/owned-workbench/dftb-review-panel.mjs';
import { inspectDFTBParameterCoverage, dispatchDFTBParameterCoverageAgent }
  from '../packages/sdk/src/dftb-parameter-preflight.mjs';

const syntheticHash=n=>n.toString(16).padStart(64,'0');
const elements=['Cl','N','Li','P','Fe','Si','H','C','O','Al','S','F','B','Mg','Na','Ti'];
function fixture(symbols=elements) {
  const sites=symbols.map((element,i)=>({siteId:'centre-'+i,element}));
  const request={structureId:'synthetic-only',structureSHA256:syntheticHash(1),sites,
    selectedSiteIds:sites.map(x=>x.siteId),purpose:'local-review',
    boundary:'periodic-3d',level:'scc',charge:0,spin:'unpolarized',
    outputs:['total-energy','band-energies','forces']};
  const claim={familyId:'fixture-parameter-study',release:'draft-2',manifestSHA256:syntheticHash(2)};
  const release={...claim,
    provenance:{recordId:'synthetic-metadata',recordSHA256:syntheticHash(3)},
    rights:{licenseId:'fixture-claim',evidenceSHA256:syntheticHash(4),permittedUses:['local-review']},
    profiles:[{boundary:request.boundary,level:request.level,charge:request.charge,spin:request.spin,
      outputs:[...request.outputs],validationSHA256:syntheticHash(5)}],
    elements:symbols.map((element,i)=>({...claim,element,fileSHA256:syntheticHash(10+i),
      terms:['orbital-basis','onsite','hubbard']})),
    pairs:symbols.flatMap((from,i)=>symbols.map((to,j)=>({...claim,from,to,fileSHA256:syntheticHash(100+i*symbols.length+j),
      terms:['hamiltonian','overlap','repulsion','force-derivatives']})))
  };
  return {lookup:{by:'structure',structureId:request.structureId},selections:[request],releases:[release]};
}
function methodFirst(input) {
  const {familyId,release,manifestSHA256}=input.releases[0];
  return {...input,lookup:{by:'release',familyId,release,manifestSHA256}};
}

const fields=['source','direction','choice','structures','releases','run','cancel','status','report','identity','index','clear'];
const field=()=>({value:'',disabled:false,textContent:'',children:[],events:new Map(),
  ownerDocument:{createElement(type){assert.equal(type,'option');return {};}},
  addEventListener(key,fn){this.events.set(key,fn);},
  fire(key='click'){return this.events.get(key)?.();},
  append(item){this.children.push(item);},
  replaceChildren(){this.children=[];this.value='';}});
function harness(inspect) {
  const c=Object.fromEntries(fields.map(name=>[name,field()]));
  c.source.value='supplied';
  c.direction.value='structure';
  const input=fixture(['Cl','Mg','I']);
  const request=input.selections[0];
  let basis={structure:{id:request.structureId,periodic:[true,true,true],sites:request.sites.map(site=>({
    id:site.siteId,species:[{element:site.element,occupancy:1}]
  }))},structureSHA256:request.structureSHA256,pack:{manifestSHA256:syntheticHash(6)},projectRevision:7};
  const view=mountDFTBReviewPanel(part=>{
    const widget=c[part.replace(/^dftb-/,'')];
    assert.ok(widget,part);
    return widget;
  },()=>basis,inspect);
  function supply(data=input) {
    const {level,spin,charge,purpose,outputs}=data.selections[0];
    c.structures.value=JSON.stringify(c.source.value==='retained'?{level,spin,charge,purpose,outputs}:data.selections);
    c.releases.value=JSON.stringify(data.releases);
    c.index.fire();
  }
  return {input,c,basis,view,supply,release:()=>{basis=undefined;}};
}

test('review both directions with native and wire parity, keeping each missing pair and output condition',async()=>{
  const {c,view,supply}=harness();
  const x=fixture();
  x.releases[0].pairs=x.releases[0].pairs.filter(p=>p.from!==p.to && !(p.from==='Si'&&p.to==='Cl'));
  const m=x.releases[0];
  m.provenance=null;
  m.rights=null;
  m.profiles[0].validationSHA256=null;
  m.pairs[0].terms=['hamiltonian'];
  const expected=await inspectDFTBParameterCoverage(x),row=expected.results[0].rows[0];
  let prior;
  for(const direction of ['structure','release']){
    c.direction.value=direction;c.direction.fire('change');
    supply(x);
    assert.equal(c.choice.children.length,1);
    assert.equal(c.run.disabled,false);
    await c.run.fire();
    const body=c.report.textContent;
    assert.ok(body.includes(expected.results[0].requestSHA256),c.status.textContent);
    assert.ok(body.includes(row.declarationSHA256));
    assert.ok(body.includes('256'));
    assert.equal(row.missingPairs.length,17);
    for(const item of [...row.missingPairs,...row.evidenceIssues,...row.outputReview.flatMap(o=>o.reasons)])
      assert.ok(body.includes(item),item);
    assert.ok(body.includes(row.missingPairTerms[0].join(': ')));
    assert.match(body,/rights verified: false/);
    assert.match(body,/runtime available: false/);
    assert.match(body,/execution available: false/);
    assert.match(body,/solver executed: false/);
    assert.match(body,/All declared sites selected: true/);
    if(prior) assert.equal(body,prior);
    prior=body;
    const reply=JSON.parse(await dispatchDFTBParameterCoverageAgent(JSON.stringify({
      protocolVersion:1,requestId:'route',method:'catalogue.dftb-parameter-preflight',
      arguments:[direction==='structure'?x:methodFirst(x)]})));
    assert.deepEqual(reply.value,expected);
  }
  view.dispose();
});

test('binds exact cell ID, digest and all occupied sites and rejects identity substitution',async()=>{
  const {c,basis,supply,view,release,input}=harness();
  c.source.value='retained';c.source.fire('change');supply();
  await c.run.fire();
  // The recorded request digest is property-order sensitive. Rebuild the intended bound envelope.
  const context=JSON.parse(c.structures.value);
  const {structureId,structureSHA256,boundary,sites,selectedSiteIds}=input.selections[0];
  const expected=await inspectDFTBParameterCoverage({...input,selections:[
    {...context,structureId,structureSHA256,boundary,sites,selectedSiteIds}
  ]});
  assert.ok(c.identity.textContent.includes(basis.pack.manifestSHA256));
  assert.ok(c.report.textContent.includes(expected.results[0].requestSHA256),c.status.textContent);
  assert.ok(c.report.textContent.includes(expected.results[0].rows[0].parameterCompatibility));
  c.structures.value=JSON.stringify({...JSON.parse(c.structures.value),structureId:'substitution'});
  c.index.fire();
  assert.equal(c.run.disabled,true);
  assert.ok(c.status.textContent.includes('INVALID_CONTEXT'));
  basis.structure.sites[0].species[0].occupancy=0.5;supply();
  assert.ok(c.status.textContent.includes('AMBIGUOUS_SITE'));
  basis.structure.sites[0].species[0].occupancy=1;basis.structure.periodic[0]=false;supply();
  assert.ok(c.status.textContent.includes('STALE_BINDING'));
  release();supply();
  assert.ok(c.status.textContent.includes('STALE_BINDING'));
  view.dispose();
});

test('lists all supplied rows on either search axis and clears reports after edits',async()=>{
  const {c,input,supply,view}=harness();
  input.selections.push({...structuredClone(input.selections[0]),structureId:'another',structureSHA256:syntheticHash(99)});
  const other=structuredClone(input.releases[0]);
  other.release='additional';
  other.manifestSHA256=syntheticHash(98);
  input.releases.push(other);
  supply();
  assert.equal(c.choice.children.length,2);
  c.choice.value='1';c.choice.fire('change');
  await c.run.fire();
  assert.ok(c.report.textContent.includes('another'));
  assert.ok(c.report.textContent.includes('additional'));
  assert.ok(c.report.textContent.includes('cross-family-or-release-members'));
  c.direction.value='release';c.direction.fire('input');
  assert.equal(c.report.textContent,'');
  assert.equal(c.run.disabled,true);
  supply();await c.run.fire();
  assert.ok(c.report.textContent.includes('another'));
  assert.ok(c.report.textContent.includes('synthetic-only'));
  c.releases.fire('input');
  assert.equal(c.report.textContent,'');
  assert.equal(c.choice.children.length,0);
  c.source.value='retained';c.source.fire('change');
  assert.equal(c.releases.value,'');
  assert.equal(c.structures.value,'');
  view.dispose();
});

test('fails closed for oversized, ambiguous and malformed declarations without echoing untrusted markup',async()=>{
  const {c,view,input,supply}=harness();
  c.structures.value='<img src=x onerror=bad>';c.releases.value='[]';c.index.fire();
  assert.equal(c.report.textContent,'');
  assert.doesNotMatch(c.status.textContent,/onerror|bad/);
  c.structures.value='é'.repeat(530000);c.index.fire();
  assert.match(c.status.textContent,/RESOURCE_LIMIT/);
  const twice=structuredClone(input);
  twice.selections.push(twice.selections[0]);supply(twice);
  assert.equal(c.choice.children.length,0);
  input.releases[0].profiles[0].child='<script>blocked</script>';supply();await c.run.fire();
  assert.equal(c.report.textContent,'');
  assert.doesNotMatch(c.status.textContent,/script|blocked/);
  const empty=fixture(['Ar']);empty.releases=[];supply(empty);await c.run.fire();
  assert.ok(c.report.textContent.includes('No supplied release'));
  c.direction.value='release';c.direction.fire('change');supply(empty);
  assert.ok(c.status.textContent.includes('EMPTY_RELEASE_LIST'));
  view.dispose();
});

test('never renders a late response for changed bytes, identity, pack, project or species',async()=>{
  for(const mutate of [({c})=>{c.releases.value+=' ';},({c})=>{c.choice.value='9';},
    ({basis})=>{basis.projectRevision++;},({basis})=>{basis.structure.sites[0].species[0].element='Fe';},
    ({basis})=>{basis.pack.manifestSHA256=syntheticHash(9);},({basis})=>{basis.structureSHA256=syntheticHash(88);},
    ({release})=>release()]){
    let done;
    const h=harness(req=>{const result=inspectDFTBParameterCoverage(req);return new Promise(resolve=>{done=()=>resolve(result);});});
    const {c,view,supply}=h;
    c.source.value='retained';c.source.fire('change');supply();
    const work=c.run.fire();
    assert.equal(typeof done,'function');
    mutate(h);done();await work;
    assert.equal(c.report.textContent,'');
    assert.ok(c.run.disabled);
    view.dispose();
  }
});

test('cancel, clear, edits, project replacement and close revoke pending results',async()=>{
  for(const change of ['cancel','clear','edit','project','dispose']){
    let finish,signal;
    const {c,view,supply}=harness((request,s)=>{
      signal=s;
      return new Promise(resolve=>{finish=()=>resolve({results:[{structureId:'late'}]});});
    });
    supply();
    const work=c.run.fire();
    assert.equal(c.cancel.disabled,false);
    if(change==='edit') c.structures.fire('input');
    else if(change==='project') view.scopeChanged();
    else if(change==='dispose') view.dispose();
    else c[change].fire();
    assert.ok(signal.aborted);
    finish();await work;
    assert.equal(c.report.textContent,'');
    if(['clear','project','dispose'].includes(change)){
      assert.equal(c.structures.value,'');
      assert.equal(c.releases.value,'');
      assert.equal(c.run.disabled,true);
    }
  }
});

test('a superseded request can never replace a fresh review after controls are re-enabled',async()=>{
  let complete,signal;
  const h=harness((req,abort)=>{
    if (complete) return inspectDFTBParameterCoverage(req,abort);
    signal=abort;
    return new Promise(resolve=>{complete=()=>resolve({results:[],methodId:'superseded'});});
  });
  h.supply();
  const pending=h.c.run.fire();
  h.c.structures.fire('input');
  assert.ok(signal.aborted);
  h.supply();
  await h.c.run.fire();
  const accepted=h.c.report.textContent;
  assert.ok(accepted.includes('synthetic-only'));
  complete();
  await pending;
  assert.equal(h.c.report.textContent,accepted);
  assert.equal(h.c.run.disabled,false);
  assert.equal(h.c.cancel.disabled,true);
  h.view.dispose();
});

test('retained host connects each field and manifest route and keeps rendering text-only',()=>{
  const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8'), base='apps/web/owned-workbench/';
  const markup=read(base+'index.html'),host=read(base+'retained-plane-view.mjs'),panel=read(base+'dftb-review-panel.mjs');
  for(const part of fields) assert.equal(markup.split('data-part="dftb-'+part+'"').length,2,part);
  assert.ok(host.includes('mountDFTBReviewPanel(el, activeBasis, undefined, loadPinnedDFTBCohort)'));
  assert.ok(host.includes('dftbReview.scopeChanged()'));
  assert.ok(host.includes('dftbReview.dispose()'));
  assert.ok(host.includes('dftbReview.sync()'));
  assert.doesNotMatch(panel,/innerHTML|outerHTML|fetch\s*\(|localStorage|new Worker|WebSocket|XMLHttpRequest/);
  assert.ok(panel.includes('inspectDFTBParameterCoverage'));
  const pinned=JSON.parse(read('scripts/owned-workbench-manifest.json'));
  for(const p of [base+'retained-plane-view.mjs',base+'dftb-review-panel.mjs','packages/sdk/src/dftb-parameter-preflight.mjs',
    'packages/sdk/src/dftb-retained-compatibility.mjs','packages/contracts/schemas/v1/Element.schema.json'])
    assert.equal(pinned.modules.filter(m=>m.path===p).length,1,p);
});
