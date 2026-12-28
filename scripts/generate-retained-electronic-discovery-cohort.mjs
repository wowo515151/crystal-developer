import { classFailureReport } from './retained-electronic-class-failures.mjs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspectRetainedStructure } from '../apps/headless/src/retained-structure-host.ts';
import { inspectRetainedElectronicChooser } from '../apps/headless/src/retained-electronic-chooser.ts';
import { dispatchRetainedElectronicChooserAgent } from '../packages/sdk/src/retained-electronic-chooser-agent.mjs';

const scope = Object.freeze({ text:'', formula:'', availability:'all' });
const outputs = ['record-first','method-first'];
const requestInterfaces = ['native','serialized-agent'];
const method = 'catalogue.electronic-chooser';
const expectedFilenameIds = ['JVASP-1002','JVASP-48','JVASP-5'];

function countBy(rows, select) {
  const counts = new Map();
  for (const row of rows) counts.set(select(row), (counts.get(select(row)) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([a],[b]) => String(a).localeCompare(String(b),'en')));
}

function summarize(rows, mode, interfaceName) {
  const answers = rows.map(row => row.results[mode][interfaceName]);
  return {
    requestPositions:rows.length,
    distinctStructureIds:new Set(rows.map(row => row.record.structureId)).size,
    selectionStatusCounts:countBy(answers, answer => answer.selectionStatus),
    firstMissingPresent:answers.filter(answer => answer.firstMissing).length,
    inputReady:answers.filter(answer => answer.inputReady).length,
    archiveOpened:answers.filter(answer => answer.archiveOpened).length,
    orbitalEvidenceVerified:answers.filter(answer => answer.orbitalEvidenceVerified).length,
    modelAdmissionCount:answers.reduce((sum, answer) => sum + answer.modelAdmissionCount, 0)
  };
}

function partitionByComposition(records) {
  const groups = new Map();
  for (const row of records) {
    const group = groups.get(row.formula) ?? [];
    group.push(row);
    groups.set(row.formula,group);
  }
  const ordered = [...groups].sort(([a],[b]) => a.localeCompare(b,'en'))
    .map(([formula,rows]) => ({ formula, rows:rows.sort((a,b) => a.id.localeCompare(b.id,'en')) }));
  const midpoint = Math.ceil(ordered.length/2);
  const groupsByCohort = [ordered.slice(0,midpoint),ordered.slice(midpoint)];
  const cohorts = groupsByCohort.map((formulaGroups,index) => {
    const members = formulaGroups.flatMap(group => group.rows);
    return { id:'retained-cohort-'+(index+1), positionCount:members.length,
      formulaGroups:formulaGroups.map(group => ({ formula:group.formula, recordCount:group.rows.length })),
      requestedStructureIds:members.map(row => row.structureId),
      requestedRecordIds:members.map(row => row.id) };
  });
  const disjoint = new Set(cohorts[0].formulaGroups.map(group => group.formula));
  const overlap = cohorts[1].formulaGroups.map(group => group.formula).filter(formula => disjoint.has(formula));
  return { orderedFormulaGroups:ordered, cohorts, disjointByComposition:overlap.length===0, overlap };
}

function inputSummary(value) {
  const selected = value.choices.find(row => row.structureId===value.selection.record?.structureId);
  return {
    selectionStatus:value.selection.status,
    firstMissing:value.selection.firstMissing,
    inputReady:false,
    archiveOpened:value.controls.archiveAcquisition,
    orbitalEvidenceVerified:value.controls.orbitalEvidenceVerified,
    modelAdmissionCount:value.controls.modelAdmissionCount,
    choices:value.choices.length,
    filenameCandidates:value.choices.filter(row => row.candidate).length,
    candidateFileId:selected?.candidate?.fileId ?? null,
    candidateBytes:selected?.candidate?.bytes ?? null
  };
}

export function buildRetainedElectronicDiscoveryReport() {
  return inspectCohorts(false);
}

async function inspectCohorts(byClass) {
  const listing = await inspectRetainedStructure({ operation:'list' });
  const structures = listing.structures.map(row => ({
    structureId:row.structureId,
    id:row.structureId.split(':').at(-2),
    formula:row.formula,
    sites:row.sites
  })).sort((a,b) => a.id.localeCompare(b.id,'en'));
  assert.equal(structures.length,28,'The retained exact structure count changed.');
  assert.equal(new Set(structures.map(row => row.structureId)).size,28,'Structure identities are not unique.');
  assert.ok(structures.every(row => /^JVASP-\d+$/.test(row.id) && Number.isSafeInteger(row.sites) && row.sites>0));

  const partition = partitionByComposition(structures);
  assert.equal(partition.cohorts.length,2);
  assert.ok(partition.cohorts.every(cohort => cohort.positionCount<=16));
  assert.equal(partition.disjointByComposition,true,'Whole-formula groups did not fit into two bounded cohorts.');
  assert.equal(partition.cohorts.reduce((sum,cohort) => sum+cohort.positionCount,0),28);

  const results = new Map(structures.map(row => [row.structureId,{ record:row, results:{} }]));
  let invocationCount = 0;
  for (const mode of outputs) {
    for (const record of structures) {
      const request = { mode, output:'orbital', structureId:record.structureId, scope };
      const native = await inspectRetainedElectronicChooser(request);
      const command = JSON.stringify({ protocolVersion:1, requestId:'cd089_'+mode+'_'+record.id,
        method, arguments:[request] });
      const response = JSON.parse(await dispatchRetainedElectronicChooserAgent(command));
      invocationCount += 2;
      assert.equal(response.ok,true,record.id+' '+mode+' agent response');
      assert.equal(response.method,method);
      assert.deepEqual(response.value,native,record.id+' '+mode+' interface parity');
      const direct = inputSummary(native);
      const mediated = inputSummary(response.value);
      assert.deepEqual(mediated,direct);
      results.get(record.structureId).results[mode] = { native:direct, 'serialized-agent':mediated };
    }
  }
  assert.equal(invocationCount,112);

  const allRows = structures.map(record => results.get(record.structureId));
  const candidates = allRows.filter(row => row.results['record-first'].native.candidateFileId!==null)
    .map(row => row.record.id).sort((a,b) => a.localeCompare(b,'en'));
  assert.deepEqual(candidates,expectedFilenameIds);
  const candidateDetails = allRows.filter(row => row.results['record-first'].native.candidateFileId!==null).map(row => {
    const candidate = row.results['record-first'].native;
    return { id:row.record.id, structureId:row.record.structureId,
      fileId:candidate.candidateFileId, indexedBytes:candidate.candidateBytes,
      withheld:true, archiveOpened:candidate.archiveOpened, memberRightsVerified:false,
      evidenceStatus:'filename metadata only; candidate member and calculation remain unverified' };
  });
  assert.ok(candidateDetails.every(row => Number.isSafeInteger(row.fileId)));

  const perInterface = {};
  for (const mode of outputs) for (const interfaceName of requestInterfaces)
    perInterface[mode+' '+interfaceName] = summarize(allRows,mode,interfaceName);

  if(byClass) return classFailureReport(listing.pack,partition.cohorts,results);

  const compositionClasses = partition.orderedFormulaGroups.map(group => {
    const members = group.rows.map(record => results.get(record.structureId));
    return { class:group.formula, classKind:'exact retained formula label',
      distinctStructures:members.length, siteCounts:countBy(members,row => row.record.sites),
      sameFormulaStructureMultiplicity:members.length,
      interpretedAsValidatedPolymorphs:false,
      interfaces:Object.fromEntries(outputs.flatMap(mode => requestInterfaces.map(interfaceName =>
        [mode+' '+interfaceName,summarize(members,mode,interfaceName)]))) };
  });
  const siteClasses = [...new Set(structures.map(row => row.sites))].sort((a,b) => a-b).map(sites => {
    const members = allRows.filter(row => row.record.sites===sites);
    return { class:String(sites)+' sites', sites, distinctStructures:members.length,
      distinctFormulaLabels:new Set(members.map(row => row.record.formula)).size,
      interfaces:Object.fromEntries(outputs.flatMap(mode => requestInterfaces.map(interfaceName =>
        [mode+' '+interfaceName,summarize(members,mode,interfaceName)]))) };
  });

  const recordRows = allRows.map(({record,results:interfaces}) => ({
    ...record,
    cohort:partition.cohorts.find(cohort => cohort.requestedStructureIds.includes(record.structureId)).id,
    filenameMatch:expectedFilenameIds.includes(record.id),
    recordFirst:{ selectionStatus:interfaces['record-first'].native.selectionStatus,
      firstMissing:interfaces['record-first'].native.firstMissing },
    methodFirst:{ selectionStatus:interfaces['method-first'].native.selectionStatus,
      firstMissing:interfaces['method-first'].native.firstMissing },
    inputReady:false
  }));
  assert.ok(recordRows.every(row => row.recordFirst.firstMissing && row.methodFirst.firstMissing));
  assert.equal(recordRows.filter(row => row.inputReady).length,0);
  assert.equal(perInterface['record-first native'].selectionStatusCounts['exact-match'],28);
  assert.deepEqual(perInterface['method-first native'].selectionStatusCounts,
    { 'exact-match':3, 'method-not-listed-for-exact-record':25 });
  assert.deepEqual(perInterface['record-first native'],perInterface['record-first serialized-agent']);
  assert.deepEqual(perInterface['method-first native'],perInterface['method-first serialized-agent']);

  return {
    schema:'retained-electronic-discovery-cohort@1',
    source:{ kind:'retained local structure catalogue', pack:listing.pack,
      recordCount:28, distinctStructureCount:28, distinctCompositionLabelCount:14,
      distinctRecordCountIsNotInterfaceRequestCount:true, sourceRead:'exact local retained rows only' },
    cohorts:{ maxOrderedPositions:16, orderedPositions:28,
      counts:partition.cohorts.map(cohort => cohort.positionCount),
      disjointByComposition:partition.disjointByComposition,
      formulaGroupCount:partition.orderedFormulaGroups.length,
      requests:partition.cohorts, noDuplicateStructurePositions:true },
    classes:{ composition:compositionClasses, siteCount:siteClasses,
      sameFormulaMultiplicityNote:'A shared exact formula label is only a retained-record grouping; polymorph identity or phase relation is not independently established.' },
    interfaceCounts:{ invocationPositions:invocationCount, perModeAndInterface:perInterface,
      comparison:'For all 28 exact IDs in record-first and method-first modes, the native inspector and serialized catalogue.electronic-chooser response were deeply equal.' },
    coverageFunnel:{
      requestedRecordPositions:28, uniqueRetainedStructures:28, returnedAndParsedRetainedRecords:28,
      recordFirstExactSelections:28, methodFirstExactFilenameSelections:3,
      exactFilenameMatchesWithheld:candidateDetails.length, electronicProductInputsAvailable:0,
      calculationBoundBandsAndPerStateProjectionsAvailable:0, independentlyPermittedProducts:0,
      attempted:0, completed:0, independentlyChecked:0, modelAdmissionCount:0,
      archiveMembersOpened:0, reuseRightsVerified:0
    },
    exactFilenameMatches:candidateDetails,
    missingElectronicProduct:{ recordCount:28,
      product:'calculation-bound band energies and per-state orbital projections mapped to each exact structure',
      nextPrerequisite:'No electronic data product is present in the retained structure catalogue; the chooser correctly reports supplied calculation-bound input as the first missing prerequisite.' },
    records:recordRows,
    limits:['Record counts, ordered request positions, filename candidates and permission/input eligibility are separate counts.',
      'The three file matches are exact indexed filenames only. Their archives remain unopened, rights are unverified, and no electronic input was accepted.',
      'Composition and site counts describe retained structures; they do not prove phase equivalence or validated polymorphism.',
      'No provider, solver, archive member, browser or remote service was accessed. No real electronic model is qualified.']
  };
}

const supportCountFields = Object.freeze([
  ['retainedRecords', report => report.source.recordCount],
  ['distinctStructures', report => report.source.distinctStructureCount],
  ['cohortOnePositions', report => report.cohorts.counts[0]],
  ['cohortTwoPositions', report => report.cohorts.counts[1]],
  ['interfaceInvocations', report => report.interfaceCounts.invocationPositions],
  ['withheldCandidates', report => report.coverageFunnel.exactFilenameMatchesWithheld],
  ['calculationBoundProductsAvailable', report => report.coverageFunnel.calculationBoundBandsAndPerStateProjectionsAvailable],
  ['modelAdmissions', report => report.coverageFunnel.modelAdmissionCount],
  ['archiveMembersOpened', report => report.coverageFunnel.archiveMembersOpened],
  ['reuseRightsVerified', report => report.coverageFunnel.reuseRightsVerified]
]);

export function projectRetainedElectronicDiscoverySupportCounts(report) {
  const counts = {};
  for (const [name, select] of supportCountFields) {
    const value = select(report);
    if (!Number.isSafeInteger(value) || value < 0)
      throw new TypeError('Aggregate support counts unavailable.');
    counts[name] = value;
  }
  return counts;
}

async function runCli(args) {
  if (args.length === 0) {
    process.stdout.write(JSON.stringify(await buildRetainedElectronicDiscoveryReport(),null,2)+'\n');
    return;
  }
  if (args.length===1 && args[0]==='--class-failures') {
    try {
      process.stdout.write(JSON.stringify(await inspectCohorts(true),null,2)+'\n');
    } catch {
      process.stderr.write('Class failure evidence unavailable.\n');
      process.exitCode=1;
    }
    return;
  }
  if (args.length !== 1 || args[0] !== '--support-counts') {
    process.stderr.write('Usage: generate-retained-electronic-discovery-cohort.mjs [--support-counts|--class-failures]\n');
    process.exitCode = 2;
    return;
  }
  try {
    const report = await buildRetainedElectronicDiscoveryReport();
    const counts = projectRetainedElectronicDiscoverySupportCounts(report);
    process.stdout.write(JSON.stringify(counts,null,2)+'\n');
  } catch {
    process.stderr.write('Aggregate support counts unavailable.\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  await runCli(process.argv.slice(2));
