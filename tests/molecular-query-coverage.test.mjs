import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { molecularQueryCoverage } from '../scripts/report-molecular-query-coverage.mjs';

test('retained evidence preserves partial discovery, skipped candidates and every reserved position',async()=>{
  const report=await molecularQueryCoverage();
  const [discovery,holdout]=report.groups;
  assert.equal(report.distinctCandidates,15);
  assert.equal(report.distinctFollowups,8);
  assert.equal(report.compatibility.distinctPairs,16);
  assert.equal(report.compatibility.parity,true);
  assert.deepEqual(report.compatibility.interfaces,['sdk','serialized-agent','headless-agent']);
  assert.equal(report.compatibility.recordSelectors,15);
  assert.equal(report.compatibility.unavailableSelectors,7);
  assert.deepEqual(discovery.rows.flatMap(row=>row.inspection?[row.inspection.position]:[]),
    Array.from({length:15},(_,i)=>i+1));
  assert.ok(holdout.rows.every(row=>row.inspection===null));
  for(const row of discovery.rows){
    if(!row.candidate) assert.equal(row.inspection,null);
    else if(!row.followedUp){
      assert.equal(row.inspection.firstFailure,'SOURCE_RECORD_UNAVAILABLE');
      assert.equal(row.inspection.disposition,'unavailable');
      assert.equal(row.methodFailures,null);
      assert.equal(row.firstFailure,'NO_RETAINED_FOLLOWUP');
    }else{
      assert.equal(row.inspection.firstFailure,row.firstFailure);
      assert.equal(row.inspection.disposition,'ineligible');
    }
  }
  assert.deepEqual(discovery.rows.filter(row=>row.followedUp).map(row=>row.position),[1,2,3,4,5,6,8,10]);
  assert.equal(discovery.rows[13].firstFailure,'NO_CANDIDATE');
  assert.equal(discovery.rows[6].firstFailure,'NO_RETAINED_FOLLOWUP');
  assert.equal(discovery.rows[9].dimension,2);
  assert.equal(discovery.counts.dimension3,7);
  assert.equal(discovery.counts.cidMatched,8);
  assert.equal(discovery.counts.parsedHere,0);
  assert.deepEqual(discovery.counts.firstFailures,{
    SOURCE_RIGHTS_UNASSESSED:8,NO_RETAINED_FOLLOWUP:7,NO_CANDIDATE:1
  });
  assert.equal(holdout.counts.searched,0);
  assert.deepEqual(holdout.counts.firstFailures,{QUERY_HELD_OUT:16});
  for(const group of report.groups){
    assert.deepEqual(group.rows.map(row=>row.position),Array.from({length:16},(_,i)=>i+1));
    for(const key of ['requested','searched','candidates','followedUp','dimension2','dimension3','cidMatched',
      'permitted','methodEligible','attempted','completed','independentlyChecked']){
      assert.equal(group.classes.reduce((sum,item)=>sum+item[key],0),group.counts[key]);
    }
    for(const bucket of [group.counts,...group.classes]){
      assert.deepEqual(bucket.byMethod.map(item=>item.methodId),report.compatibility.methods);
      for(const method of bucket.byMethod){
        assert.equal(method.inspected,bucket.followedUp);
        assert.equal(method.eligible,0);
        assert.deepEqual(method.firstFailures,bucket.followedUp ? {SOURCE_RIGHTS_UNASSESSED:bucket.followedUp} : {});
      }
    }
    assert.equal(group.counts.attempted,0);
    assert.equal(group.counts.completed,0);
    assert.equal(group.counts.permitted,0);
    assert.equal(group.counts.methodEligible,0);
    assert.equal(group.classes.reduce((sum,item)=>sum+Object.values(item.firstFailures).reduce((a,b)=>a+b,0),0),16);
  }
  const charged=discovery.classes.find(row=>row.challengeTag==='charged');
  assert.equal(charged.candidates,2);
  assert.equal(charged.followedUp,1);
});

test('offline command omits submitted names and row-level provider identifiers',()=>{
  const command=fileURLToPath(new URL('../scripts/report-molecular-query-coverage.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[command],{encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stdout,/cyclobutane|acetate ion|recordCid|retrievalUrl|https?:|SMILES/);
  assert.equal(JSON.parse(result.stdout).groups.length,2);
  const invalid=spawnSync(process.execPath,[command,'--live'],{encoding:'utf8',timeout:4000});
  assert.equal(invalid.status,1);
  assert.equal(invalid.stdout,'');
});
