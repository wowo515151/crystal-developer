import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildRetainedElectronicDiscoveryReport } from '../scripts/generate-retained-electronic-discovery-cohort.mjs';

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
