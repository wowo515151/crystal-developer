import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planMolecularCompatibility, retainedMolecularSample } from '../packages/sdk/src/molecular-compatibility.mjs';

import { dispatchMolecularCompatibilityAgent } from '../packages/sdk/src/molecular-compatibility-agent.mjs';

const inventoryPath='tests/fixtures/molecular-selection-cohorts.json';
const queryPath='.runtime/pubchem-name-discovery-final-20261226-v3/receipt.json';
const inventoryDigest='bd89b69ee2473b01d1d279f81872e967ad4f669e28f59b3d3382514adfb9d4f3';
const queryDigest='68797fd0585706cd568ff24d7d14338947ac4aa0275799ae4eb83f7e58bc9e7e';

function pinned(path,expected) {
  const bytes=readFileSync(new URL(path,import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),expected);
  return bytes.toString('utf8');
}

function pinnedProjectRuntime(path,expected) {
  let directory=resolve(dirname(fileURLToPath(import.meta.url)),'..');
  while(true) {
    const candidate=resolve(directory,'..',path);
    if(existsSync(candidate)) {
      const bytes=readFileSync(candidate);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),expected);
      return bytes.toString('utf8');
    }
    const parent=dirname(directory);
    if(parent===directory) break;
    directory=parent;
  }
  throw new Error('Pinned PubChem runtime receipt is unavailable.');
}

async function compare(receiptText,direction,selectors) {
  const key=direction==='record-first'?'recordCid':'methodId';
  const requests=selectors.map((selector,index)=>({requestId:'position-'+(index+1),[key]:selector}));
  const plan=await planMolecularCompatibility(receiptText,{direction,requests});
  const command={protocolVersion:1,requestId:'query-coverage',method:'molecular.compatibility.inspect',
    arguments:[{receiptText,direction,requests}]};
  const wire=JSON.stringify(command);
  const agent=JSON.parse(await dispatchMolecularCompatibilityAgent(wire));
  assert.equal(agent.requestId,command.requestId);
  assert.equal(agent.ok,true);
  assert.deepEqual(agent.value,plan);
  const entry=fileURLToPath(new URL('../apps/headless/commands/molecular-compatibility.mjs',import.meta.url));
  const child=spawnSync(process.execPath,[entry,'inspect'],{input:wire,encoding:'utf8',
    windowsHide:true,timeout:8000,env:{SystemRoot:process.env.SystemRoot,NODE_OPTIONS:'',NODE_PATH:''}});
  assert.equal(child.status,0);
  const response=JSON.parse(child.stdout);
  assert.deepEqual(response,agent);
  return plan;
}

function methodCounts(rows,methodId) {
  const firstFailures={};
  let inspected=0,eligible=0;
  for(const row of rows){
    if(!row.followedUp) continue;
    const failure=row.methodFailures[methodId];
    inspected++;
    if(failure===null) eligible++;
    else firstFailures[failure]=(firstFailures[failure]??0)+1;
  }
  return {methodId,inspected,eligible,firstFailures};
}

function totals(rows,methods) {
  const count=predicate=>rows.filter(predicate).length;
  const firstFailures={};
  for(const row of rows) firstFailures[row.firstFailure]=(firstFailures[row.firstFailure]??0)+1;
  return {requested:rows.length,searched:count(row=>row.searched),candidates:count(row=>row.candidate),
    followedUp:count(row=>row.followedUp),dimension2:count(row=>row.dimension===2),
    dimension3:count(row=>row.dimension===3),cidMatched:count(row=>row.cidMatched),
    parsedHere:count(row=>row.parsedHere),permitted:count(row=>row.permitted),
    methodEligible:count(row=>row.methodEligible),attempted:count(row=>row.attempted),
    completed:count(row=>row.completed),independentlyChecked:0,firstFailures,byMethod:methods.map(id=>methodCounts(rows,id))};
}

export async function molecularQueryCoverage(){
  const fixture=JSON.parse(pinned('../'+inventoryPath,inventoryDigest));
  const prior=JSON.parse(pinnedProjectRuntime(queryPath,queryDigest));
  const receiptText=pinnedProjectRuntime(retainedMolecularSample.path,retainedMolecularSample.sha256);
  const {cohort}=JSON.parse(receiptText);
  const {discovery}=prior;
  assert.equal(prior.custody.sourcePathPins['.source/'+inventoryPath],inventoryDigest);
  assert.equal(cohort.priorReceipt.sha256,queryDigest);
  assert.equal(cohort.priorReceipt.sourceCommit,prior.commit.sha);
  assert.equal(cohort.priorReceipt.runId,prior.run.id);
  assert.equal(discovery.heldOutGroupQueried,false);
  assert.equal(discovery.automaticSelection,false);
  assert.equal(fixture.queryGroups.length,2);
  const [discovered,held]=fixture.queryGroups;
  assert.equal(discovery.rows.length,discovered.queries.length);
  assert.equal(held.queries.length,16);
  const evidence=new Map(cohort.records.map(item=>[item.priorPosition,item]));
  assert.equal(evidence.size,cohort.records.length);
  // A returned CID may have no structure summary. Exercise that exact
  // selector instead of dropping the position or substituting a different CID.
  const candidates=discovery.rows.flatMap(row=>row.cids);
  const plan=await compare(receiptText,'record-first',candidates);
  const methods=plan.methods.map(method=>method.id);
  const planned=plan.rows;
  const reverse=(await compare(receiptText,'method-first',methods)).rows;
  const byCid=new Map(planned.map(row=>[row.selector,row]));
  assert.equal(byCid.size,candidates.length);
  assert.equal(planned.length,candidates.length);
  const inspected=new Map(planned.map((row,index)=>{
    assert.equal(row.selector,candidates[index]);
    return [row.selector,index+1];
  }));
  const retainedCount=planned.filter(row=>row.retrieved).length;
  assert.equal(retainedCount,cohort.records.length);
  for(const method of reverse) assert.equal(method.records.length,retainedCount);

  function position(query,index,searched){
    const number=index+1;
    const hit=searched?discovery.rows[index]:null;
    const item=searched?evidence.get(number):null;
    if(hit){
      assert.equal(hit.position,number);
      assert.equal(hit.outcome,hit.cids.length===1?'single-candidate':'absent');
      assert.ok(hit.cids.length<=1);
    }
    const selector=hit?.cids[0];
    const row=selector ? byCid.get(selector) : null;
    if(selector && !item){
      assert.equal(row.retrieved,false);
      assert.equal(row.disposition,'unavailable');
      assert.equal(row.firstFailure,'SOURCE_RECORD_UNAVAILABLE');
      assert.deepEqual(row.methods.map(pair=>pair.methodId),methods);
      assert.ok(row.methods.every(pair=>pair.firstFailure===row.firstFailure));
      for(const method of reverse) assert.equal(method.records.some(pair=>pair.recordCid===selector),false);
    }
    if(item){
      assert.equal(item.queryClass,query.challengeTag);
      assert.deepEqual(hit.cids,[item.cid]);
      assert.ok(row.retrieved && row.identity==='matched' && item.identityMatched);
      assert.equal(row.dimension,item.sdf.dimension);
      assert.ok(row.firstFailure);
      for(const [i,id] of methods.entries()){
        const forward=row.methods.find(pair=>pair.methodId===id);
        const inverse=reverse[i].records.find(pair=>pair.recordCid===item.cid);
        assert.equal(reverse[i].selector,id);
        assert.equal(inverse.firstFailure,forward.firstFailure);
      }
      evidence.delete(number);
    }
    const firstFailure=!searched?'QUERY_HELD_OUT':!hit.cids.length?'NO_CANDIDATE':
      !item?'NO_RETAINED_FOLLOWUP':row.firstFailure;
    const inspection=row ? {position:inspected.get(selector),disposition:row.disposition,
      firstFailure:row.firstFailure} : null;
    const methodFailures=item ? Object.fromEntries(row.methods.map(pair=>[pair.methodId,pair.firstFailure])) : null;
    return {position:number,inspection,methodFailures,challengeTag:query.challengeTag,searched,candidate:Boolean(hit?.cids.length),
      followedUp:Boolean(item),dimension:row?.dimension??null,cidMatched:row?.identity==='matched',
      parsedHere:row?.parsed??false,permitted:row?.permitted??false,methodEligible:row?.eligible??false,
      attempted:row?.attempted??false,completed:row?.completed??false,firstFailure};
  }
  const groups=fixture.queryGroups.map(group=>{
    const rows=group.queries.map((query,index)=>position(query,index,group===discovered));
    const classes=[...new Set(rows.map(row=>row.challengeTag))].map(tag=>({
      challengeTag:tag,...totals(rows.filter(row=>row.challengeTag===tag),methods)
    }));
    return {id:group.id,rows,classes,counts:totals(rows,methods)};
  });
  assert.equal(evidence.size,0);
  return {schema:'molecular-query-coverage@2',inventoryDigest,queryDigest,structureDigest:retainedMolecularSample.sha256,
    discoveryCommit:prior.commit.sha,structureCommit:retainedMolecularSample.sourceCommit,
    distinctCandidates:new Set(discovery.rows.flatMap(row=>row.cids)).size,distinctFollowups:retainedCount,
    compatibility:{interfaces:['sdk','serialized-agent','headless-agent'],directions:['record-first','method-first'],
      methods,recordSelectors:candidates.length,unavailableSelectors:candidates.length-retainedCount,
      distinctPairs:methods.length*retainedCount,parity:true},
    groups,execution:'not-run',authority:'none',
    limits:['Tags describe query intent only. CID agreement does not certify stereochemistry, spin or atom mapping.',
      'The provider search and structure followup are retained observations. The compatibility reader checked every returned CID. Only retained records have evidence for method comparisons.',
      'Dimensions come from the retained receipt. No structure body was re-parsed and no provider was contacted.']};
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    if(process.argv.length!==2) throw Error();
    process.stdout.write(JSON.stringify(await molecularQueryCoverage(),null,2)+'\n');
  }catch{
    process.stderr.write('Molecular query evidence unavailable.\n');
    process.exitCode=1;
  }
}
