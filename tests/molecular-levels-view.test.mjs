import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mountMolecularLevels } from '../apps/web/owned-workbench/molecular-levels-view.mjs';
import { inspectMolecularLevels } from '../packages/sdk/src/molecular-levels-native.mjs';
import { sha256Text } from '../packages/chains/src/sha256.ts';

// No browser, captured service, operator or workbench bootstrap. Only inert text nodes.
function panel() {
  function element(){
    const handlers=new Map();
    return { value:'', textContent:'', hidden:true, children:[],
      append(child){this.children.push(child)},
      replaceChildren(...nodes){this.children=nodes},
      addEventListener(type,fn){handlers.set(type,fn)},
      click(){return handlers.get('click')()},
      input(value){this.value=value;handlers.get('input')()} };
  }
  const fields=Object.fromEntries(['current','status','inspect','cancel','clear','selection','report','example',
    'context','summary','rows','identity','output'].map(name=>[name,element()]));
  const host={ownerDocument:{createElement:element,createDocumentFragment:element},
    querySelector:selector=>fields[selector.split('"')[1]]};
  const record={id:'33',data:'local inert record'};
  let selected={cid:'33',record}, wait=null;
  const controller=mountMolecularLevels(host,()=>selected,async item=>{
    if(wait) await wait;
    return {record:{cid:item.id,sdf:item.data,sha256:await sha256Text(item.data)},
      geometry:{siteLabels:['H1','H2'],coordinatesAngstrom:[[0,0,0],[0,0,1.2]]}};
  });
  const lines=()=>fields.rows.children[0]?.children.map(row=>row.children.map(cell=>cell.textContent)) ?? [];
  fields.example.click();
  return { ...fields, controller, lines, switchTo(value){selected=value}, delay(value){wait=value} };
}

test('authored data uses the exact SDK result, with no authority-bearing text',async()=>{
  const p=panel();
  await p.inspect.click();
  const value=await inspectMolecularLevels({selection:JSON.parse(p.selection.value),report:JSON.parse(p.report.value)});
  assert.equal(p.output.hidden,false);assert.equal(p.lines().length,2);
  assert.ok(p.identity.textContent.includes(value.selectionSHA256) && p.identity.textContent.includes(value.reportSHA256));
  assert.match(p.context.textContent,/eV/);
  assert.deepEqual(p.lines().map(row=>row[2]),['-2','1']);
  const report=JSON.parse(p.report.value);
  report.levels[0].sourceOccupations=[1.5,null];
  report.sourceEnergyReference=null;
  p.report.input(JSON.stringify(report));
  assert.ok(p.output.hidden && !p.identity.textContent);
  await p.inspect.click();
  assert.match(p.lines()[0][5],/partially/);
  assert.match(p.lines()[1][5],/unknown|unresolved/);
  assert.match(p.summary.textContent,/withheld/);
  assert.match(p.summary.textContent,/occupations/i);
});
test('retained geometry binds the source bytes and rejects simultaneous edits to report and selection',async()=>{
  const p=panel(),sample=JSON.parse(p.selection.value);
  const originalReport=p.report.value;
  await p.current.click();
  const chosen=JSON.parse(p.selection.value);
  assert.equal(chosen.recordId,'pubchem:33');
  assert.equal(chosen.recordSHA256,await sha256Text('local inert record'));
  assert.equal(chosen.atoms[1].position[2],1.2);
  assert.equal(p.report.value,originalReport);
  assert.equal(chosen.charge,null);
  const selection={...sample,...chosen,charge:0,multiplicity:1,method:'fixture',basis:'fixture',
    runtime:{...sample.runtime,id:'local'}};
  const report=JSON.parse(p.report.value);
  function bind(s){
    report.selection=s;
    p.selection.input(JSON.stringify(s));p.report.input(JSON.stringify(report));
  }
  bind(selection);await p.inspect.click();assert.equal(p.output.hidden,false);
  for(const change of [s=>s.atoms[0].position[0]=1,s=>s.atoms.reverse(),s=>s.origin='authored',
    s=>s.coordinateUnits='bohr',s=>s.recordId='other',s=>s.recordSHA256='f'.repeat(64)]){
    const changed=structuredClone(selection);change(changed);bind(changed);await p.inspect.click();
    assert.ok(p.output.hidden && !p.lines().length);
  }
  bind(selection);p.switchTo({cid:'33',record:{id:'33',data:'local inert record'}});
  await p.inspect.click();assert.ok(p.output.hidden);
  p.controller.selectionChanged();
  assert.equal(p.selection.value,'');
});
test('open-shell and degenerate markers never become unique frontier labels',async()=>{
  const p=panel(),report=JSON.parse(p.report.value);
  report.levels[0].energies=[0,0];p.report.input(JSON.stringify(report));await p.inspect.click();
  assert.match(p.summary.textContent,/tied|degenerate/i);
  report.selection.multiplicity=3;
  p.selection.input(JSON.stringify(report.selection));p.report.input(JSON.stringify(report));await p.inspect.click();
  assert.match(p.summary.textContent,/open shell/i);
  assert.match(p.summary.textContent,/withheld/);
});
test('abort, clear, CID switch, both editor changes and supersession own publication',async()=>{
  for(const stop of [p=>p.cancel.click(),p=>p.clear.click(),p=>p.controller.selectionChanged(),
    p=>p.selection.input('{}'),p=>p.report.input('{}'),p=>p.example.click()]){
    const p=panel(),pending=p.inspect.click();
    stop(p);await pending;
    assert.equal(p.output.hidden,true);assert.deepEqual(p.lines(),[]);assert.equal(p.cancel.disabled,true);
  }
  const p=panel(),gate=Promise.withResolvers();
  p.delay(gate.promise);
  const pending=p.current.click();p.clear.click();gate.resolve();await pending;
  assert.equal(p.selection.value,'');assert.equal(p.report.value,'');assert.equal(p.output.hidden,true);
  p.example.click();const old=p.inspect.click();p.report.input('{');await p.inspect.click();const rejected=p.status.textContent;
  await old;assert.equal(p.status.textContent,rejected);assert.ok(p.output.hidden);
});
test('owned entry retains the existing CID reader and only text-based display controls',async()=>{
  const read=name=>readFile(new URL('../apps/web/owned-workbench/'+name,import.meta.url),'utf8');
  const [entry,html,view]=await Promise.all(['entry.mjs','index.html','molecular-levels-view.mjs'].map(read));
  assert.match(entry,/retainedMolecule\?\.id === cid/);
  assert.match(entry,/await prepareWorkbenchChainACapture\(result\);\s*return \{ record, geometry: await projectPubChemCapture\(record\)/);
  assert.match(entry,/function clearChainASelection\(\) \{\s*molecularLevels.selectionChanged\(\)/);
  for(const control of ['current','inspect','cancel','clear','selection','report','output','identity','rows','context','summary','example','status'])
    assert.equal(html.split('data-levels="'+control+'"').length,2);
  assert.doesNotMatch(view,/innerHTML|fetch\(|XMLHttpRequest|localStorage|\.solve\(|import\(/);
});
