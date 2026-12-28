import { classFailureReport } from './retained-electronic-class-failures.mjs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspectRetainedStructure } from '../apps/headless/src/retained-structure-host.ts';
import { inspectRetainedElectronicChooser as inspectRetainedElectronicChooserSDK } from '../packages/sdk/src/retained-electronic-chooser-native.mjs';
import { dispatchRetainedElectronicChooserAgent } from '../packages/sdk/src/retained-electronic-chooser-agent.mjs';

const scope = Object.freeze({ text:'', formula:'', availability:'all' });
const selectionModes = ['record-first','method-first'];
const chooserOutputs = ['catalogue','orbital','density','spectrum','motion','transport','dynamics',
  'orbital-coverage','subspace-review','transport-review'];
const requestInterfaces = ['sdk','serialized-agent'];
const method = 'catalogue.electronic-chooser';
const indexedMethod = 'JARVIS-WTB 3D v1';
const expectedFilenameIds = ['JVASP-1002','JVASP-48','JVASP-5'];

function countBy(rows, select) {
  const counts = new Map();
  for (const row of rows) counts.set(select(row), (counts.get(select(row)) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([a],[b]) => String(a).localeCompare(String(b),'en')));
}

function summarize(rows, mode, interfaceName, output='orbital') {
  const answers = rows.map(row => row.results[mode][output][interfaceName]);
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

function firstFailureStage(answer) {
  if (answer.selectionStatus !== 'exact-match') return 'selection-state';
  if (answer.outputAvailability === 'scoped-unsupported') return 'unsupported-output';
  if (answer.outputAvailability === 'needs-supplied-metadata') return 'missing-output-input';
  return 'retained-catalogue-metadata';
}

function summarizeOutput(rows, mode, interfaceName, output) {
  const answers = rows.map(row => row.results[mode][output][interfaceName]);
  const recordMethodPairs = new Set(rows.map(row => row.record.structureId + '\0' + answers[0].method));
  const outputRecordMethodPairs = new Set(rows.map(row => row.record.structureId + '\0' + output + '\0' + answers[0].method));
  return {
    ...summarize(rows,mode,interfaceName,output),
    outputId:output,
    indexedMethod:answers[0].method,
    outputAvailability:answers[0].outputAvailability,
    routeId:answers[0].routeId,
    distinctRecordMethodPairs:recordMethodPairs.size,
    distinctOutputRecordMethodPairs:outputRecordMethodPairs.size,
    routeAvailablePositions:answers.filter(answer => answer.selectionStatus==='exact-match' && answer.outputAvailability==='available-now').length,
    callerSuppliedInputRequired:answers.filter(answer => answer.selectionStatus==='exact-match' && answer.callerSuppliedInputRequired).length,
    candidateFilePositions:answers.filter(answer => answer.candidateFileId!==null).length,
    firstFailureStageCounts:countBy(answers,firstFailureStage)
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
    mode:value.mode,
    outputId:value.output.id,
    routeId:value.output.routeId,
    outputAvailability:value.output.availability,
    callerSuppliedInputRequired:value.controls.callerSuppliedInputRequired,
    method:value.method,
    selectionStatus:value.selection.status,
    firstMissing:value.selection.firstMissing,
    inputReady:false,
    archiveOpened:value.controls.archiveAcquisition,
    memberRightsVerified:selected?.candidate?.rights==='verified',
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
  const observedCalls = { sdk:0, 'serialized-agent':0 };
  const activeOutputs = byClass ? ['orbital'] : chooserOutputs;
  for (const output of activeOutputs) for (const mode of selectionModes) for (const record of structures) {
    const request = { mode, output, structureId:record.structureId, scope };
    const sdkValue = await inspectRetainedElectronicChooserSDK(request);
    observedCalls.sdk++;
    const command = JSON.stringify({ protocolVersion:1, requestId:'cd064_'+output+'_'+mode+'_'+record.id,
      method, arguments:[request] });
    const response = JSON.parse(await dispatchRetainedElectronicChooserAgent(command));
    observedCalls['serialized-agent']++;
    invocationCount += 2;
    assert.equal(response.ok,true,record.id+' '+output+' '+mode+' serialized-agent response');
    assert.equal(response.method,method);
    assert.equal(sdkValue.method,indexedMethod);
    assert.deepEqual(sdkValue.methodIdentity,{id:indexedMethod,status:'filename-index-method-only',archiveOpened:false});
    assert.equal(sdkValue.output.id,output);
    assert.equal(sdkValue.selection.requestedStructureId,record.structureId);
    const exactMethodMatch=mode==='record-first'||expectedFilenameIds.includes(record.id);
    assert.equal(sdkValue.selection.status,exactMethodMatch?'exact-match':'method-not-listed-for-exact-record');
    assert.equal(sdkValue.selection.record?.structureId??null,record.structureId);
    assert.deepEqual(response.value,sdkValue,record.id+' '+output+' '+mode+' interface parity');
    const sdk = inputSummary(sdkValue);
    const mediated = inputSummary(response.value);
    assert.deepEqual(mediated,sdk);
    const row = results.get(record.structureId);
    row.results[mode] ??= {};
    row.results[mode][output] = { sdk, 'serialized-agent':mediated };
  }
  assert.equal(invocationCount,activeOutputs.length*selectionModes.length*structures.length*requestInterfaces.length);
  assert.equal(invocationCount,byClass?112:1120,'The fixed output/mode/record/interface cohort changed.');
  assert.equal(observedCalls.sdk,byClass?56:560);
  assert.equal(observedCalls['serialized-agent'],byClass?56:560);

  const allRows = structures.map(record => results.get(record.structureId));
  const candidates = allRows.filter(row => row.results['record-first'].orbital.sdk.candidateFileId!==null)
    .map(row => row.record.id).sort((a,b) => a.localeCompare(b,'en'));
  assert.deepEqual(candidates,expectedFilenameIds);
  const candidateDetails = allRows.filter(row => row.results['record-first'].orbital.sdk.candidateFileId!==null).map(row => {
    const candidate = row.results['record-first'].orbital.sdk;
    return { id:row.record.id, structureId:row.record.structureId,
      fileId:candidate.candidateFileId, indexedBytes:candidate.candidateBytes,
      withheld:true, archiveOpened:candidate.archiveOpened, memberRightsVerified:false,
      evidenceStatus:'filename metadata only; candidate member and calculation remain unverified' };
  });
  assert.ok(candidateDetails.every(row => Number.isSafeInteger(row.fileId)));

  const perInterface = {};
  for (const mode of selectionModes) for (const interfaceName of requestInterfaces)
    perInterface[mode+' '+(interfaceName==='sdk'?'native':interfaceName)] = summarize(allRows,mode,interfaceName,'orbital');

  if(byClass) {
    const legacy = new Map(allRows.map(({record,results:byMode}) => [record.structureId,{record,results:Object.fromEntries(
      selectionModes.map(mode=>[mode,{native:byMode[mode].orbital.sdk,'serialized-agent':byMode[mode].orbital['serialized-agent']}]))}]));
    return classFailureReport(listing.pack,partition.cohorts,legacy);
  }

  const compositionClasses = partition.orderedFormulaGroups.map(group => {
    const members = group.rows.map(record => results.get(record.structureId));
    return { class:group.formula, classKind:'exact retained formula label',
      distinctStructures:members.length, siteCounts:countBy(members,row => row.record.sites),
      sameFormulaStructureMultiplicity:members.length,
      interpretedAsValidatedPolymorphs:false,
      interfaces:Object.fromEntries(selectionModes.flatMap(mode => requestInterfaces.map(interfaceName =>
        [mode+' '+(interfaceName==='sdk'?'native':interfaceName),summarize(members,mode,interfaceName,'orbital')])) ) };
  });
  const siteClasses = [...new Set(structures.map(row => row.sites))].sort((a,b) => a-b).map(sites => {
    const members = allRows.filter(row => row.record.sites===sites);
    return { class:String(sites)+' sites', sites, distinctStructures:members.length,
      distinctFormulaLabels:new Set(members.map(row => row.record.formula)).size,
      interfaces:Object.fromEntries(selectionModes.flatMap(mode => requestInterfaces.map(interfaceName =>
        [mode+' '+(interfaceName==='sdk'?'native':interfaceName),summarize(members,mode,interfaceName,'orbital')])) ) };
  });

  const recordRows = allRows.map(({record,results:interfaces}) => ({
    ...record,
    cohort:partition.cohorts.find(cohort => cohort.requestedStructureIds.includes(record.structureId)).id,
    filenameMatch:expectedFilenameIds.includes(record.id),
    recordFirst:{ selectionStatus:interfaces['record-first'].orbital.sdk.selectionStatus,
      firstMissing:interfaces['record-first'].orbital.sdk.firstMissing },
    methodFirst:{ selectionStatus:interfaces['method-first'].orbital.sdk.selectionStatus,
      firstMissing:interfaces['method-first'].orbital.sdk.firstMissing },
    inputReady:false
  }));
  assert.ok(recordRows.every(row => row.recordFirst.firstMissing && row.methodFirst.firstMissing));
  assert.equal(recordRows.filter(row => row.inputReady).length,0);
  assert.equal(perInterface['record-first native'].selectionStatusCounts['exact-match'],28);
  assert.deepEqual(perInterface['method-first native'].selectionStatusCounts,
    { 'exact-match':3, 'method-not-listed-for-exact-record':25 });
  assert.deepEqual(perInterface['record-first native'],perInterface['record-first serialized-agent']);
  assert.deepEqual(perInterface['method-first native'],perInterface['method-first serialized-agent']);

  const outputCoverage = Object.fromEntries(chooserOutputs.map(output => {
    const first = allRows[0].results['record-first'][output].sdk;
    const perModeAndInterface = Object.fromEntries(selectionModes.flatMap(mode => requestInterfaces.map(interfaceName =>
      [mode+' '+interfaceName,summarizeOutput(allRows,mode,interfaceName,output)])));
    const stateFirst = Object.fromEntries(selectionModes.map(mode => {
      const answers = allRows.map(row => row.results[mode][output].sdk);
      const excluded = answers.filter(answer => answer.selectionStatus!=='exact-match').length;
      const pairKeys = new Set(answers.map((answer,index)=>allRows[index].record.structureId+'\0'+answer.method));
      return [mode,{ requestedPositions:answers.length, distinctRequestedRecordMethodPairs:pairKeys.size,
        exactMethodMatches:answers.filter(answer => answer.selectionStatus==='exact-match').length,
        excludedAtSelectionState:excluded, downstreamOutputChecks:answers.filter(answer => answer.selectionStatus==='exact-match').length,
        firstFailureStageCounts:countBy(answers,firstFailureStage) }];
    }));
    const recordMethodPairs = new Set(allRows.map(row => row.record.structureId+'\0'+first.method));
    const outputRecordMethodPairs = new Set(allRows.map(row => row.record.structureId+'\0'+output+'\0'+first.method));
    const interfaceInvocations = Object.values(perModeAndInterface).reduce((sum,item)=>sum+item.requestPositions,0);
    const selectedAnswers = allRows.map(row => row.results['record-first'][output].sdk);
    const candidatePairs = new Set(selectedAnswers.flatMap((answer,index)=>answer.candidateFileId===null?[]:
      [allRows[index].record.structureId+'\0'+output+'\0'+answer.method]));
    return [output,{ outputId:output, routeId:first.routeId, availability:first.outputAvailability,
      indexedMethod:first.method,
      denominators:{ distinctRetainedStructures:new Set(allRows.map(row=>row.record.structureId)).size,
        distinctRecordMethodPairs:recordMethodPairs.size,
        distinctOutputRecordMethodPairs:outputRecordMethodPairs.size,
        requestedPositionsPerSelectionMode:stateFirst['record-first'].requestedPositions,
        uniqueInterfaceIndependentPairs:recordMethodPairs.size, interfaceInvocations },
      stateFirst, perModeAndInterface,
      evidence:{ exactIndexedFilenameCandidates:candidatePairs.size,
        archiveMembersOpened:selectedAnswers.filter(answer=>answer.archiveOpened).length,
        memberRightsVerified:selectedAnswers.filter(answer=>answer.memberRightsVerified).length,
        electronicEvidenceVerified:selectedAnswers.filter(answer=>answer.orbitalEvidenceVerified).length,
        inputReady:selectedAnswers.filter(answer=>answer.inputReady).length,
        calculationExecution:'not-invoked-by-discovery-report', calculationAttempts:0,
        completedCalculations:0, independentlyCheckedCalculations:0,
        modelAdmissions:selectedAnswers.reduce((sum,answer)=>sum+answer.modelAdmissionCount,0) } }];
  }));
  assert.deepEqual(Object.keys(outputCoverage),chooserOutputs);
  assert.ok(Object.values(outputCoverage).every(item => item.denominators.distinctRecordMethodPairs===28 &&
    item.denominators.distinctOutputRecordMethodPairs===28 && item.denominators.interfaceInvocations===112));
  const uniqueRecordMethodPairs = new Set(allRows.map(row=>row.record.structureId+'\0'+indexedMethod));
  const uniqueOutputRecordMethodPairs = new Set(chooserOutputs.flatMap(output=>allRows.map(row=>
    row.record.structureId+'\0'+output+'\0'+indexedMethod)));
  const allOutputRows = Object.values(outputCoverage);
  const modeOutputRequestPositions = allOutputRows.reduce((sum,item)=>sum+
    Object.values(item.stateFirst).reduce((subtotal,mode)=>subtotal+mode.requestedPositions,0),0);
  const outputInterfaceInvocations = allOutputRows.reduce((sum,item)=>sum+item.denominators.interfaceInvocations,0);
  const firstOutcomeStageCounts = allOutputRows.reduce((total,item)=>{
    for(const mode of Object.values(item.stateFirst)) for(const [stage,count] of Object.entries(mode.firstFailureStageCounts))
      total[stage]=(total[stage]??0)+count;
    return total;
  },{});
  const recordFirstExactOutputPositions = allOutputRows.reduce((sum,item)=>sum+item.stateFirst['record-first'].exactMethodMatches,0);
  const methodFirstExactOutputPositions = allOutputRows.reduce((sum,item)=>sum+item.stateFirst['method-first'].exactMethodMatches,0);
  const methodFirstExcludedAtSelectionState = allOutputRows.reduce((sum,item)=>sum+item.stateFirst['method-first'].excludedAtSelectionState,0);
  const candidateFilenamePairs = new Set(allOutputRows.flatMap(item=>allRows
    .filter(row=>row.results['record-first'][item.outputId].sdk.candidateFileId!==null)
    .map(row=>row.record.structureId+'\0'+item.outputId+'\0'+indexedMethod))).size;
  const aggregateEvidence = allOutputRows.reduce((total,item)=>{
    for(const key of ['exactIndexedFilenameCandidates','archiveMembersOpened','memberRightsVerified',
      'electronicEvidenceVerified','inputReady','calculationAttempts','completedCalculations',
      'independentlyCheckedCalculations','modelAdmissions']) total[key]=(total[key]??0)+item.evidence[key];
    return total;
  },{});
  const aggregateCoverage = { indexedMethod, outputs:chooserOutputs,
    denominators:{ retainedRecords:structures.length,
      distinctStructures:new Set(structures.map(row=>row.structureId)).size,
      distinctRecordMethodPairsAcrossOutputs:uniqueRecordMethodPairs.size,
      indexedMethods:new Set(allOutputRows.map(item=>item.indexedMethod)).size,
      outputCategories:allOutputRows.length,
      distinctOutputRecordMethodPairs:uniqueOutputRecordMethodPairs.size,
      modeOutputRequestPositions,
      interfaceInvocations:invocationCount,
      sdkInvocations:observedCalls.sdk, serializedAgentInvocations:observedCalls['serialized-agent'] },
    selection:{ recordFirstExactOutputPositions, methodFirstExactOutputPositions,
      methodFirstExcludedAtSelectionState, candidateFilenamePairs },
    firstOutcomeStageCounts:{ selectionStateExclusions:firstOutcomeStageCounts['selection-state']??0,
      missingOutputInput:firstOutcomeStageCounts['missing-output-input']??0,
      unsupportedOutputRoute:firstOutcomeStageCounts['unsupported-output']??0,
      retainedCatalogueRouteAvailable:firstOutcomeStageCounts['retained-catalogue-metadata']??0 },
    evidence:{ ...aggregateEvidence, calculationExecution:'not-invoked-by-discovery-report',
      distinctRecordMethodEvidencePairs:uniqueRecordMethodPairs.size },
    denominatorRule:'Count each exact structure+indexed-method pair once across SDK/serialized-agent and both selection modes; include output in the key only for the output-specific denominator.' };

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
    interfaceCounts:{ invocationPositions:selectionModes.length*structures.length*requestInterfaces.length, perModeAndInterface:perInterface,
      comparison:'For all 28 exact IDs in record-first and method-first modes, the native inspector and serialized catalogue.electronic-chooser response were deeply equal.' },
    outputCoverage:{ schema:'retained-electronic-output-coverage@1', outputIds:chooserOutputs,
      perOutput:outputCoverage, aggregate:aggregateCoverage },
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

export function projectRetainedElectronicDiscoverySupportCounts(report) {
  try {
    const outputs=report.outputCoverage.outputIds, perOutput=report.outputCoverage.perOutput;
    const records=report.records, aggregate=report.outputCoverage.aggregate;
    if(!Array.isArray(outputs)||outputs.length!==10||new Set(outputs).size!==outputs.length||
        !records||records.length!==28||new Set(records.map(row=>row.structureId)).size!==28||
        Object.keys(perOutput).length!==outputs.length||outputs.some(output=>!Object.hasOwn(perOutput,output))) throw Error();
    const allOutputRows=outputs.map(output=>perOutput[output]);
    const interfaceKeys=['record-first sdk','record-first serialized-agent','method-first sdk','method-first serialized-agent'];
    const modeKeys=['record-first','method-first'];
    let outputPairs=0, modePositions=0, interfaceInvocations=0, sdkInvocations=0, serializedAgentInvocations=0;
    let recordFirstExact=0, methodFirstExact=0, methodFirstExcluded=0, candidateOutputPairs=0;
    const stages={};
    const interfaceSignatures=new Map(interfaceKeys.map(key=>[key,0]));
    for(const output of outputs){
      const entry=perOutput[output];
      if(entry.outputId!==output||entry.indexedMethod!==aggregate.indexedMethod||
          JSON.stringify(Object.keys(entry.perModeAndInterface))!==JSON.stringify(interfaceKeys)) throw Error();
      const denominators=entry.denominators;
      const uniquePairCount=records.length;
      if(denominators.distinctRetainedStructures!==uniquePairCount||
          denominators.distinctRecordMethodPairs!==uniquePairCount||
          denominators.distinctOutputRecordMethodPairs!==uniquePairCount) throw Error();
      outputPairs+=denominators.distinctOutputRecordMethodPairs;
      let measuredCalls=0;
      for(const key of interfaceKeys){
        const answer=entry.perModeAndInterface[key];
        if(answer.requestPositions!==uniquePairCount||answer.distinctStructureIds!==uniquePairCount||
            answer.distinctRecordMethodPairs!==uniquePairCount||answer.distinctOutputRecordMethodPairs!==uniquePairCount||
            Object.values(answer.selectionStatusCounts).reduce((sum,count)=>sum+count,0)!==uniquePairCount||
            Object.values(answer.firstFailureStageCounts).reduce((sum,count)=>sum+count,0)!==uniquePairCount) throw Error();
        measuredCalls+=answer.requestPositions;
        interfaceSignatures.set(key,interfaceSignatures.get(key)+answer.requestPositions);
      }
      if(measuredCalls!==denominators.interfaceInvocations) throw Error();
      interfaceInvocations+=measuredCalls;
      for(const mode of modeKeys){
        const stage=entry.stateFirst[mode];
        if(stage.requestedPositions!==uniquePairCount||stage.distinctRequestedRecordMethodPairs!==uniquePairCount||
            stage.exactMethodMatches+stage.excludedAtSelectionState!==uniquePairCount||
            stage.downstreamOutputChecks!==stage.exactMethodMatches||
            Object.values(stage.firstFailureStageCounts).reduce((sum,count)=>sum+count,0)!==uniquePairCount) throw Error();
        modePositions+=stage.requestedPositions;
        for(const [name,count] of Object.entries(stage.firstFailureStageCounts)) stages[name]=(stages[name]??0)+count;
        if(mode==='record-first') recordFirstExact+=stage.exactMethodMatches;
        else { methodFirstExact+=stage.exactMethodMatches; methodFirstExcluded+=stage.excludedAtSelectionState; }
      }
      if(entry.evidence.archiveMembersOpened!==0||entry.evidence.memberRightsVerified!==0||
          entry.evidence.electronicEvidenceVerified!==0||entry.evidence.inputReady!==0||
          entry.evidence.calculationAttempts!==0||entry.evidence.completedCalculations!==0||
          entry.evidence.independentlyCheckedCalculations!==0||entry.evidence.modelAdmissions!==0) throw Error();
      candidateOutputPairs+=entry.evidence.exactIndexedFilenameCandidates;
    }
    sdkInvocations=interfaceSignatures.get('record-first sdk')+interfaceSignatures.get('method-first sdk');
    serializedAgentInvocations=interfaceSignatures.get('record-first serialized-agent')+
      interfaceSignatures.get('method-first serialized-agent');
    const distinctRecordMethodPairs=new Set(records.map(row=>row.structureId+'\0'+aggregate.indexedMethod)).size;
    const measured={retainedRecords:records.length,distinctStructures:new Set(records.map(row=>row.structureId)).size,
      distinctRecordMethodPairsAcrossOutputs:distinctRecordMethodPairs,indexedMethods:new Set(outputs.map(output=>perOutput[output].indexedMethod)).size,
      outputCategories:outputs.length,distinctOutputRecordMethodPairs:outputPairs,modeOutputRequestPositions:modePositions,
      interfaceInvocations,sdkInvocations,serializedAgentInvocations};
    const measuredEvidence=allOutputRows.reduce((total,item)=>{
      for(const key of ['exactIndexedFilenameCandidates','archiveMembersOpened','memberRightsVerified',
        'electronicEvidenceVerified','inputReady','calculationAttempts','completedCalculations',
        'independentlyCheckedCalculations','modelAdmissions']) total[key]=(total[key]??0)+item.evidence[key];
      return total;
    },{});
    if(JSON.stringify(measured)!==JSON.stringify(aggregate.denominators)||
        recordFirstExact!==aggregate.selection.recordFirstExactOutputPositions||
        methodFirstExact!==aggregate.selection.methodFirstExactOutputPositions||
        methodFirstExcluded!==aggregate.selection.methodFirstExcludedAtSelectionState||
        candidateOutputPairs!==aggregate.selection.candidateFilenamePairs||
        (stages['selection-state']??0)!==aggregate.firstOutcomeStageCounts.selectionStateExclusions||
        (stages['missing-output-input']??0)!==aggregate.firstOutcomeStageCounts.missingOutputInput||
        (stages['unsupported-output']??0)!==aggregate.firstOutcomeStageCounts.unsupportedOutputRoute||
        (stages['retained-catalogue-metadata']??0)!==aggregate.firstOutcomeStageCounts.retainedCatalogueRouteAvailable||
        Object.entries(measuredEvidence).some(([key,value])=>aggregate.evidence[key]!==value)||
        aggregate.evidence.distinctRecordMethodEvidencePairs!==distinctRecordMethodPairs||
        aggregate.evidence.calculationExecution!=='not-invoked-by-discovery-report') throw Error();
    const counts={retainedRecords:records.length,distinctStructures:distinctRecordMethodPairs,
      indexedMethods:measured.indexedMethods,outputCategories:outputs.length,
      distinctRecordMethodPairs:distinctRecordMethodPairs,distinctOutputRecordMethodPairs:outputPairs,
      cohortOnePositions:report.cohorts.counts[0],cohortTwoPositions:report.cohorts.counts[1],
      interfaceInvocations,methodFirstSelectionExclusions:methodFirstExcluded,
      missingOutputInputs:stages['missing-output-input']??0,unsupportedOutputRoutes:stages['unsupported-output']??0,
      catalogueRoutesAvailable:stages['retained-catalogue-metadata']??0,
      withheldCandidates:new Set(report.exactFilenameMatches.map(row=>row.id)).size,
      calculationBoundProductsAvailable:report.coverageFunnel.calculationBoundBandsAndPerStateProjectionsAvailable,
      modelAdmissions:measuredEvidence.modelAdmissions,archiveMembersOpened:measuredEvidence.archiveMembersOpened,
      reuseRightsVerified:measuredEvidence.memberRightsVerified};
    if(!Object.values(counts).every(value=>Number.isSafeInteger(value)&&value>=0)) throw Error();
    return counts;
  } catch {
    throw new TypeError('Aggregate support counts unavailable.');
  }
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
