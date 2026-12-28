import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,existsSync} from 'node:fs';

const contents=relative=>readFileSync(new URL('../'+relative,import.meta.url),'utf8');
const guide=contents('docs/native-evidence-discovery.md');
const reference=JSON.parse(contents('docs/native-evidence-contracts.json'));
const registry=JSON.parse(contents('packages/contracts/registry.json'));
const controls=reference.methods;
const sdk=file=>contents('packages/sdk/src/'+file);
const guardPaths=new Set(['retained-electronic-chooser-agent','retained-electronic-eligibility-agent',
  'periodic-orbital-coverage','periodic-subspace-review','periodic-transport-review','periodic-reference-freeze',
  'dftb-parameter-preflight','materials-cloud-product-inventory','molecular-levels-agent',
  'absorber-study','thermoelectric-screen','discovery-attrition-agent'].map(s=>s+'.mjs'));
const published = new Set(registry.methods.map(m=>m.name));

test('source discovery starts in the established guide and never enters the active registry',()=>{
  const root=contents('docs/native-catalogue-query.md');
  assert(root.includes('(native-evidence-discovery.md)'));
  assert(root.includes('(native-evidence-contracts.json)'));
  assert.equal(registry.methods.find(m=>m.name==='getApiReference' && m.surface==='host').availability,'unavailable');
  assert.equal(reference.registration,false);
  assert.equal(reference.dispatch,false);
  assert.equal(controls.length,16);
  assert.equal(new Set(controls.map(c=>c.method)).size,13);
  assert.equal(new Set(controls.map(c=>c.method+'|'+c.operation)).size,controls.length);
  for(const match of guide.matchAll(/\]\(([^)]+)\)/g)) {
    assert(match[1].startsWith('../') || /^[a-z0-9.-]+$/.test(match[1]));
    assert(existsSync(new URL('../docs/'+match[1],import.meta.url)),match[1]);
  }
  assert(!controls.some(c=>published.has(c.method)));
});

test('scoped first-party sources have literal method, binding, success and rejection parity',()=>{
  const found=new Set();
  for(const c of controls){
    assert.equal(c.contractStatus,'source-only');
    const [native,n]=c.native.split('#'),[agent,a]=c.serialized.split('#');
    assert(guardPaths.has(agent));
    assert(native===agent || native===agent.replace('-agent.mjs','-native.mjs'));
    assert.equal(c.sourceContract,c.method==='campaigns.discovery.attrition'?'packages/chains/src/discovery-attrition.mjs':native.startsWith('retained-')?
      'apps/headless/src/'+native.replace('-native.mjs','.ts'):'packages/sdk/src/'+native);
    const source=sdk(native),wire=sdk(agent);
    let contract=contents(c.sourceContract);
    if(c.method==='campaigns.discovery.summary') contract+='\n'+contents('packages/chains/src/discovery-attrition.mjs');
    // The retained electronic chooser validates its declared caller fields in
    // the shared data selector reached from the headless source boundary.
    if(native==='retained-electronic-chooser-native.mjs')
      contract+='\n'+contents('packages/data/src/retained-electronic-chooser.ts');
    found.add(agent);
    assert(wire.includes("'"+c.method+"'"));
    assert(guide.includes('### '+c.method));
    assert(guide.includes(c.native) && guide.includes(c.serialized));
    const symbol=n.split('.')[0];
    if(native==='discovery-attrition-native.mjs'){
      if(c.method==='campaigns.discovery.attrition'){
        assert(source.includes("export { reportDiscoveryAttrition } from '../../chains/src/discovery-attrition.mjs';"));
        assert.deepEqual(c.argumentKeys,['evidence']);
        assert.deepEqual(c.optionalArgumentKeys,['studyRows','studyPlan']);
        assert(c.optionalArgumentKeys.every(key=>contract.includes(key)));
      } else {
        assert.equal(c.method,'campaigns.discovery.summary');
        assert(source.includes('export async function exportDiscoverySummary('));
        assert.deepEqual(c.argumentKeys,['evidence']);
        assert.deepEqual(c.optionalArgumentKeys,['studyRows','studyPlan']);
        assert.match(source,/completed >= 5 && requested - completed >= 5/u);
      }
    }else assert(source.includes('function '+symbol+'(')||source.includes('export { '+symbol+' }'));
    assert(contract.includes('function '+symbol+'('));
    if(c.requiresHostInventory){
      assert.equal(n,symbol+'.inspect');
      assert.equal(a,symbol+'.dispatch');
      assert(wire.replaceAll(/\s/g,'').includes('Object.freeze({inspect,dispatch})'));
      assert(!c.argumentKeys.includes('retention'));
    }else{
      assert(wire.includes('export async function '+a+'('));
      assert(wire.includes(symbol+'('));
    }
    assert(wire.includes('protocolVersion') && wire.includes('requestId') && wire.includes('diagnostics'));
    assert(/arguments\.length\s*(?:!==|===)\s*1/.test(wire));
    assert(/ok:\s*true,\s*value/.test(wire));
    assert(/ok:\s*false,\s*error/.test(wire));
    for(const code of c.errorCodes) assert(wire.includes("'"+code+"'"),code);
    assert(c.argumentKeys.every(key=>contract.includes(key)));
    if(c.response.includes('@1'))assert(contract.includes(c.response));
    if(c.operation!==null) assert(wire.includes("operation==='"+c.operation+"'"));
  }
  assert.deepEqual(found,guardPaths);
});

test('bounded discovery example selects a unique descriptor without loading any handler',()=>{
  const find=(name,operation=null)=>controls.filter(c=>c.method===name&&c.operation===operation);
  const references=controls.filter(c=>c.operation!==null);
  assert.deepEqual(references.map(c=>c.operation),['freeze','preflight','select','select-retained']);
  assert.equal(find(references[0].method).length,0);
  assert.equal(find(references[0].method,'preflight').length,1);
  assert.equal(find(references[0].method,'select').length,1);
  for(const row of controls){
    const [item]=find(row.method,row.operation);
    assert.equal(item,row);
    assert.deepEqual(Object.keys(item.example).sort(),reference.wire.required.toSorted());
    assert.equal(item.example.protocolVersion,1);
    assert.equal(item.example.method,item.method);
    assert.equal(item.example.requestId,reference.wire.safeRequestId);
    assert.equal(item.example.arguments.length,0);
    assert.equal(item.expectedRejection,'VALIDATION_FAILED');
    assert(JSON.stringify(item.example).length<256);
  }
  for(const key of ['__proto__','constructor','../../unknown','catalogue.periodic-reference-freeze.run'])
    assert.deepEqual(find(key),[]);
});
