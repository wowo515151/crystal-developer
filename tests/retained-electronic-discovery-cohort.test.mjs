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
  assert.equal(mistyped.stderr,'Usage: generate-retained-electronic-discovery-cohort.mjs [--support-counts]\n');
});
