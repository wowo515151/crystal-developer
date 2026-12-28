import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Read only the structure member of the same curated snapshot. Never resolve
// a filename or a remote source supplied by a record.
const shard='structures/structures_000_bb9b5e88b383c3fc.json';
const digest='bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1';
const version='v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955';

function structureIndex(pack) {
  assert.equal(pack.version,version);
  const bytes=readFileSync(new URL('../apps/web/public/data-packs/packs/real_'+version+'/'+shard,import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
  const records=JSON.parse(bytes.toString('utf8'));
  const index=new Map(records.map(record=>[record.id,record]));
  assert.equal(index.size,records.length);
  return index;
}

// The record-first path accepts supplied data even without a listed method.
// A method-first miss blocks exact selection before the supplied-input stage.
function firstFailure(row,mode,route) {
  const answer=row.results[mode][route];
  assert.equal(answer.inputReady,false);
  assert.equal(answer.archiveOpened,false);
  assert.equal(answer.orbitalEvidenceVerified,false);
  assert.equal(answer.modelAdmissionCount,0);
  assert.match(answer.firstMissing,/calculation-bound band energies and per-state orbital projections/);
  if(mode==='method-first' && answer.selectionStatus==='method-not-listed-for-exact-record'){
    assert.equal(answer.candidateFileId,null);
    return 'NO_EXACT_METHOD_LISTING';
  }
  assert.equal(answer.selectionStatus,'exact-match');
  if(mode==='method-first') assert.ok(Number.isSafeInteger(answer.candidateFileId));
  return 'MISSING_BOUND_ELECTRONIC_INPUT';
}

function summarize(rows) {
  const interfaces={};
  for(const mode of ['record-first','method-first']){
    for(const route of ['native','serialized-agent']){
      const failures={NO_EXACT_METHOD_LISTING:0,MISSING_BOUND_ELECTRONIC_INPUT:0};
      for(const row of rows) failures[firstFailure(row,mode,route)]++;
      interfaces[mode+' '+route]={requested:rows.length,completed:0,firstFailures:failures};
    }
  }
  return interfaces;
}

export function classFailureReport(pack,cohorts,results) {
  const index=structureIndex(pack);
  const seen=new Set();
  const groups=cohorts.map(cohort=>{
    const rows=cohort.requestedStructureIds.map(id=>{
      const row=results.get(id), structure=index.get(id);
      assert.ok(row && structure && !seen.has(id));
      seen.add(id);
      assert.equal(row.record.structureId,id);
      assert.equal(row.record.sites,structure.sites.length);
      assert.deepEqual(structure.symmetry,{status:'source-expanded',externalPhaseMapping:'unresolved'});
      return row;
    });
    assert.ok(rows.length>0 && rows.length<=16 && rows.length===cohort.positionCount);
    const classes=[];
    function partition(axis,select) {
      const bins=new Map();
      for(const row of rows){
        const label=select(row);
        if(!bins.has(label)) bins.set(label,[]);
        bins.get(label).push(row);
      }
      for(const [label,members] of bins)
        classes.push({axis,label,structures:members.length,interfaces:summarize(members)});
    }
    partition('formula',row=>row.record.formula);
    partition('sites',row=>row.record.sites);
    partition('filename',row=>row.results['record-first'].native.candidateFileId===null?'absent':'indexed');
    partition('symmetryEvidence',row=>index.get(row.record.structureId).symmetry.status);
    return {id:cohort.id,structures:rows.length,interfaces:summarize(rows),classes};
  });
  assert.equal(groups.length,2);
  assert.equal(seen.size,index.size);
  assert.equal(seen.size,results.size);
  return {schema:'retained-electronic-class-failures@1',structureSHA256:digest,
    distinctStructures:seen.size,cohorts:groups,
    limits:['Count one axis and one interface at a time. Axes overlap and all four paths reuse the same records.',
      'Source-expanded coordinates have no verified space group or external phase mapping. Formula groups do not certify polymorphs.',
      'Completion counts calculation-bound orbital products only. No archive, solver or independent validation ran.']};
}
