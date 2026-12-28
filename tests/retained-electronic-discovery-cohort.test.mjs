import { classFailureReport } from '../scripts/retained-electronic-class-failures.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildRetainedElectronicDiscoveryReport,
  projectRetainedElectronicDiscoverySupportCounts
} from '../scripts/generate-retained-electronic-discovery-cohort.mjs';

const saved = JSON.parse(readFileSync(new URL('../docs/verification/retained-electronic-discovery-cohort-20261227.json',import.meta.url),'utf8'));

test('retained periodic cohort report preserves exact records, interface parity and withheld prerequisites',async()=>{
  const report = await buildRetainedElectronicDiscoveryReport();
  assert.deepEqual(report,saved);
  assert.equal(report.source.recordCount,28);
  assert.equal(report.source.distinctStructureCount,28);
  assert.equal(report.source.distinctCompositionLabelCount,14);
  assert.deepEqual(report.cohorts.counts,[14,14]);
  assert.equal(report.cohorts.disjointByComposition,true);
  assert.equal(report.cohorts.noDuplicateStructurePositions,true);
  assert.equal(report.interfaceCounts.invocationPositions,112);
  for (const result of Object.values(report.interfaceCounts.perModeAndInterface)) {
    assert.equal(result.requestPositions,28);
    assert.equal(result.distinctStructureIds,28);
    assert.equal(result.firstMissingPresent,28);
    assert.equal(result.inputReady,0);
    assert.equal(result.archiveOpened,0);
    assert.equal(result.orbitalEvidenceVerified,0);
    assert.equal(result.modelAdmissionCount,0);
  }
  assert.equal(report.classes.composition.length,14);
  assert.ok(report.classes.composition.every(row=>row.distinctStructures===2 && row.sameFormulaStructureMultiplicity===2));
  assert.equal(report.classes.siteCount.reduce((sum,row)=>sum+row.distinctStructures,0),28);
  for (const row of report.classes.composition) for (const answer of Object.values(row.interfaces))
    assert.equal(answer.requestPositions,row.distinctStructures);
  assert.deepEqual(report.exactFilenameMatches.map(row=>[row.id,row.fileId]),[
    ['JVASP-1002',23102750],['JVASP-48',23102561],['JVASP-5',23102543]
  ]);
  assert.ok(report.exactFilenameMatches.every(row=>row.withheld && !row.archiveOpened && !row.memberRightsVerified));
  assert.equal(report.missingElectronicProduct.recordCount,28);
  assert.ok(report.records.every(row=>row.recordFirst.firstMissing && row.methodFirst.firstMissing && !row.inputReady));
  assert.equal(report.coverageFunnel.requestedRecordPositions,28);
  assert.equal(report.coverageFunnel.uniqueRetainedStructures,28);
  assert.equal(report.coverageFunnel.recordFirstExactSelections,28);
  assert.equal(report.coverageFunnel.methodFirstExactFilenameSelections,3);
  assert.equal(report.coverageFunnel.completed,0);
  assert.equal(report.coverageFunnel.independentlyChecked,0);
});

test('aggregate support projection exposes only the fixed safe-integer count whitelist',()=>{
  const counts = projectRetainedElectronicDiscoverySupportCounts(saved);
  assert.deepEqual(counts,{
    retainedRecords:28,
    distinctStructures:28,
    cohortOnePositions:14,
    cohortTwoPositions:14,
    interfaceInvocations:112,
    withheldCandidates:3,
    calculationBoundProductsAvailable:0,
    modelAdmissions:0,
    archiveMembersOpened:0,
    reuseRightsVerified:0
  });
  assert.ok(Object.values(counts).every(value=>Number.isSafeInteger(value)&&value>=0));
  assert.ok(Object.values(counts).every(value=>typeof value==='number'));
  assert.equal(JSON.stringify(counts).includes('JVASP-'),false);
});

test('aggregate support projection rejects malformed or unsafe source counts',()=>{
  const unsafe = structuredClone(saved);
  unsafe.coverageFunnel.modelAdmissionCount = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(()=>projectRetainedElectronicDiscoverySupportCounts(unsafe),/Aggregate support counts unavailable/);

  const negative = structuredClone(saved);
  negative.cohorts.counts[0] = -1;
  assert.throws(()=>projectRetainedElectronicDiscoverySupportCounts(negative),/Aggregate support counts unavailable/);
});

test('support CLI emits aggregate counts and mistyped options never fall back to detailed output',()=>{
  const cli = fileURLToPath(new URL('../scripts/generate-retained-electronic-discovery-cohort.mjs',import.meta.url));
  const support = spawnSync(process.execPath,[cli,'--support-counts'],{encoding:'utf8'});
  assert.equal(support.status,0,support.stderr);
  const counts = JSON.parse(support.stdout);
  assert.deepEqual(counts,projectRetainedElectronicDiscoverySupportCounts(saved));
  assert.equal(Object.values(counts).every(value=>Number.isSafeInteger(value)&&value>=0),true);
  assert.doesNotMatch(support.stdout,/JVASP|structureId|filename|formula|sha256|provider/i);

  const mistyped = spawnSync(process.execPath,[cli,'--support-count'],{encoding:'utf8'});
  assert.equal(mistyped.status,2);
  assert.equal(mistyped.stdout,'');
  assert.equal(mistyped.stderr,'Usage: generate-retained-electronic-discovery-cohort.mjs [--support-counts|--class-failures]\n');
});

test('first failures partition the two bounded crystal cohorts by interface and evidence class',()=>{
  const cli=fileURLToPath(new URL('../scripts/generate-retained-electronic-discovery-cohort.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[cli,'--class-failures'],{encoding:'utf8',timeout:25000});
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.equal(report.distinctStructures,28);
  assert.deepEqual(report.cohorts.map(group=>group.structures),[14,14]);
  assert.doesNotMatch(result.stdout,/JVASP|structureId|firstMissing|https?:/);
  for(const [index,group] of report.cohorts.entries()){
    const members=saved.records.filter(row=>row.cohort===group.id);
    const indexed=members.filter(row=>row.filenameMatch).length;
    assert.equal(indexed,[1,2][index]);
    const axes={
      formula:row=>row.formula,sites:row=>row.sites,filename:row=>row.filenameMatch?'indexed':'absent',
      symmetryEvidence:()=> 'source-expanded'
    };
    for(const [axis,label] of Object.entries(axes)){
      const classes=group.classes.filter(item=>item.axis===axis);
      assert.equal(classes.length,new Set(members.map(label)).size);
      assert.equal(classes.reduce((n,row)=>n+row.structures,0),14);
      for(const bucket of classes){
        const subset=members.filter(row=>label(row)===bucket.label);
        assert.equal(subset.length,bucket.structures);
        assert.ok(subset.length);
        assert.deepEqual(Object.keys(bucket.interfaces),Object.keys(saved.interfaceCounts.perModeAndInterface));
        for(const [key,answer] of Object.entries(bucket.interfaces)){
          const absent=key.startsWith('method-first') ? subset.filter(row=>!row.filenameMatch).length : 0;
          assert.equal(answer.requested,subset.length);
          assert.equal(answer.completed,0);
          assert.deepEqual(answer.firstFailures,{NO_EXACT_METHOD_LISTING:absent,
            MISSING_BOUND_ELECTRONIC_INPUT:subset.length-absent});
        }
      }
    }
  }
});

test('class reports reject repeated positions and changed per-interface evidence',()=>{
  const rows=new Map(saved.records.map(record=>{
    function pair(answer){
      const result={...answer,candidateFileId:record.filenameMatch?1:null,inputReady:false,
        archiveOpened:false,orbitalEvidenceVerified:false,modelAdmissionCount:0};
      return {native:result,'serialized-agent':structuredClone(result)};
    }
    return [record.structureId,{record,results:{'record-first':pair(record.recordFirst),
      'method-first':pair(record.methodFirst)}}];
  }));
  const build=groups=>classFailureReport(saved.source.pack,groups,rows);
  const repeated=structuredClone(saved.cohorts.requests);
  assert.equal(build(repeated).distinctStructures,28);
  repeated[1].requestedStructureIds[0]=repeated[0].requestedStructureIds[0];
  assert.throws(()=>build(repeated));
  const first=rows.values().next().value.results['method-first']['serialized-agent'];
  first.firstMissing='Unknown failure';
  assert.throws(()=>build(saved.cohorts.requests));
});
