import { acquireSelectedChainACohort, validateDataCids } from '../../../packages/chains/src/chain-a-data.ts';
import { mountDeclaredDetector } from '../declared-detector/view.mjs';
import { mountProjectRestore } from './project-restore-view.mjs';
import { mountGpuJsWorkbench, readGpuJsWorkbenchEvidence, saveGpuJsWorkbenchEvidence } from './gpujs-workbench-view.mjs';
import { inspectDetectorObservations, saveDetectorObservation, exportDetectorObservationPackage, inspectDetectorObservationPackage } from './declared-detector-project.ts';
import { CatalogueRegistry, catalogueSnapshot } from '../../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { RationalArithmetic } from '../../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../../packages/economics/src/decimal.ts';
import { projectDeclaredMgoRecovery } from '../../../packages/chains/src/mgo-recovery-projection.ts';
import { EconomicsEngine } from '../../../packages/economics/src/evaluate.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../../../packages/projects/src/owned-project-contracts.ts';
import { inspectStudyAttemptHistoryRecords } from '../../../packages/sdk/src/chain-invalidation-native.mjs';
import { NativeIndexedDbProjectBackend } from '../../../packages/projects/src/native-indexeddb.ts';
import { WorkbenchProjectSession } from '../../headless/src/project-session.ts';
import { exportCandidateTerminalResearchPackage, inspectCandidateTerminalEvidence, saveCandidateTerminalEvidence } from '../../headless/src/candidate-terminal-project.ts';
import { readRetainedChainEvidence, saveRetainedChainEvidence } from '../../headless/src/retained-chain-evidence.ts';
import { readChainDReplaySource, prepareChainDReplay, compareChainDReplay, saveChainDReplay, readChainDReplayReceipts, saveChainDNativeEvidence } from '../../headless/src/chain-d-replay.ts';
import { readChainEReplaySource, prepareChainEReplay, compareChainEReplay, saveChainEReplay, readChainEReplayReceipts, saveChainENativeEvidence } from '../../headless/src/chain-e-replay.ts';
import { readChainBReplaySource, saveChainBReplay, saveChainBNativeEvidence, readChainBReplayReceipts } from '../../headless/src/chain-b-replay.ts';
import { SharedMaterialStudySession } from '../../headless/src/shared-material-study-session.ts';
import { mountRetainedPlaneView } from './retained-plane-view.mjs';
import { mountPeriodicReferenceInspector } from './periodic-reference-inspector-view.mjs';
import { mountVaspProcarIngress } from './vasp-procar-ingress-view.mjs';
import { mountBandSlice } from './band-slice-view.mjs';
import { mountMolecularCompatibility } from './molecular-compatibility-view.mjs';
import { mountResearchCampaignCustody } from './research-campaign-custody-view.mjs';
import { replayPortableSourceStudy } from '../../headless/src/portable-source-study-replay.ts';
import { saveMgoEiaIndustrialPriceReference } from '../../headless/src/mgo-eia-reference-save.ts';
import { saveMgoProcessFlowInput, assessSavedMgoProcessFlowInput } from '../../headless/src/mgo-process-flow-save.ts';
import { createNominalMgoCalcinationDraft } from '../../headless/src/mgo-nominal-calcination-draft.ts';
import { assessR1Product } from '../../headless/src/r1-process.ts';
import { resolveMgoProcessFlowInputs } from '../../../packages/data/src/mgo-process-flow-reference.ts';
import { ownedReactionContracts } from '../../../packages/projects/src/owned-project-contracts.ts';
import { packAssets, workbenchBuildIdentity, cafesProvisioned } from './assets.mjs';
import { mountCafesField } from '../cafes-field/view.mjs';
import { enablePairedCafesAssets } from '../../../packages/data/src/cafes-browser-catalogue.mjs';
import { inspectCafesWorkbenchField, saveCafesFieldStudy, inspectCafesFieldRecords,
  exportCafesFieldProject, inspectCafesFieldPackage } from '../../headless/src/cafes-field-project.mjs';
import { createSavedStudyScene } from '../../../dataviewer/crystal/saved-study-scene.mjs';
import { nominalProcessExample } from './preview-examples.mjs';
import { applyCostForm, basisFields, createCostDraft, nonEnergyCategories, variants } from './cost-draft.mjs';
import { searchPubChemMolecules, loadPubChemMolecule, loadPubChemDepiction } from './pubchem-lookup.mjs';
import { acquirePubChemIdentityCapture } from '../../../packages/chains/src/pubchem-identity-data.ts';
import { mountPubChemMMFF94 } from './pubchem-mmff94-view.mjs';
import { createPubChemMMFF94Study, inspectPubChemMMFF94Studies } from '../../../packages/chains/src/pubchem-mmff94-study.ts';
import { comparePubChemMMFF94Studies } from '../../../packages/chains/src/pubchem-mmff94-replay-record.ts';
import { preparePubChemMMFF94Input } from '../../../packages/chains/src/pubchem-mmff94-selection.ts';
import { runOpenChemLibMMFF94 } from '../../../dataviewer/solvers/adapters/openchemlib-adapter.mjs';
import { savePubChemMMFF94Study, saveMMFF94Descriptor, exportPubChemMMFF94Project, inspectPubChemMMFF94ProjectPackage } from './pubchem-mmff94-project.ts';
import { inspectMMFF94Descriptors } from '../../../packages/chains/src/pubchem-mmff94-descriptor.ts';
import { inspectPubChemIdentityCapture, validatePubChemIdentityCids } from '../../../packages/chains/src/pubchem-identity.ts';
import { inspectSchinkeKnot } from './schinke-query.mjs';
import { mountSiliconCubicView } from './silicon-cubic-view.mjs';
import { mountSiliconTransportReproduction } from './silicon-transport-reproduction-view.mjs';
import { mountSiliconDirectionalPrediction } from './silicon-directional-view.mjs';
import { mountSiliconAggregate } from './silicon-aggregate-view.mjs';
import { mountMgoIndependent } from './mgo-independent-view.mjs';
import { mountMgoEos } from './mgo-eos-view.mjs';
import { mountSnSeSourceView } from './snse-source-view.mjs';
import { mountStructuralCeramicView } from './structural-ceramic-view.mjs';
import { mountMunroCeramic } from './munro-ceramic-view.mjs';
import { mountLithiumNiobate } from './lithium-niobate-view.mjs';
import { mountLithiumNiobateScreen } from './lithium-niobate-screen-view.mjs';
import { mountSapphireDispersion } from './sapphire-dispersion-view.mjs';
import { mountSapphireAbsorptionScreen } from './sapphire-absorption-view.mjs';
import { mountSapphireOpticalScreen } from './sapphire-optical-window-screen-view.mjs';
import { mountThermalSubstrateScreen } from './thermal-substrate-screen-view.mjs';
import { mountHeatSpreader } from './heat-spreader-view.mjs';
import { mountAlnThermal } from './aln-nanocrystalline-thermal-view.mjs';
import { mountMgoSpecificStiffness } from './mgo-aggregate-specific-stiffness-view.mjs';
import { mountNist3451CalibrationView } from './nist-srm3451-calibration-view.mjs';
import { mountLiuResponseView } from './liu-response-view.mjs';
import { mountNist3452View } from './nist-srm3452-view.mjs';
import { mountOrbitalSource } from '../orbital-source/view.mjs';
import { saveNativeOrbitalEvidence, inspectNativeOrbitalEvidence, exportNativeOrbitalResearchPackage } from '../../headless/src/workbench-orbital-evidence.ts';
import { prepareWorkbenchOrbitalEvidence } from '../../headless/src/workbench-orbital-source.ts';
import { mountChainE } from '../chain-e/view.mjs';
import { createWorkbenchChainESource } from '../../headless/src/workbench-chain-e-source.ts';
import { mountChainD } from '../chain-d/view.mjs';
import { mountCapturedChainB } from '../chain-b/view.mjs';
import { mountNativeCommandConsole } from '../native-command-console/view.mjs';
import { connectExactChainF } from '../chain-f/exact-client.mjs';
import { mountSyntheticThermal } from '../chain-thermal/view.mjs';
import { mountSyntheticCeramic } from '../chain-ceramic/view.mjs';
import { mountSyntheticZT } from '../chain-zt/view.mjs';
import { mountSyntheticSLME } from '../chain-slme/view.mjs';
import { mountChainF } from '../chain-f/view.mjs';
import { mountCandidateProposals } from '../candidate-proposals/view.mjs';
import { mountGeneratedDiscoveryInspector } from '../generated-discovery/view.mjs';
import { mountGeneratedDiscoveryCampaign } from '../generated-discovery/campaign-view.mjs';
import { createNativeGeneratedDiscovery, readIssuedGeneratedDiscovery } from '../../../packages/chains/src/generated-discovery-campaign.ts';
import { inspectGeneratedDiscoveryEvidence, inspectGeneratedDiscoveryPackage, exportGeneratedDiscoveryPackage, saveGeneratedDiscoveryEvidence } from './generated-discovery-project.ts';
import { declaredCandidateChoices, declaredTerminalDemo, readIssuedCandidateTerminal, runDeclaredCandidateProposal, runDeclaredCandidateScreen, runDeclaredCandidateTerminal } from '../../../packages/chains/src/candidate-proposal-service.ts';
import { issueTerminalSourceFitRecord } from '../../../packages/sdk/src/terminal-source-fit.ts';
import { createDeclaredChainFClient } from '../../../packages/chains/src/chain-f-service.ts';
import published from '../../../packages/data/published-packs.json' with { type: 'json' };
import { mountChainA } from '../chain-a/view.mjs';
import { mountChainCampaign } from '../chain-campaign/view.mjs';
import { mountChainAGraph } from '../chain-a-graph/view.mjs';
import { prepareWorkbenchChainACapture } from '../chain-a/workbench-capture.mjs';
import { projectPubChemCapture } from '../../../packages/chains/src/chain-a-study.ts';
import { mountMolecularLevels } from './molecular-levels-view.mjs';
import { mountWannier90HrReview } from './wannier90-hr-view.mjs';
import { searchCodCrystals, selectCodPeriodicGeometry } from './cod-crystal-lookup.mjs';
import { inspectCodNativeCifEvidence } from '../../../packages/data/src/cod-native-cif-evidence.mjs';
import {
  mgoRouteReferenceId, mgoDolomiteRouteReferenceId,
  mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId,
  sealMgoLiteratureRouteReference, verifyMgoLiteratureRouteReference, resolveMgoLiteratureRouteReferences,
  resolveMgoEiaIndustrialPriceReferences, planVerifiedMgoRouteCostScenarioComparisonAppend,
  sealMgoRouteCostScenarioComparison, verifyMgoRouteCostScenarioComparisonHistory,
} from '../../../packages/data/src/mgo-process-reference.ts';

const exactChainFCommand = await connectExactChainF();
const byId = id => document.getElementById(id);
mountWannier90HrReview(byId('wannier90-hr-panel'));
let cafesView;
if (cafesProvisioned) {
  if (cafesProvisioned === 'catalogue') enablePairedCafesAssets();
  const panel = byId('cafes-workbench-panel');
  panel.hidden = false;
  cafesView = mountCafesField(panel, {
    inspect: inspectCafesWorkbenchField,
    capture: () => { const current = active(); return { session: current, id: current.state.project.id, revision: current.state.project.revision }; },
    save: async (value, snapshot, selected) => {
      requireValue(!busy && !evidenceSaving && session === snapshot.session, 'Project unavailable.');
      evidenceSaving = true;
      try {
        const saved = await saveCafesFieldStudy(snapshot.session, value, snapshot.id, snapshot.revision,
          () => session === snapshot.session && selected());
        if (session === snapshot.session) showProjectState(snapshot.session);
        return saved;
      } finally { evidenceSaving = false; }
    },
    list: () => inspectCafesFieldRecords(active().document.authoredRecords),
    exportPackage: () => { const current = active(), { id, revision } = current.state.project;
      return exportCafesFieldProject(current, id, revision, () => session === current); },
    inspectPackage: inspectCafesFieldPackage
  });
  window.addEventListener('pagehide', event => { if (!event.persisted) cafesView.dispose(); });
}
const detectorView = mountDeclaredDetector(byId('declared-detector-panel'), {
  current: () => session,
  save: async (ctx, text) => {
    requireValue(!busy && !evidenceSaving && ctx.current(), 'Project is busy or changed.');
    evidenceSaving = true;
    try { return await saveDetectorObservation(ctx.session, text, ctx.id, ctx.revision, ctx.selected); }
    finally { evidenceSaving = false; }
  },
  changed: current => { if (session === current) showProjectState(current); },
  inspectSaved: inspectDetectorObservations,
  exportPackage: ctx => exportDetectorObservationPackage(ctx.session, ctx.id, ctx.revision, ctx.selected),
  inspectPackage: inspectDetectorObservationPackage
});
window.addEventListener('pagehide', event => { if (!event.persisted) detectorView.dispose(); });
let session, busy = false, evidenceSaving = false, savedChainEvidence = [], evidenceRevision = null, chainDView, chainBView;
let studyHistoryGeneration = 0, studyHistoryController = null;
function clearStudyAttemptHistory(message = 'No history inspected.') {
  studyHistoryGeneration++;
  studyHistoryController?.abort(); studyHistoryController = null;
  byId('study-history-output').textContent = message;
  byId('study-history-cancel').disabled = true;
}
byId('study-history-inspect').addEventListener('click', async () => {
  const current = active(), projectId = current.state.project.id, revision = current.state.project.revision;
  clearStudyAttemptHistory('Inspecting saved receipts…');
  const generation = studyHistoryGeneration, controller = new AbortController();
  studyHistoryController = controller; byId('study-history-cancel').disabled = false;
  try {
    const result = await inspectStudyAttemptHistoryRecords(current.document.authoredRecords, controller.signal);
    requireValue(studyHistoryGeneration === generation && session === current && current.state.project.id === projectId &&
      current.state.project.revision === revision, 'Project changed; inspect again.');
    const entries = result.entries.map(entry => entry.status === 'invalid' ? { status: 'invalid' } : ({
      status: entry.status, studyId: entry.record.binding.studyId, attemptId: entry.record.binding.attemptId,
      baseRevision: entry.record.baseRevision, cancelled: entry.record.cancelled,
      reuseObservation: entry.reuseObservation,
      authority: 'none', executed: false, resumeAllowed: false
    }));
    byId('study-history-output').textContent = JSON.stringify({ projectId, revision, entries,
      authority: 'none', executed: false, resumeAllowed: false }, null, 2);
  } catch (error) {
    if (studyHistoryGeneration === generation) byId('study-history-output').textContent =
      error?.code === 'CANCELLED' ? 'Inspection cancelled.' : error?.code === 'STALE_STUDY' ? 'Project changed; inspect again.' : 'History inspection unavailable.';
  } finally {
    if (studyHistoryGeneration === generation) { studyHistoryController = null; byId('study-history-cancel').disabled = true; }
  }
});
byId('study-history-cancel').addEventListener('click', () => clearStudyAttemptHistory('Inspection cancelled.'));
const gpuJsView = mountGpuJsWorkbench(byId('gpujs-workbench-panel'), {
  save: async (result, selected) => {
    requireValue(!busy && !evidenceSaving && selected(), 'Project is busy or changed.');
    const current = active(), {id, revision} = current.state.project;
    evidenceSaving = true;
    try {
      const saved = await saveGpuJsWorkbenchEvidence(current, result, id, revision, () => session === current && selected());
      if (session === current) showProjectState(current);
      return saved;
    } finally { evidenceSaving = false; }
  },
  list: async () => {
    const current = active(), revision = current.state.project.revision;
    const rows = await readGpuJsWorkbenchEvidence(current.document.authoredRecords);
    context(current, revision); return rows;
  }
});
window.addEventListener('pagehide', event => { if (!event.persisted) gpuJsView.dispose(); });
const generatedDiscoveryView = mountGeneratedDiscoveryInspector(byId('generated-discovery-panel'), {
  current: () => session, inspectSaved: inspectGeneratedDiscoveryEvidence, inspectPortable: inspectGeneratedDiscoveryPackage,
  exportPackage: exportGeneratedDiscoveryPackage, coverage: () => discoveryCampaign.coverage()
});
window.addEventListener('pagehide', event => { if (!event.persisted) generatedDiscoveryView.dispose(); });
const discoveryCampaign = mountGeneratedDiscoveryCampaign(byId('generated-discovery-campaign'), {
  current: () => session, createHost: () => createNativeGeneratedDiscovery({}), read: readIssuedGeneratedDiscovery,
  choices: declaredCandidateChoices, coverageChanged: () => generatedDiscoveryView.invalidate(),
  save: async (current, handle, id, revision, parent, selected) => {
    requireValue(!busy && !evidenceSaving && selected(), 'Project is busy or changed.');
    evidenceSaving = true;
    try { return await saveGeneratedDiscoveryEvidence(current, handle, id, revision, parent, selected); }
    finally { evidenceSaving = false; }
  },
  changed: current => { if (session === current) showProjectState(current); }
});
window.addEventListener('pagehide', event => { if (!event.persisted) discoveryCampaign.dispose(); });
let orbitalProjectId = null;
const orbitalView = mountOrbitalSource(byId('orbital-source-panel'), {
  save: async value => {
    requireValue(!busy && !evidenceSaving, 'The workbench is busy.');
    const current = active(), revision = current.state.project.revision, id = current.state.project.id;
    evidenceSaving = true;
    try {
      const saved = await saveNativeOrbitalEvidence(current, value, id, revision, null,
        () => session === current && current.state.project.id === id);
      if (saved.publicationAllowed) showProjectState(current);
      return 'Observation retained in ' + saved.projectId + ' · ' + saved.accepted + '.';
    } finally { evidenceSaving = false; }
  },
  inspectSaved: () => inspectNativeOrbitalEvidence(active().document.authoredRecords),
  compareSaved: async (record, signal) => {
    const checked = await inspectNativeOrbitalEvidence([record]);
    const entries = checked.entries.filter(row => row.status === 'integrity-checked-untrusted');
    requireValue(checked.executed === false && checked.authority === 'none' && entries.length === 1 &&
      entries[0].record.sha256 === record?.sha256, 'Saved orbital evidence is not integrity checked.');
    const request = entries[0].record.plan.request;
    requireValue(request.datasetId === 'materials-cloud-al-neutral' &&
      request.fieldId === 'neutral-electron-density' && request.indices.length > 0 &&
      request.indices.length <= 32 && request.indices.every(Number.isSafeInteger) &&
      new Set(request.indices).size === request.indices.length, 'Saved selection is outside the installed aluminium field.');
    return prepareWorkbenchOrbitalEvidence(request, signal);
  },
  exportPackage: () => {
    const current = active(), id = current.state.project.id, revision = current.state.project.revision;
    return exportNativeOrbitalResearchPackage(current, id, revision, () => session === current);
  }
});
window.addEventListener('pagehide', event => { if (!event.persisted) orbitalView.dispose(); });
let campaignView;
export const chainAView = mountChainA(byId('chain-a-panel'), { prefix: 'workbench-chain-a-', saveEvidence, exactCommand: exactChainFCommand,
  onStudyChange: () => campaignView?.invalidateComparison(),
  onCaptureChange: cids => { chainDView?.setCaptureOptions(cids); chainBView?.setCaptureOptions(cids); } });
chainBView = mountCapturedChainB(byId('chain-b-panel'), { prefix: 'workbench-chain-b-',
  getCapture: cid => chainAView.retainedCapture(cid), loadReplaySource: loadBReplaySource, isReplayCurrent,
  saveNativeEvidence: saveNativeBEvidence, saveReplayEvidence: saveBReplayEvidence });
const chainESource = createWorkbenchChainESource(() => session, text => hashText(text), current => showProjectState(current, false));
const chainEView = mountChainE(byId('chain-e-panel'), { prefix: 'workbench-chain-e-', saveEvidence, externalSource: chainESource,
  loadReplaySource: loadEReplaySource, isReplayCurrent, prepareReplay: prepareEReplay,
  compareReplay: compareChainEReplay, saveReplayEvidence: saveEReplayEvidence, saveNativeE: saveNativeEEvidence });
chainDView = mountChainD(byId('chain-d-panel'), { prefix: 'workbench-chain-d-', saveEvidence,
  exactCommand: exactChainFCommand,
  getCapture: cid => chainAView.retainedCapture(cid), loadReplaySource, isReplayCurrent,
  prepareReplay: prepareDReplay, compareReplay: compareChainDReplay, saveReplayEvidence, saveNativeEvidence: saveNativeDEvidence });
mountSyntheticThermal(byId('chain-thermal-panel'), { prefix: 'workbench-chain-thermal-', saveEvidence });
mountSyntheticCeramic(byId('chain-ceramic-panel'), { prefix: 'workbench-chain-ceramic-', saveEvidence });
mountSiliconCubicView(byId('silicon-cubic-panel'));
mountSiliconTransportReproduction(byId('silicon-transport-panel'));
mountSiliconDirectionalPrediction(byId('silicon-directional-panel'));
mountSiliconAggregate(byId('silicon-aggregate-panel'));
mountMgoEos(byId('mgo-eos-panel'));
mountMgoIndependent(byId('mgo-independent-panel'));
mountNist3452View(byId('nist-srm3452-panel'));
mountLiuResponseView(byId('liu-response-panel'));
mountSnSeSourceView(byId('snse-source-panel'));
mountStructuralCeramicView(byId('structural-ceramic-panel'));
mountMunroCeramic(byId('munro-ceramic-panel'));
mountLithiumNiobate(byId('lithium-niobate-panel'));
mountLithiumNiobateScreen(byId('lithium-niobate-screen-panel'));
mountSapphireDispersion(byId('sapphire-dispersion-panel'));
mountSapphireAbsorptionScreen(byId('sapphire-absorption-panel'));
mountSapphireOpticalScreen(byId('sapphire-optical-screen-panel'));
mountThermalSubstrateScreen(byId('thermal-substrate-screen-panel'));
mountHeatSpreader(byId('heat-spreader-panel'));
mountAlnThermal(byId('aln-thermal-panel'));
mountMgoSpecificStiffness(byId('mgo-specific-stiffness-panel'));
mountNist3451CalibrationView(byId('nist-srm3451-calibration-panel'));
mountSyntheticZT(byId('chain-zt-panel'), { prefix: 'workbench-chain-zt-', saveEvidence });
mountSyntheticSLME(byId('chain-slme-panel'), { prefix: 'workbench-chain-slme-', saveEvidence });
campaignView = mountChainCampaign(byId('chain-campaign-panel'), { prefix: 'workbench-campaign-', getAcquiredStudy: () => chainAView.campaignSnapshot(),
  saveEvidence, checkpointBuild: workbenchBuildIdentity.sha256 });
mountChainAGraph(byId('chain-a-graph-panel'), { prefix: 'workbench-chain-a-graph-', saveEvidence });
const display = (id, value) => { byId(id).textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2); };
function paragraph(parent, text) {
  const p = document.createElement('p'); p.textContent = text; parent.append(p);
}
function showStudies(read, structures = []) {
  const target = byId('study-data'); target.replaceChildren();
  if (!read.records.length) paragraph(target, 'No validated source study saved.');
  for (const value of read.records) {
    paragraph(target, 'Saved computed source study · ' + value.material.formulaLabel
      + ' · external phase mapping ' + value.material.externalPhaseMapping
      + ' · specimen and product form remain unknown.');
    for (const source of value.material.provenance.structure.sources) {
      paragraph(target, 'Source: ' + source.originalRecord + ' · ' + source.url + ' · ' + source.license);
    }
    for (const property of value.properties) {
      const scalar = property.value?.kind === 'scalar' ? property.value.value : null;
      const amount = scalar?.status === 'known' ? String(scalar.value) + ' ' + property.unit : 'Value unknown or non-scalar';
      const uncertainty = property.uncertainty?.kind === 'unknown' ? 'uncertainty unknown' : 'uncertainty recorded in details';
      paragraph(target, property.propertyId + ' · ' + amount + ' · ' + property.method.id + ' / '
        + property.method.version + ' · ' + uncertainty + ' · applicability unknown.');
    }
  }
  if (read.issues.length) paragraph(target, 'Some saved studies failed source revalidation. See record details.');
  display('study-raw', { ...read, structures });
}
function showReferences(routeRead, priceRead) {
  const target = byId('references'); target.replaceChildren();
  for (const route of routeRead.routes) {
    paragraph(target, route.source.title + ' · ' + route.source.license + ' · ' + route.source.doi
      + ' · documentary route; no measured accepted output or specimen join is established.');
  }
  for (const price of priceRead.references) {
    paragraph(target, price.publisher + ' · ' + price.geography + ' · ' + price.dataPeriod + ' · '
      + price.value + ' ' + price.unit + ' · annual average, not a site tariff. ' + price.attribution);
  }
  if (routeRead.issues.length || priceRead.issues.length) paragraph(target, 'Some references failed validation. See reference details.');
  display('references-raw', { routes: routeRead.routes, routeIssues: routeRead.issues, prices: priceRead.references, priceIssues: priceRead.issues });
}
function renderCostSummaries(target, summaries) {
  if (!summaries.length) paragraph(target, 'No verified comparisons saved.');
  for (const entry of summaries) {
    const summary = entry.summary;
    paragraph(target, 'Conditional study only. Actual cost is unknown and financial ranking is unavailable.');
    for (const projection of summary.conditionalEnergyCostProjections ?? []) {
      const label = projection.variant + ' assumptions · ';
      if (projection.status === 'abstained') { paragraph(target, label + projection.reason); continue; }
      const unit = projection.status === 'per-user-assumed-output-kg' ? ' per assumed output kg' : ' per declared batch';
      paragraph(target, label + projection.basis + ' · ' + projection.cases.map(item =>
        item.caseId + ': ' + summary.currency + ' ' + item.comparisonAmount + unit + ' (' + item.conditionalBatchAmount
        + ' per declared batch, including ' + item.sourceDerivedEnergy + ' price-derived energy cost and '
        + item.enteredNonEnergy + ' entered non-energy assumptions)').join(' · ')
        + ' · B−A: ' + projection.differenceBMinusA);
    }
  }
}
function showCost(verified) {
  const target = byId('cost-data'); target.replaceChildren();
  display('cost-raw', verified);
  requireValue(verified.valid && !verified.issues.length, 'Saved comparison history failed validation; no conditional result is available.');
  renderCostSummaries(target, verified.summaries);
}
function makeCostControls() {
  const container = byId('case-fields');
  function field(parent, name, label, numeric = false) {
    const wrapper = document.createElement('label'), input = document.createElement('input');
    wrapper.textContent = label + ' '; input.name = name; input.maxLength = 256;
    if (numeric) input.inputMode = 'decimal';
    wrapper.append(input); parent.append(wrapper);
  }
  function group(parent, title) {
    const box = document.createElement('fieldset'), legend = document.createElement('legend'), grid = document.createElement('div');
    legend.textContent = title; grid.className = 'grid'; box.append(legend, grid); parent.append(box); return grid;
  }
  for (const [prefix, label] of [['a.', 'Case A assumptions'], ['b.', 'Case B assumptions']]) {
    const box = group(container, label);
    field(box, prefix + 'label', 'Case label'); field(box, prefix + 'note', 'Assumptions note');
    const basis = group(container, label + ' · process and product basis');
    for (const [key, title] of basisFields) {
      field(basis, prefix + 'basis.' + key, title, key === 'batchInputQuantity');
      field(basis, prefix + 'basis.' + key + '.reason', title + ' rationale');
    }
    const annual = document.createElement('select'), annualLabel = document.createElement('label');
    annual.name = prefix + 'annual.status'; annualLabel.textContent = 'Annual output ';
    for (const [value, text] of [['unknown', 'Unknown'], ['one-off', 'One-off study'], ['not-applicable', 'Not applicable'], ['user-assumption', 'Assumed quantity']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = text; annual.append(option);
    }
    annualLabel.append(annual); basis.append(annualLabel);
    field(basis, prefix + 'annual.quantity', 'Annual quantity', true);
    field(basis, prefix + 'annual.unit', 'Annual unit');
    field(basis, prefix + 'annual.reason', 'Annual output rationale');
    field(basis, prefix + 'output', 'Assumed accepted output (kg)', true);
    field(basis, prefix + 'output.reason', 'Accepted output rationale');
    field(basis, prefix + 'capital', 'Equipment and capital allocation basis');
    field(basis, prefix + 'capital.reason', 'Allocation rationale');
    const energy = group(container, label + ' · EIA energy application');
    for (const [key, title, numeric] of [
      ['mapping.cents', 'Source cents per selected currency unit', true], ['mapping.reason', 'Currency mapping rationale'],
      ['period', 'Period applicability'], ['period.reason', 'Period rationale'],
      ['location', 'Location applicability'], ['location.reason', 'Location rationale'],
      ...variants.map(variant => ['energy.' + variant, 'Assumed kWh · ' + variant, true]), ['energy.reason', 'Energy rationale'],
    ]) field(energy, prefix + key, title, numeric);
    const costs = group(container, label + ' · non-energy amounts per declared batch');
    for (const category of nonEnergyCategories) {
      const title = category.replaceAll('-', ' ');
      for (const variant of variants) field(costs, prefix + 'cost.' + category + '.' + variant, title + ' · ' + variant, true);
      field(costs, prefix + 'cost.' + category + '.reason', title + ' rationale');
    }
  }
}
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
const hashBytes = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
const hashText = text => hashBytes(new TextEncoder().encode(text));
const packVersion = 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955';
const pack = { id: 'crystal:real:curated-v1', version: packVersion,
  manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' };
const siteRoot = new URL('../../../', import.meta.url);
const logicalRoot = new URL('/crystal-developer/', location.origin);
const synthetic = published.packs.find(item => item.id === 'crystal:synthetic:curated-v1' && item.content === 'synthetic');
requireValue(synthetic && synthetic.version === 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b' &&
  synthetic.manifestSHA256 === '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec' &&
  synthetic.basePath === 'packs/synthetic_' + synthetic.version + '/' && synthetic.manifestPath === 'manifest.json', 'Synthetic publication unavailable');
const baseURL = new URL('data-packs/packs/real_' + packVersion + '/', logicalRoot).href;
const syntheticURL = new URL('data-packs/' + synthetic.basePath, logicalRoot).href;
// Registry identities use the fixed logical prefix. Transport reads only the corresponding pinned local asset.
const allowedAssets = new Map(packAssets.map(asset => [new URL(asset.path, logicalRoot).href,
  { url: new URL(asset.path, siteRoot).href, sha256: asset.sha256 }]));
const pointers = { 'jarvis-curated@1': { ...pack, baseURL, manifestPath: 'manifest.json' },
  'tutorial-solid-state@1': { id: synthetic.id, version: synthetic.version, manifestSHA256: synthetic.manifestSHA256,
    baseURL: syntheticURL, manifestPath: synthetic.manifestPath } };
const registry = new CatalogueRegistry(location.origin, pointers, {
  async fetch(url, maxBytes, signal) {
    // Registry resolves and verifies the pinned manifest and each shard hash.
    const asset = allowedAssets.get(url);
    requireValue(asset && (url.startsWith(baseURL) || url.startsWith(syntheticURL)) &&
      new URL(url).origin === location.origin && new URL(asset.url).origin === location.origin && asset.url.startsWith(siteRoot.href), 'Unapproved source URL');
    const response = await fetch(asset.url, { credentials: 'omit', redirect: 'error', signal });
    requireValue(response.ok && response.url === asset.url && response.body, 'Source resource unavailable');
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) { await reader.cancel(); throw new Error('Source byte limit exceeded'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    requireValue(await hashBytes(bytes) === asset.sha256, 'Retained source bytes changed');
    return { status: response.status, url, bytes };
  },
  sha256: hashBytes, hashText, now: () => performance.now(),
  yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
  createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
  referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) },
}, ownedCatalogueContracts, { allowLoopbackTestOrigin: location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) });
mountNativeCommandConsole(byId('native-command-console'), registry, exactChainFCommand);
export { registry as workbenchCatalogues };
export const chainFClient = createDeclaredChainFClient(registry);
mountChainF(byId('chain-f-panel'), chainFClient, { prefix: 'workbench-chain-f-', saveEvidence, exactCommand: exactChainFCommand });
const candidateView = mountCandidateProposals(byId('candidate-proposals-panel'), { choices: declaredCandidateChoices, run: runDeclaredCandidateProposal,
  screen: runDeclaredCandidateScreen, terminal: runDeclaredCandidateTerminal, terminalDemo: declaredTerminalDemo,
  reviewTerminal: issueTerminalSourceFitRecord,
  canSaveTerminal: result => { try { readIssuedCandidateTerminal(result); return true; } catch { return false; } },
  saveTerminal: async (result, parent) => {
    requireValue(!busy && !evidenceSaving, 'The workbench is busy.');
    const current = active(), { id, revision } = current.state.project;
    evidenceSaving = true;
    try {
      const saved = await saveCandidateTerminalEvidence(current, result, id, revision, parent, () => session === current);
      if (saved.publicationAllowed) showProjectState(current);
      return saved;
    } finally { evidenceSaving = false; }
  },
  inspectTerminal: async () => {
    const current = active(), { id, revision } = current.state.project;
    const inspected = await inspectCandidateTerminalEvidence(current.document.authoredRecords);
    requireValue(session === current && current.state.project.id === id && current.state.project.revision === revision, 'Project changed');
    return inspected;
  },
  exportTerminal: async () => {
    requireValue(!busy && !evidenceSaving, 'The workbench is busy.');
    const current = active(), { id, revision } = current.state.project;
    evidenceSaving = true;
    try { return await exportCandidateTerminalResearchPackage(current, id, revision, () => session === current); }
    finally { evidenceSaving = false; }
  }
});
window.addEventListener('pagehide', event => { if (!event.persisted) candidateView.dispose(); });
// The native registry accepts HTTPS or an explicitly permitted loopback origin.
// This local workbench is served from loopback. No public deployment is configured here.
let cataloguePromise;
function openCatalogue() {
  if (!cataloguePromise) {
    cataloguePromise = registry.open('jarvis-curated@1', {
      budget: { maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 30000 },
    }).catch(error => { cataloguePromise = undefined; throw error; });
  }
  return cataloguePromise;
}
mountBandSlice(byId('band-slice'));
const qeProjwfcView = mountQeProjwfc(byId('qe-projwfc'));
window.addEventListener('pagehide', event => { if (!event.persisted) qeProjwfcView.dispose(); });
mountMolecularCompatibility(byId('molecular-compatibility'));
const researchCampaignCustodyView = mountResearchCampaignCustody(byId('research-campaign-custody'));
window.addEventListener('pagehide', event => { if (!event.persisted) researchCampaignCustodyView.dispose(); });
const retainedPlaneView = mountRetainedPlaneView(byId('retained-plane-panel'), { current: () => session, openCatalogue,
  prepareRestore: text => projectRestore.prepareInspection(text),
  changed: current => showProjectState(current) });
window.addEventListener('pagehide', event => { if (!event.persisted) retainedPlaneView.dispose(); });
const periodicReferenceInspector = mountPeriodicReferenceInspector(byId('retained-plane-panel'));
window.addEventListener('pagehide', event => { if (!event.persisted) periodicReferenceInspector.dispose(); });
const vaspProcarIngress = mountVaspProcarIngress(byId('vasp-procar-ingress'));
window.addEventListener('pagehide', event => { if (!event.persisted) vaspProcarIngress.dispose(); });
const phaseId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:phase';
const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';
let scene;
function clearScene() {
  scene?.clear();
  display('scene-state', 'Save and reopen the exact study to inspect its scene.');
}
byId('scene-reset').addEventListener('click', () => scene?.reset());
byId('scene-in').addEventListener('click', () => scene?.zoom(1.2));
byId('scene-out').addEventListener('click', () => scene?.zoom(0.8));
const backend = new NativeIndexedDbProjectBackend();
const store = createOwnedProjectStore(backend, { hash: hashText, timestamp: () => new Date().toISOString() });
const projectRestore = mountProjectRestore(byId('project-restore-panel'), { store,
  compatibility: blankDocument,
  openProject: id => { byId('project-id').value = id; byId('open').click(); } });
window.addEventListener('pagehide', event => { if (!event.persisted) projectRestore.dispose(); });
const money = new FinancialArithmetic();
let studyRecords = [], routes = [], prices = [], flowInputs = [], flowGeneration = 0;
let recoveryGeneration = 0, recoveryContext = null;
function clearMgoRecovery() {
  recoveryGeneration++;
  byId('mgo-recovery-result').replaceChildren();
  delete byId('mgo-recovery-result').dataset.result;
  display('mgo-recovery-status', 'No projection calculated.');
}
function active() { requireValue(session, 'Open or create a project first'); return session; }
function context(current, revision) {
  requireValue(session === current && current.state.project.revision === revision, 'Project changed; reopen before saving');
}
function showProjectState(current, refreshExternal = true) {
  clearStudyAttemptHistory();
  clearStudyComparison();
  cafesView?.projectChanged(current);
  retainedPlaneView.projectChanged();
  const project = current.state.project;
  clearMgoRecovery();
  if (recoveryContext && (recoveryContext.session !== current || recoveryContext.id !== project.id ||
      recoveryContext.revision !== project.revision)) recoveryContext = null;
  gpuJsView.projectChanged();
  generatedDiscoveryView.invalidate();
  discoveryCampaign.projectChanged(current);
  if (orbitalProjectId !== project.id) { orbitalView.invalidate(); orbitalProjectId = project.id; }
  display('project-state', project.id + ' · revision ' + project.revision + ' · ' + current.state.durability
    + (current.state.unsaved ? ' · unsaved' : '')
    + (current.state.warning ? ' · ' + current.state.warning : ''));
  byId('project-id').value = project.id;
  clearRetainedDisplay();
  if (refreshExternal) chainEView.refreshExternal();
}
function clearRetainedDisplay() {
  chainDView?.invalidateReplaySource();
  chainEView?.invalidateReplaySource();
  chainBView?.invalidateReplaySource();
  savedChainEvidence = []; evidenceRevision = null;
  byId('retained-chain-select').replaceChildren();
  display('retained-chain-data', 'Inspect saved evidence explicitly.');
  byId('retained-chain-package').value = ''; byId('retained-project-text').value = '';
  display('retained-d-replay', 'Inspect saved replay receipts explicitly.');
  display('retained-e-replay', 'Inspect saved replay receipts explicitly.');
  display('retained-b-replay', 'Inspect saved replay receipts explicitly.');
}
function isReplayCurrent(source) {
  return Boolean(source && session && session.state.project.id === source.container.id &&
    session.state.project.revision === source.container.revision && evidenceRevision === source.container.revision &&
    savedChainEvidence[Number(byId('retained-chain-select').value)]?.sha256 === source.recordSHA256);
}
async function loadReplaySource() {
  const current = active(), revision = current.state.project.revision;
  requireValue(evidenceRevision === revision, 'Inspect the current project evidence first.');
  const record = savedChainEvidence[Number(byId('retained-chain-select').value)];
  requireValue(record?.owner === 'chain-d', 'Select an acquired D record first.');
  const source = await readChainDReplaySource(current, revision, record.sha256, workbenchBuildIdentity);
  context(current, revision);
  requireValue(isReplayCurrent(source), 'Saved selection changed.');
  return source;
}
async function prepareDReplay(source) {
  requireValue(isReplayCurrent(source), 'Saved selection changed.');
  const current = active(), revision = current.state.project.revision;
  const handle = await prepareChainDReplay(current, source, workbenchBuildIdentity);
  context(current, revision);
  requireValue(isReplayCurrent(source), 'Saved selection changed.');
  return handle;
}
async function loadEReplaySource() {
  const current = active(), revision = current.state.project.revision;
  requireValue(evidenceRevision === revision, 'Inspect the current project evidence first.');
  const record = savedChainEvidence[Number(byId('retained-chain-select').value)];
  requireValue(record?.owner === 'chain-e', 'Select an external E record first.');
  const source = await readChainEReplaySource(current, revision, record.sha256, workbenchBuildIdentity);
  context(current, revision);
  requireValue(isReplayCurrent(source), 'Saved selection changed.');
  return source;
}
async function loadBReplaySource() {
  const current = active(), revision = current.state.project.revision;
  requireValue(evidenceRevision === revision, 'Inspect the current project evidence first.');
  const record = savedChainEvidence[Number(byId('retained-chain-select').value)];
  requireValue(record?.owner === 'chain-b', 'Select a captured B record first.');
  const source = await readChainBReplaySource(current, revision, record.sha256);
  context(current, revision);
  requireValue(isReplayCurrent(source), 'Saved selection changed.');
  return source;
}
async function saveNativeBEvidence(getResult, choiceSeed = null) {
  requireValue(!busy && !evidenceSaving, 'The workbench is busy.');
  const current = active(), revision = current.state.project.revision;
  evidenceSaving = true;
  try {
    const result = getResult(); context(current, revision);
    const saved = await saveChainBNativeEvidence(current, revision, result,
      () => session === current && current.state.project.revision === revision, choiceSeed);
    showProjectState(current);
    return 'Fresh B evidence retained · ' + saved.accepted + '.';
  } finally { evidenceSaving = false; }
}
async function saveBReplayEvidence(source, getResult, choiceSeed = null) {
  requireValue(!busy && !evidenceSaving && isReplayCurrent(source), 'Saved replay source changed.');
  const current = active(), revision = current.state.project.revision;
  evidenceSaving = true;
  try {
    const result = getResult(); context(current, revision);
    const saved = await saveChainBReplay(current, revision, source, result, () => isReplayCurrent(source), choiceSeed);
    showProjectState(current);
    return 'B replay evidence and lineage retained · ' + saved.accepted + '.';
  } finally { evidenceSaving = false; }
}
async function prepareEReplay(source) {
  requireValue(isReplayCurrent(source), 'Saved selection changed.');
  const current = active(), revision = current.state.project.revision;
  const handle = await prepareChainEReplay(current, source, workbenchBuildIdentity);
  context(current, revision);
  requireValue(isReplayCurrent(source), 'Saved selection changed.');
  return handle;
}
async function saveEReplayEvidence(source, getResult) {
  requireValue(!busy && !evidenceSaving && isReplayCurrent(source), 'Saved replay source changed.');
  const current = active(), revision = current.state.project.revision, id = current.state.project.id;
  evidenceSaving = true;
  try {
    const result = getResult();
    context(current, revision);
    requireValue(isReplayCurrent(source), 'Saved replay selection changed.');
    const saved = await saveChainEReplay(current, revision, source, result, workbenchBuildIdentity, () => isReplayCurrent(source));
    showProjectState(current);
    return 'E replay evidence retained in ' + id + ' · ' + saved.accepted + '.';
  } finally { evidenceSaving = false; }
}
async function saveNativeEEvidence(getResult) {
  requireValue(!busy && !evidenceSaving, 'The workbench is busy.');
  const current = active(), revision = current.state.project.revision;
  evidenceSaving = true;
  try {
    const result = getResult();
    context(current, revision);
    const saved = await saveChainENativeEvidence(current, revision, result, workbenchBuildIdentity,
      () => session === current && current.state.project.revision === revision);
    showProjectState(current);
    return 'Native E evidence and build binding retained · ' + saved.accepted + '.';
  } finally { evidenceSaving = false; }
}
async function saveReplayEvidence(source, getResult) {
  requireValue(!busy && !evidenceSaving && isReplayCurrent(source), 'Saved replay source changed.');
  const current = active(), revision = current.state.project.revision, id = current.state.project.id;
  evidenceSaving = true;
  try {
    const result = getResult();
    context(current, revision);
    requireValue(isReplayCurrent(source), 'Saved replay selection changed.');
    const saved = await saveChainDReplay(current, revision, source, result, workbenchBuildIdentity, () => isReplayCurrent(source));
    showProjectState(current);
    return 'Replay evidence retained in ' + id + ' · ' + saved.accepted + '.';
  } finally { evidenceSaving = false; }
}
async function saveNativeDEvidence(getResult) {
  requireValue(!busy && !evidenceSaving, 'The workbench is busy.');
  const current = active(), revision = current.state.project.revision;
  evidenceSaving = true;
  try {
    const result = getResult();
    context(current, revision);
    const saved = await saveChainDNativeEvidence(current, revision, result, workbenchBuildIdentity,
      () => session === current && current.state.project.revision === revision);
    showProjectState(current);
    return 'Native D evidence and build binding retained · ' + saved.accepted + '.';
  } finally { evidenceSaving = false; }
}
async function saveEvidence(owner, getPortable) {
  requireValue(!busy && !evidenceSaving, 'The workbench is busy.');
  const current = active(), revision = current.state.project.revision, id = current.state.project.id;
  evidenceSaving = true;
  try {
    const portable = await getPortable();
    context(current, revision);
    const saved = await saveRetainedChainEvidence(current, revision, owner, portable);
    showProjectState(current);
    return 'Evidence retained in ' + id + ' · ' + saved.accepted + '.';
  } finally { evidenceSaving = false; }
}
async function blankDocument() {
  const source = '', inputs = {};
  return { source: { documentId: 'document:source-workbench', revision: 1, source, hash: await hashText(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hashText(JSON.stringify(inputs)) },
    packs: [pack], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
function options(id, values, label) {
  const select = byId(id), previous = select.value;
  select.replaceChildren();
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value.id; option.textContent = label(value); select.append(option);
  }
  if (values.some(value => value.id === previous)) select.value = previous;
}
async function refresh() {
  cafesView?.projectChanged(session);
  clearScene();
  clearMgoRecovery(); recoveryContext = null;
  if (!session) return;
  const current = session, project = current.state.project, records = current.document.authoredRecords;
  const routeRead = await resolveMgoLiteratureRouteReferences(records, hashText);
  const priceRead = await resolveMgoEiaIndustrialPriceReferences(records, project.id, ownedCatalogueContracts, hashText);
  const readStudy = new SharedMaterialStudySession(current, openCatalogue, hashText, read => {
    studyRecords = read.records;
    showStudies(read);
  });
  studyRecords = [];
  await readStudy.refreshSharedMaterialStudyReadback();
  requireValue(session === current && current.state.project.revision === project.revision, 'Project changed during readback');
  routes = routeRead.routes; prices = priceRead.references;
  recoveryContext = { session: current, id: project.id, revision: project.revision, routes };
  await readFlowInputs(current);
  requireValue(session === current && current.state.project.revision === project.revision, 'Project changed during flow readback');
  for (const id of ['route-a', 'route-b']) options(id, routes, value => value.source.title);
  for (const id of ['price-a', 'price-b']) options(id, prices, value => value.geography + ' · ' + value.dataPeriod + ' · ' + value.value + ' cents/kWh');
  showProjectState(current);
  showReferences(routeRead, priceRead);
  display('cost-data', 'Read verified comparisons to view conditional summaries.');
}
async function run(action) {
  if (evidenceSaving) {
    display('status', 'Evidence save in progress. Project actions are blocked until it finishes.');
    return;
  }
  if (busy) return;
  busy = true;
  const buttons = [...document.querySelectorAll('button')].filter(button => !button.closest('[data-independent-chain-view], #project-restore-panel, #pubchem-mmff94-panel'));
  buttons.forEach(button => { if (!['cancel-molecule', 'cancel-cod'].includes(button.id)) button.disabled = true; });
  try {
    display('status', 'Working…');
    await action();
    if (byId('status').textContent === 'Working…') display('status', 'Completed.');
  }
  catch (error) { display('status', String(error?.message ?? error)); }
  finally {
    busy = false;
    buttons.forEach(button => { button.disabled = false; });
    byId('cancel-molecule').disabled = !moleculeRequest;
    byId('cancel-cod').disabled = !codRequest;
    byId('chain-a-acquire-cancel').disabled = !cohortRequest;
    syncCodInspect(); syncChainAUse(); syncIdentityCapture();
  }
}
function on(id, action) { byId(id).addEventListener('click', () => { void run(action); }); }
on('inspect-chain-evidence', async () => {
  chainDView?.invalidateReplaySource();
  chainEView?.invalidateReplaySource();
  chainBView?.invalidateReplaySource();
  const current = active(), revision = current.state.project.revision;
  const records = await readRetainedChainEvidence(current);
  context(current, revision);
  savedChainEvidence = records; evidenceRevision = revision;
  options('retained-chain-select', records.map((record, index) => ({ id: String(index), record })),
    item => item.record.owner + ' · ' + item.record.sha256);
  display('retained-chain-data', records.map(({ owner, trust, originClaim, sha256, packageSHA256, binding }) =>
    ({ owner, trust, originClaim, sha256, packageSHA256, binding })));
  byId('retained-chain-package').value = '';
});
byId('retained-chain-select').addEventListener('change', () => {
  chainDView?.invalidateReplaySource(); chainEView?.invalidateReplaySource(); chainBView?.invalidateReplaySource();
});
on('inspect-b-replay', async () => {
  const current = active(), revision = current.state.project.revision;
  const receipts = await readChainBReplayReceipts(current, revision);
  context(current, revision);
  display('retained-b-replay', receipts);
});
on('inspect-d-replay', async () => {
  const current = active(), revision = current.state.project.revision;
  const receipts = await readChainDReplayReceipts(current, revision);
  context(current, revision);
  display('retained-d-replay', receipts);
});
on('inspect-e-replay', async () => {
  const current = active(), revision = current.state.project.revision;
  const receipts = await readChainEReplayReceipts(current, revision);
  context(current, revision);
  display('retained-e-replay', receipts);
});
on('show-chain-package', async () => {
  const current = active();
  requireValue(evidenceRevision === current.state.project.revision, 'Inspect the current revision first.');
  const record = savedChainEvidence[Number(byId('retained-chain-select').value)];
  requireValue(record, 'Select retained evidence first.');
  byId('retained-chain-package').value = record.packageText;
});
on('export-chain-project-text', async () => {
  const current = active(), revision = current.state.project.revision;
  const text = await current.export();
  context(current, revision);
  byId('retained-project-text').value = text;
});
on('create', async () => {
  const title = byId('title').value.trim();
  requireValue(title, 'Enter a project title');
  const id = 'project:' + crypto.randomUUID();
  const doc = await blankDocument();
  await store.create(id, title, doc);
  session = await WorkbenchProjectSession.open(store, id, title, doc);
  detectorView.invalidateProject();
  candidateView.invalidate();
  await refresh();
});
on('open', async () => {
  const id = byId('project-id').value.trim();
  const existing = await store.open(id); // Never create a project on a mistyped ID.
  session = await WorkbenchProjectSession.open(store, id, existing.project.title, await blankDocument());
  detectorView.invalidateProject();
  candidateView.invalidate();
  await refresh();
});
function studySession(current) {
  return new SharedMaterialStudySession(current, openCatalogue, hashText, read => {
    studyRecords = read.records; showStudies(read);
  });
}
on('study', async () => {
  const current = active();
  await studySession(current).saveSharedMaterialStudy({ phaseId, structureId, requestedConditions: {} }, current.state.project.revision);
  await refresh();
});
on('read-study', async () => {
  clearScene();
  const current = active(), revision = current.state.project.revision, study = studySession(current);
  await study.refreshSharedMaterialStudyReadback();
  requireValue(studyRecords.length, 'No validated saved study');
  const resolved = [];
  for (const record of studyRecords) {
    const structure = await study.readSharedMaterialStudyStructure(current.state.project.id, current.state.project.revision, record.bindingSHA256);
    resolved.push({ record, structure });
  }
  showStudies({ records: studyRecords, issues: [] }, resolved);
  const exact = resolved.filter(item => item.record.material.structureId === structureId
    && item.record.material.phaseId === phaseId);
  requireValue(exact.length === 1, 'The exact pinned JVASP-116 study is not uniquely available.');
  context(current, revision);
  try {
    scene = createSavedStudyScene(byId('saved-scene'), structureId);
    const result = scene.show(exact[0].structure);
    display('scene-state', result.atoms + ' source atoms · unit cell in Å · ' + result.transformation);
  } catch (error) {
    clearScene(); display('scene-state', String(error.message)); throw error;
  }
});
on('example-flow', async () => {
  const form = byId('flow-form');
  const { acknowledged, ...values } = nominalProcessExample;
  for (const [name, value] of Object.entries(values)) form.elements.namedItem(name).value = value;
  form.elements.namedItem('acknowledged').checked = acknowledged;
  clearFlowAssessment();
  display('status', 'Synthetic inputs loaded for review. Validate and save explicitly.');
});
on('example-cost', async () => {
  const form = byId('cost-form');
  const fields = { currency: 'USD', priceDate: '2025-12-31', location: 'Synthetic location', rationale: 'Conditional test only.' };
  for (const [index, prefix] of ['a.', 'b.'].entries()) {
    const put = (key, value) => { fields[prefix + key] = value; };
    for (const [key] of basisFields) {
      put('basis.' + key, key === 'batchInputQuantity' ? '1' : 'Synthetic ' + key);
      put('basis.' + key + '.reason', 'Synthetic basis.');
    }
    put('annual.status', 'one-off'); put('annual.reason', 'Synthetic one-off.');
    put('output', index ? '20' : '10'); put('output.reason', 'Synthetic output.');
    put('capital', 'Per batch'); put('capital.reason', 'Synthetic allocation.');
    put('mapping.cents', '100'); put('mapping.reason', 'Synthetic USD mapping.');
    put('period', 'Hypothetical period'); put('period.reason', 'Synthetic applicability.');
    put('location', 'Hypothetical location'); put('location.reason', 'Synthetic applicability.');
    for (const variant of variants) put('energy.' + variant, '1000');
    put('energy.reason', 'Synthetic kWh.');
    nonEnergyCategories.forEach((category, categoryIndex) => {
      for (const variant of variants) put('cost.' + category + '.' + variant, String((categoryIndex + index + 1) * 10));
      put('cost.' + category + '.reason', 'Synthetic amount.');
    });
  }
  for (const [name, value] of Object.entries(fields)) form.elements.namedItem(name).value = value;
  display('status', 'Synthetic assumptions loaded for review. Select saved route and price references before saving.');
});
on('save-route', async () => {
  const current = active(), { id, revision } = current.state.project;
  const routeId = byId('route').value === 'batch' ? mgoRouteReferenceId : mgoDolomiteRouteReferenceId;
  const route = await sealMgoLiteratureRouteReference(hashText, routeId);
  const prior = current.document.authoredRecords.filter(value => value.kind === 'literature-process-route-reference' && value.id === routeId);
  requireValue(prior.length <= 1 && (!prior.length || (await verifyMgoLiteratureRouteReference(prior[0], hashText)
    && canonicalPackJson(prior[0]) === canonicalPackJson(route))), 'Saved route is invalid or conflicting');
  context(current, revision); requireValue(current.state.project.id === id, 'Project changed');
  await current.appendAuthoredRecords(revision, prior.length ? [] : [route]); await refresh();
});
byId('route').addEventListener('change', clearMgoRecovery);
byId('mgo-recovery-form').addEventListener('input', clearMgoRecovery);
byId('mgo-recovery-form').addEventListener('change', clearMgoRecovery);
byId('mgo-recovery-form').addEventListener('submit', event => event.preventDefault());
byId('mgo-recovery-calculate').addEventListener('click', async () => {
  clearMgoRecovery();
  const generation = recoveryGeneration, snapshot = recoveryContext;
  const selected = () => snapshot && recoveryContext === snapshot && session === snapshot.session &&
    session.state.project.id === snapshot.id && session.state.project.revision === snapshot.revision &&
    byId('route').value === 'dolomite' && recoveryGeneration === generation;
  try {
    requireValue(selected(), 'Select and save the Teioualt dolomite route in the active project.');
    const matching = snapshot.routes.filter(route => route.id === mgoDolomiteRouteReferenceId);
    requireValue(matching.length === 1, 'Save and validate the Teioualt dolomite route first.');
    const route = matching[0];
    const result = await projectDeclaredMgoRecovery({
      routeReference: { id: route.id, bindingSHA256: route.bindingSHA256 },
      feed: { status: 'user-assumption', material: 'Teioualt dolomite ore', basis: 'MgO-mass-in-dolomite-ore',
        value: byId('mgo-recovery-mass').value, unit: byId('mgo-recovery-unit').value,
        rationale: byId('mgo-recovery-reason').value },
      productBasis: 'MgO-mass-in-synthesized-powder',
    });
    if (!selected()) return;
    const target = byId('mgo-recovery-result'), source = result.reported.source;
    paragraph(target, 'Reported recovery: ' + result.reported.recoveryRate.value + '% · ' + result.reported.recoveryRate.basis);
    paragraph(target, 'Modeled MgO in synthesized powder: ' + result.modeledRecoveredMgO.value + ' kg (conditional on the entered assumption).');
    paragraph(target, source.authors.join(', ') + ' · ' + source.title + ' · ' + source.doi + ' · ' + source.license + ' · ' + source.licenseUrl);
    display('mgo-recovery-status', 'Conditional projection complete. Nothing was saved.');
    target.dataset.result = JSON.stringify(result);
  } catch (error) {
    if (recoveryGeneration === generation) display('mgo-recovery-status', 'Projection unavailable: ' + String(error.message ?? error));
  }
});
on('save-price', async () => {
  const current = active(), { id, revision } = current.state.project;
  await saveMgoEiaIndustrialPriceReference({
    referenceId: byId('price').value === 'national' ? mgoEiaIndustrialPriceReferenceId : mgoEiaMassachusettsPriceReferenceId,
    renderedProjectId: id, renderedProjectRevision: revision, getState: () => current.state,
    getAuthoredRecords: () => current.document.authoredRecords,
    appendAuthoredRecords: (rev, records) => current.appendAuthoredRecords(rev, records),
    refreshReadback: async () => (await resolveMgoEiaIndustrialPriceReferences(current.document.authoredRecords, id, ownedCatalogueContracts, hashText)).references,
    contracts: ownedCatalogueContracts, hashText, ensureActive: () => requireValue(session === current, 'Project changed'),
  });
  await refresh();
});
function clearFlowAssessment() {
  flowGeneration++; byId('flow-data').replaceChildren(); display('flow-raw', '');
}
async function readFlowInputs(current) {
  clearFlowAssessment();
  const project = current.state.project, previous = byId('flow-input').value;
  const read = await resolveMgoProcessFlowInputs(current.document.authoredRecords, project.id, routes, hashText);
  context(current, project.revision);
  flowInputs = read.inputs.filter(value => value.routeReference.id === mgoRouteReferenceId);
  options('flow-input', flowInputs, value => value.scenario.id);
  if (flowInputs.some(value => value.id === previous)) byId('flow-input').value = previous;
  const target = byId('flow-data');
  if (read.issues.length) paragraph(target, 'Some saved model inputs failed source or history validation and cannot be assessed.');
  return read;
}
function renderFlowDeclarations(target, record) {
  const scenario = record.scenario;
  const operation = scenario.operations[0], fractions = operation.recipe.steps[0].fractions;
  const feed = operation.feeds[0].amount, requested = scenario.targets[0].withdrawals[0].amount;
  paragraph(target, 'Saved model ' + scenario.id + ' · input declarations only. Assessment results are transient and are not saved.');
  paragraph(target, 'Mg(OH)2 feed: ' + feed.value + ' ' + feed.unit
    + ' · requested MgO: ' + requested.value + ' ' + requested.unit);
  for (const role of ['conversion', 'recovery', 'acceptance', 'purity']) {
    const value = fractions[role];
    paragraph(target, role + ' · ' + (value?.status === 'known'
      ? value.value + ' · ' + value.basis + ' · ' + (value.evidence?.status ?? 'evidence unknown')
      : 'unknown' + (value?.reasons?.length ? ' · ' + value.reasons.join('; ') : '')));
  }
  paragraph(target, 'Minimum product purity: ' + scenario.targets[0].spec.minimumPurity
    + ' · route binding ' + record.routeReference.bindingSHA256);
  const limitations = scenario.stocks[0].species.composition.provenance?.limitations ?? [];
  if (Array.isArray(limitations) && limitations.length) paragraph(target, 'Input provenance and rationale: ' + limitations.join('; '));
}
function flowRoute(current) {
  const route = routes.filter(value => value.id === mgoRouteReferenceId);
  requireValue(route.length === 1, 'Save and validate the Glinski Batch II route first.');
  return route[0];
}
function flowPort(current) {
  const route = flowRoute(current), { id, revision } = current.state.project;
  return {
    renderedProjectId: id, renderedProjectRevision: revision,
    routeId: route.id, routeBindingSHA256: route.bindingSHA256,
    getState: () => current.state, getAuthoredRecords: () => current.document.authoredRecords,
    getRoutes: () => routes, hashText, ensureActive: () => requireValue(session === current, 'Project changed'),
  };
}
on('save-flow', async () => {
  clearFlowAssessment();
  const current = active(), fields = new FormData(byId('flow-form'));
  const form = Object.fromEntries(fields); form.acknowledged = fields.has('acknowledged');
  const draft = createNominalMgoCalcinationDraft(form), port = flowPort(current);
  const saved = await saveMgoProcessFlowInput({ ...port, draft,
    appendAuthoredRecords: (revision, records) => current.appendAuthoredRecords(revision, records),
    refreshReadback: async () => (await resolveMgoProcessFlowInputs(current.document.authoredRecords,
      current.state.project.id, routes, hashText)).inputs,
  });
  await refresh(); byId('flow-input').value = saved.record.id;
  paragraph(byId('flow-data'), 'Model inputs saved. Select Assess to compute a transient conditional result.');
});
on('read-flow', async () => {
  clearFlowAssessment();
  const read = await readFlowInputs(active());
  requireValue(!read.issues.length, 'Some saved model inputs failed validation.');
  requireValue(flowInputs.length, 'No validated Batch II model inputs are saved.');
  const selected = flowInputs.find(value => value.id === byId('flow-input').value);
  requireValue(selected, 'Select a validated Batch II model input.');
  renderFlowDeclarations(byId('flow-data'), selected);
  display('flow-raw', selected);
});
byId('flow-input').addEventListener('change', clearFlowAssessment);
byId('flow-form').addEventListener('input', clearFlowAssessment);
on('assess-flow', async () => {
  clearFlowAssessment();
  const current = active(), port = flowPort(current), inputId = byId('flow-input').value, generation = flowGeneration;
  requireValue(flowInputs.some(value => value.id === inputId), 'Select a validated Batch II model input.');
  let assessed;
  try { assessed = await assessSavedMgoProcessFlowInput({ ...port, inputId,
    assess(scenario, context) {
      const reactionRecords = new Map(scenario.operations.flatMap(operation =>
        operation.reaction ? [[operation.reaction.id, operation.reaction]] : []));
      return assessR1Product(scenario, { ...context, reactionRecords },
        { contracts: ownedReactionContracts, createRational: () => new RationalArithmetic() });
    },
  }); } catch (error) {
    throw new Error((error?.code ? error.code + ' · ' : '') + String(error?.message ?? error));
  }
  requireValue(generation === flowGeneration && byId('flow-input').value === inputId,
    'Model selection or form changed. Assess the saved input again.');
  const target = byId('flow-data'), result = assessed.result;
  const route = flowRoute(current);
  paragraph(target, 'Documentary route: ' + route.source.title + ' · ' + route.source.doi
    + ' · source terms: ' + route.source.license + ' · binding ' + route.bindingSHA256);
  paragraph(target, 'Conditional formula-level assessment · ' + assessed.record.scenario.id
    + ' · project revision ' + assessed.revision + '. No measured yield, quality or operating conditions are established.');
  for (const stream of result.flow.streams) {
    const amount = stream.amount ? stream.amount.value + ' ' + stream.amount.unit : 'unknown';
    paragraph(target, stream.id + ' · ' + stream.category + ' · ' + amount
      + (stream.mass ? ' · ' + stream.mass.value + ' kg' : ' · mass unknown'));
  }
  for (const [name, check] of Object.entries(result.checks)) {
    paragraph(target, name + ' · ' + check.status + (check.reasons.length ? ' · '
      + check.reasons.map(reason => reason.code + ': ' + reason.message).join('; ') : ''));
  }
  paragraph(target, 'Results are transient. User fractions are conditional assumptions. The source does not establish recovery, acceptance, purity, mass, equipment or kinetics for this model.');
  display('flow-raw', { record: assessed.record, result });
});
on('save-cost', async () => {
  const current = active(), { id, revision } = current.state.project;
  const selections = ['a', 'b'].map(suffix => ({
    route: routes.find(value => value.id === byId('route-' + suffix).value),
    price: prices.find(value => value.id === byId('price-' + suffix).value),
  }));
  const fields = Object.fromEntries(new FormData(byId('cost-form')));
  const input = applyCostForm(createCostDraft(id, selections), fields);
  const plan = () => planVerifiedMgoRouteCostScenarioComparisonAppend(current.document.authoredRecords, id, input, money, hashText, ownedCatalogueContracts);
  const first = await plan();
  context(current, revision);
  const comparison = first.created ? await sealMgoRouteCostScenarioComparison(input, Number(first.record.version), money, hashText) : first.record;
  const latest = await plan();
  context(current, revision);
  const { bindingSHA256: _digest, ...body } = comparison;
  requireValue(first.created === latest.created && canonicalPackJson(first.record) === canonicalPackJson(latest.record)
    && (!first.created || canonicalPackJson(body) === canonicalPackJson(latest.record)), 'Comparison changed during validation');
  await current.appendAuthoredRecords(revision, first.created ? [comparison] : []);
  const verified = await verifyMgoRouteCostScenarioComparisonHistory(current.document.authoredRecords, id, money, hashText, ownedCatalogueContracts);
  requireValue(verified.valid && verified.comparisons.some(value => value.bindingSHA256 === comparison.bindingSHA256),
    'Save may have persisted, but readback failed; reopen the project');
  showProjectState(current);
  showCost(verified);
});
on('read-cost', async () => {
  const current = active();
  const verified = await verifyMgoRouteCostScenarioComparisonHistory(current.document.authoredRecords, current.state.project.id, money, hashText, ownedCatalogueContracts);
  showCost(verified);
});
on('export-project', async () => {
  const current = active(), project = current.state.project;
  const text = await current.export();
  context(current, project.revision);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'crystal-project.json';
  document.body.append(link);
  try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
});
function clearReplay() { byId('replay-data').replaceChildren(); display('replay-raw', ''); }
byId('replay-file').addEventListener('change', clearReplay);
async function showReplay(text, stillSelected = () => true) {
  const result = await replayPortableSourceStudy(text, await openCatalogue(), hashText);
  requireValue(stillSelected(), 'Snapshot selection changed. Validate again.');
  const target = byId('replay-data');
  paragraph(target, 'Declared snapshot ' + result.originalProjectId + ' · revision ' + result.revision
    + ' · original ID is binding context only. The active project is unchanged.');
  for (const study of result.studies) {
    paragraph(target, 'Revalidated source study · ' + study.material.formulaLabel
      + ' · ' + study.material.structureId + ' · external phase mapping ' + study.material.externalPhaseMapping
      + ' · physical specimen and product form remain unknown.');
    for (const source of study.material.provenance.structure.sources) {
      paragraph(target, 'Source: ' + source.originalRecord + ' · ' + source.url + ' · ' + source.license);
    }
  }
  renderCostSummaries(target, result.summaries);
  for (const input of result.flowInputs) renderFlowDeclarations(target, input);
  display('replay-raw', result);
}
on('replay-saved', async () => {
  clearReplay();
  const current = active(), project = current.state.project;
  const text = await current.export();
  context(current, project.revision);
  await showReplay(text, () => session === current && current.state.project.revision === project.revision);
});
on('replay-project', async () => {
  clearReplay();
  const file = byId('replay-file').files[0];
  requireValue(file && file.size <= 8 * 1024 * 1024, 'Choose a portable JSON file within the 8 MiB limit.');
  await showReplay(await file.text(), () => byId('replay-file').files[0] === file);
});
let schinkeGeneration = 0, schinkeRequest;
function clearSchinke() {
  schinkeGeneration++;
  schinkeRequest?.abort();
  schinkeRequest = undefined;
  byId('schinke-data').replaceChildren(); display('schinke-raw', '');
}
byId('schinke-nm').addEventListener('input', clearSchinke);
byId('schinke-vacuum').addEventListener('change', clearSchinke);
async function readSchinkeBytes(signal) {
  const url = new URL('../../../solar-reference/schinke-2015-silicon-alpha-table-i.json', import.meta.url);
  requireValue(url.origin === location.origin, 'Only the retained local source is available.');
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal });
  requireValue(response.ok && response.url === url.href && response.body, 'Retained source unavailable.');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 18070) { await reader.cancel(); throw new Error('Retained source exceeds its byte bound.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
on('schinke-inspect', async () => {
  clearSchinke();
  const generation = schinkeGeneration, wavelength = byId('schinke-nm').value;
  requireValue(byId('schinke-vacuum').checked, 'Explicit vacuum interpretation is required; the source medium is unspecified.');
  const controller = new AbortController();
  schinkeRequest = controller;
  const timer = setTimeout(() => controller.abort(), 12000);
  let result;
  try {
    result = await inspectSchinkeKnot(await readSchinkeBytes(controller.signal), wavelength, 'treat-source-nm-as-vacuum');
  } finally {
    clearTimeout(timer);
    if (schinkeRequest === controller) schinkeRequest = undefined;
  }
  requireValue(generation === schinkeGeneration, 'Source request changed. Inspect again.');
  const target = byId('schinke-data');
  paragraph(target, result.source.title + ' · DOI ' + result.source.doi + ' · ' + result.source.license);
  paragraph(target, result.sourceContext.response + ' · 295 K · isotropic crystalline silicon. '
    + 'Source wavelength medium unspecified; vacuum is a caller assumption.');
  if (result.sample.status === 'known') {
    paragraph(target, result.sourceSample.wavelengthNm + ' nm · source α '
      + result.sourceSample.alphaCmInverse + ' cm⁻¹ · normalized ' + result.sample.value + ' ' + result.sample.unit);
    paragraph(target, 'Relative expanded uncertainty (k=2): '
      + result.sourceSample.relativeExpandedUncertaintyPercent + '%. No covariance or standard uncertainty is derived.');
  } else {
    paragraph(target, 'No exact source value available · ' + result.sample.reason + '. No interpolation or extrapolation.');
  }
  paragraph(target, 'Physical specimen, thickness, doping and gap values remain unknown. Source input only; SLME and cell results are unqualified.');
  paragraph(target, 'Comparison scope: ' + result.comparisonScope + '. No modeled performance or measured module efficiency is supplied.');
  for (const [name, boundary] of Object.entries(result.comparisonBoundary)) {
    paragraph(target, name + ' · ' + boundary.status + ' · ' + boundary.basis);
  }
  paragraph(target, 'No cost evaluation or exact modeled-power denominator is bound to this source inspection.');
  display('schinke-raw', result);
});
// Explicit public data acquisition. A superseded request cannot replace the view.
let cohortRequest, cohortGeneration = 0, captureGeneration = 0;
function stopCohortAcquisition() {
  ++cohortGeneration; cohortRequest?.abort(); cohortRequest = undefined;
  byId('chain-a-acquire-cancel').disabled = true;
}
// Both capture producers and source clearing share publication ownership.
function supersedeChainACapture() {
  if (cohortRequest) display('chain-a-acquire-status', 'Acquisition superseded. Prior view retained.');
  ++captureGeneration; stopCohortAcquisition();
  handoffPending = false; syncChainAUse();
  return captureGeneration;
}
byId('chain-a-acquire-cancel').addEventListener('click', () => {
  if (!cohortRequest) return;
  cohortRequest.abort(); byId('chain-a-acquire-cancel').disabled = true;
  display('chain-a-acquire-status', 'Cancellation requested. Waiting for retained outcomes.');
});
byId('chain-a-cids').addEventListener('input', () => {
  if (cohortRequest) {
    stopCohortAcquisition();
    display('chain-a-acquire-status', 'Request changed. Prior view retained.');
  }
});
byId('chain-a-acquire').addEventListener('click', async () => {
  const captureToken = supersedeChainACapture();
  const token = cohortGeneration;
  try {
    const cids = validateDataCids(byId('chain-a-cids').value.split(',').map(x => x.trim()));
    const controller = new AbortController(); cohortRequest = controller;
    byId('chain-a-acquire-cancel').disabled = false;
    display('chain-a-acquire-status', 'Acquiring ' + cids.length + ' public records.');
    const capture = await acquireSelectedChainACohort(cids, controller.signal);
    if (captureToken !== captureGeneration || token !== cohortGeneration) return;
    if (controller.signal.aborted) {
      const completed = capture.records.filter(record => !('unavailable' in record) || record.unavailable.code !== 'CANCELLED').length;
      if (completed) {
        chainAView.setCapture(capture);
        display('chain-a-acquire-status', 'Acquisition cancelled. Retained ' + completed + ' of ' + capture.records.length + ' requested outcomes.');
      } else display('chain-a-acquire-status', 'Acquisition cancelled. Prior view retained.');
      return;
    }
    chainAView.setCapture(capture);
    display('chain-a-acquire-status', 'Retained ' + capture.records.length + ' requested outcomes. Run Chain A explicitly.');
  } catch (error) {
    if (token === cohortGeneration) display('chain-a-acquire-status', 'Acquisition rejected: ' + error.message);
  } finally {
    if (token === cohortGeneration) {
      cohortRequest = undefined; byId('chain-a-acquire-cancel').disabled = true;
    }
  }
});

let moleculeResults = [], moleculeRequest, moleculeImageUrl, retainedMolecule;
const molecularLevels = mountMolecularLevels(byId('molecular-levels-panel'), () => {
  const cid = byId('molecule-result').value;
  return retainedMolecule?.id === cid ? { cid, record: retainedMolecule } : null;
}, async result => {
  const { records: [record] } = await prepareWorkbenchChainACapture(result);
  return { record, geometry: await projectPubChemCapture(record) };
});
window.addEventListener('pagehide', () => molecularLevels.selectionChanged());
let handoffPending = false;
function syncChainAUse() { byId('chain-a-use').disabled = !retainedMolecule || handoffPending; }
function clearChainASelection() {
  molecularLevels.selectionChanged();
  retainedMolecule = undefined; supersedeChainACapture();
  chainAView.setCapture(null, 'Select and retrieve a matching 3D PubChem SDF first.');
  syncChainAUse();
}
byId('chain-a-use').addEventListener('click', async () => {
  const result = retainedMolecule;
  if (!result) return;
  const token = supersedeChainACapture(); handoffPending = true; syncChainAUse();
  try {
    const capture = await prepareWorkbenchChainACapture(result);
    if (token === captureGeneration && result === retainedMolecule) chainAView.setCapture(capture);
  } catch (error) {
    if (token === captureGeneration && result === retainedMolecule) chainAView.setCapture(null, error.message);
  } finally {
    if (token === captureGeneration) { handoffPending = false; syncChainAUse(); }
  }
});
function clearDepiction() {
  const image = byId('molecule-image');
  image.onload = image.onerror = null;
  image.removeAttribute('src'); image.hidden = true;
  if (moleculeImageUrl) URL.revokeObjectURL(moleculeImageUrl);
  moleculeImageUrl = undefined;
  byId('molecule-image-data').replaceChildren();
}
function clearMolecule() {
  byId('molecule-data').replaceChildren(); display('molecule-raw', ''); clearDepiction(); clearChainASelection();
}
async function requestMolecule(action) {
  const controller = new AbortController(); moleculeRequest = controller;
  byId('cancel-molecule').disabled = false;
  try { await action(controller.signal); }
  finally { if (moleculeRequest === controller) moleculeRequest = undefined; byId('cancel-molecule').disabled = true; }
}
byId('cancel-molecule').addEventListener('click', () => moleculeRequest?.abort());
byId('molecule-query').addEventListener('input', () => {
  moleculeRequest?.abort(); moleculeResults = []; byId('molecule-result').replaceChildren(); clearMolecule();
});
byId('molecule-result').addEventListener('change', () => { moleculeRequest?.abort(); clearMolecule(); });
on('molecule-search', async () => {
  clearMolecule(); moleculeResults = []; byId('molecule-result').replaceChildren();
  const query = byId('molecule-query').value;
  await requestMolecule(async signal => {
    const found = await searchPubChemMolecules(query, { signal });
    requireValue(!signal.aborted && byId('molecule-query').value === query, 'Molecule search cancelled or changed.');
    moleculeResults = found;
    options('molecule-result', found, row => 'CID ' + row.id + ' · ' + row.title + (row.metadata?.formula ? ' · ' + row.metadata.formula : ''));
    if (!found.length) paragraph(byId('molecule-data'), 'No matching PubChem records returned.');
    else paragraph(byId('molecule-data'), 'Select a CID and retrieve its SDF. Direct CID entries are checked on retrieval.');
  });
});
on('molecule-load', async () => {
  clearMolecule();
  const cid = byId('molecule-result').value;
  requireValue(moleculeResults.some(row => row.id === cid), 'Search and select a PubChem result first.');
  await requestMolecule(async signal => {
    const result = await loadPubChemMolecule(cid, { signal });
    requireValue(!signal.aborted && byId('molecule-result').value === cid, 'Molecule selection changed.');
    const target = byId('molecule-data');
    paragraph(target, 'PubChem CID ' + cid + ' · ' + result.metadata.geometryType + ' · ' + result.identityCheck);
    paragraph(target, result.metadata.coordinateUnits + ' · retrieved ' + result.metadata.retrievedAt + ' · ' + result.license);
    const link = document.createElement('a'); link.href = result.sourceUrl; link.textContent = 'PubChem compound record ' + cid; target.append(link);
    display('molecule-raw', result.data); retainedMolecule = result; molecularLevels.selectionChanged(); syncChainAUse();
  });
});
let identityCapture;
const pubchemMMFF94 = mountPubChemMMFF94(byId('pubchem-mmff94-panel'));
let savedMMFF94 = [], savedMMFF94Context = null;
let displayedStudy, comparisonController;
function clearStudyComparison() {
  comparisonController?.abort();
  comparisonController = displayedStudy = undefined;
  byId('mmff94-recompute').disabled = true;
  byId('mmff94-stop-recompute').disabled = true;
  display('mmff94-comparison', 'Show a saved study first.');
}
byId('mmff94-saved-select').addEventListener('change', () => {
  clearStudyComparison();
  display('mmff94-saved-data', 'Selection changed. Show the chosen study first.');
});
byId('mmff94-stop-recompute').onclick = () => comparisonController?.abort('cancel');
byId('mmff94-recompute').onclick = async () => {
  const original = displayedStudy, selected = savedMMFF94Context;
  const current = () => original && original === displayedStudy && selected === savedMMFF94Context &&
    selected.current === session && session.state.project.revision === selected.revision &&
    savedMMFF94[Number(byId('mmff94-saved-select').value)] === original;
  if (!current() || comparisonController) return;
  const abort = new AbortController();
  comparisonController = abort;
  const running = () => current() && comparisonController === abort;
  const deadline = setTimeout(() => abort.abort('timeout'), 30000);
  byId('mmff94-recompute').disabled = true;
  byId('mmff94-stop-recompute').disabled = false;
  display('mmff94-comparison', 'Rechecking the captured input for CID ' + original.cid + '.');
  try {
    const prepared = await preparePubChemMMFF94Input(original.capture, original.cid, true);
    if (!running()) return;
    abort.signal.throwIfAborted();
    requireValue(prepared.status === 'input-ready' && prepared.provenance.propertiesSha256 === original.binding.propertiesSHA256,
      'Captured identity did not match.');
    display('mmff94-comparison', 'Recalculating CID ' + original.cid + ' with the current browser worker.');
    const result = await runOpenChemLibMMFF94(prepared.input, { signal: abort.signal });
    if (!running()) return;
    const fresh = await createPubChemMMFF94Study(original.capture, original.cid, prepared.input, result);
    if (!running()) return;
    abort.signal.throwIfAborted();
    display('mmff94-comparison', { cid: original.cid, originalStudySHA256: original.sha256,
      ...comparePubChemMMFF94Studies(original, fresh), originalRuntimeVerified: false,
      independentValidation: false, saved: false, providerRequested: false });
  } catch {
    if (running()) display('mmff94-comparison', abort.signal.aborted ?
      (abort.signal.reason === 'timeout' ? 'Recalculation timed out.' : 'Recalculation cancelled.') :
      'Calculation or comparison failed. Check the retained input and the installed MMFF94 runtime.');
  } finally {
    clearTimeout(deadline);
    if (comparisonController === abort) {
      comparisonController = undefined;
      byId('mmff94-recompute').disabled = !current();
      byId('mmff94-stop-recompute').disabled = true;
    }
  }
};
let savedDescriptors = [], descriptorContext = null;
on('mmff94-save-descriptor', async () => {
  const descriptor = pubchemMMFF94.descriptor(), current = active();
  requireValue(descriptor, 'Run the descriptor explicitly first.');
  const saved = await saveMMFF94Descriptor(current, descriptor, () => session === current && pubchemMMFF94.isDescriptorCurrent(descriptor));
  pubchemMMFF94.markDescriptorSaved(descriptor);
  if (session === current) { showProjectState(current); display('status', 'MMFF94 descriptor retained · ' + saved.accepted + ' · ' + saved.sha256); }
});
on('mmff94-descriptor-list', async () => {
  const current = active(), revision = current.state.project.revision;
  const read = await inspectMMFF94Descriptors(current.document.authoredRecords); context(current, revision);
  savedDescriptors = read.entries.filter(e => e.status !== 'invalid').map(e => e.record);
  descriptorContext = { current, revision };
  options('mmff94-descriptor-select', savedDescriptors.map((r, i) => ({ id: String(i), r })), x => x.r.studySHA256 + ' · ' + x.r.sha256);
  display('mmff94-descriptor-data', savedDescriptors.length + ' verified caller-unverified descriptors; ' + (read.entries.length - savedDescriptors.length) + ' invalid. No execution.');
});
on('mmff94-descriptor-show', async () => {
  requireValue(descriptorContext, 'Read saved descriptors first.'); context(descriptorContext.current, descriptorContext.revision);
  const record = savedDescriptors[Number(byId('mmff94-descriptor-select').value)]; requireValue(record, 'Select a descriptor.');
  display('mmff94-descriptor-data', { ...record, executed: false });
});
on('mmff94-save', async () => {
  const study = pubchemMMFF94.completed();
  requireValue(study, 'Complete an explicit MMFF94 run first.');
  const current = active();
  const saved = await savePubChemMMFF94Study(current, study, () => session === current && pubchemMMFF94.isCurrent(study));
  pubchemMMFF94.markSaved(study);
  if (session === current) {
    showProjectState(current);
    display('status', 'MMFF94 study retained · ' + saved.accepted + ' · ' + saved.sha256);
  }
});
on('mmff94-list', async () => {
  clearStudyComparison();
  const current = active(), revision = current.state.project.revision;
  const read = await inspectPubChemMMFF94Studies(current.document.authoredRecords); context(current, revision);
  savedMMFF94 = read.entries.filter(e => e.status !== 'invalid').map(e => e.record);
  savedMMFF94Context = { current, revision };
  options('mmff94-saved-select', savedMMFF94.map((r, i) => ({ id: String(i), r })), item => 'CID ' + item.r.cid + ' · ' + item.r.sha256);
  display('mmff94-saved-data', savedMMFF94.length + ' verified caller-unverified studies; ' +
    (read.entries.length - savedMMFF94.length) + ' invalid. Select Show to inspect. No solver ran.');
});
on('mmff94-show', async () => {
  requireValue(savedMMFF94Context, 'Read studies from the open project first.');
  context(savedMMFF94Context.current, savedMMFF94Context.revision);
  const record = savedMMFF94[Number(byId('mmff94-saved-select').value)];
  requireValue(record, 'No saved study selected.');
  clearStudyComparison();
  displayedStudy = record;
  byId('mmff94-recompute').disabled = false;
  display('mmff94-comparison', 'CID ' + record.cid + ' ready for an explicit current-build calculation.');
  display('mmff94-saved-data', { cid: record.cid, input: record.input, result: record.result,
    binding: record.binding, sha256: record.sha256, trust: record.trust, executed: false });
});
const packageField = byId('mmff94-package');
let packageEdit = 0;
packageField.addEventListener('input', () => {
  packageEdit++;
  display('mmff94-package-status', packageField.value ? 'Text edited. Inspect this version before relying on it.' : 'No package inspected.');
});
on('mmff94-export', async () => {
  const original = packageField.value, ticket = packageEdit;
  const current = active();
  const text = await exportPubChemMMFF94Project(current, () => session === current);
  requireValue(ticket === packageEdit && packageField.value === original, 'Package draft changed. Export stopped.');
  packageEdit++;
  packageField.value = text;
  display('mmff94-package-status', 'Inert project package prepared locally. Review before sharing.');
});
on('mmff94-inspect-package', async () => {
  const text = packageField.value, ticket = packageEdit;
  display('mmff94-package-status', 'Checking this package locally.');
  let read;
  try { read = await inspectPubChemMMFF94ProjectPackage(text); }
  catch (error) {
    if (ticket === packageEdit && text === packageField.value)
      display('mmff94-package-status', 'Inspection failed. No contents were imported or executed.');
    throw error;
  }
  requireValue(ticket === packageEdit && text === packageField.value, 'Package changed during inspection.');
  display('mmff94-package-status', { projectId: read.projectId, revision: read.revision, packageSHA256: read.packageSHA256,
    disclosure: read.disclosure, imported: read.imported, authority: read.authority,
    studies: read.studies.entries.map(e => e.status === 'invalid' ? { status: 'invalid' } :
      { status: e.status, cid: e.record.cid, sha256: e.record.sha256, capturedCount: e.record.capture.cids.length }),
    descriptors: read.descriptors.entries.map(e => e.status === 'invalid' ? { status: 'invalid' } :
      { status: e.status, studySHA256: e.record.studySHA256, sha256: e.record.sha256 }),
    replayBaselines: read.replayBaselines.entries.map(e => e.status === 'invalid' ? { status: 'invalid' } :
      { status: e.status, studySHA256: e.record.study.sha256, runtimeFormat: e.record.runtime.format, sha256: e.record.sha256 }),
    replayResults: read.replayResults.entries.map(e => e.status === 'invalid' ? { status: 'invalid' } :
      { status: e.status, originalBaselineSHA256: e.record.originalBaselineSHA256,
        grade: e.record.comparison.grade, sha256: e.record.sha256 }), executed: false });
});
function syncIdentityCapture() { byId('identity-save').disabled = !identityCapture; }
function clearIdentityCapture() {
  identityCapture = undefined;
  pubchemMMFF94.setCapture(null);
  byId('identity-save').disabled = true;
  byId('identity-raw').value = '';
  display('identity-status', 'No companion capture.');
}
byId('identity-cids').addEventListener('input', () => {
  moleculeRequest?.abort(); clearIdentityCapture();
  display('identity-list-status', 'List edited. Capture again to use these IDs.');
});
on('identity-add', async () => {
  const cid = byId('molecule-result').value, list = byId('identity-cids');
  const feedback = message => display('identity-list-status', message);
  if (!moleculeResults.some(row => row.id === cid)) return feedback('Search and select a PubChem result first.');
  let ordered;
  try { ordered = list.value.trim() ? validatePubChemIdentityCids(list.value.split(',').map(item => item.trim())) : []; }
  catch { return feedback('Correct the list first. Enter up to 16 distinct, positive numeric CIDs separated by commas.'); }
  if (ordered.includes(cid)) return feedback('CID ' + cid + ' is already in the list.');
  if (ordered.length >= 16) return feedback('All 16 places are filled. Remove a CID before adding another.');
  ordered.push(cid);
  clearIdentityCapture();
  list.value = ordered.join(',');
  feedback('Added CID ' + cid + '. ' + ordered.length + ' of 16 selected. Capture the list when ready.');
});
on('identity-selected', async () => {
  const cid = byId('molecule-result').value;
  requireValue(moleculeResults.some(row => row.id === cid), 'Search and select a PubChem CID first.');
  clearIdentityCapture(); byId('identity-cids').value = cid;
  display('identity-list-status', 'Selected only CID ' + cid + '. Capture when ready.');
});
on('identity-capture', async () => {
  clearIdentityCapture();
  const input = byId('identity-cids').value;
  const cids = validatePubChemIdentityCids(input.split(',').map(value => value.trim()));
  await requestMolecule(async signal => {
    const capture = await acquirePubChemIdentityCapture(cids, { signal });
    requireValue(!signal.aborted && byId('identity-cids').value === input, 'Capture cancelled or CID selection changed.');
    identityCapture = capture;
    pubchemMMFF94.setCapture(capture);
    const captured = capture.records.filter(row => row.sdf.status === 'captured' && row.properties.status === 'captured').length;
    display('identity-status', captured + ' of ' + cids.length + ' have both provider representations. Inspect CID checks and limitations.');
    byId('identity-raw').value = JSON.stringify(capture, null, 2);
    byId('identity-save').disabled = false;
  });
});
on('identity-save', async () => {
  requireValue(identityCapture, 'Capture a companion first.');
  const current = active(), { id, revision } = current.state.project;
  const checked = await inspectPubChemIdentityCapture(identityCapture);
  context(current, revision);
  const existing = current.document.authoredRecords.filter(row => row.format === checked.capture.format);
  requireValue(existing.length < 32, 'Companion record limit reached.');
  const appended = await current.appendAuthoredRecords(revision, [checked.capture]);
  if (session === current) {
    showProjectState(current);
    display('identity-status', 'Retained inert companion in ' + id + ' at revision ' + appended.state.project.revision + ' · ' + appended.accepted);
  }
});
on('molecule-depict', async () => {
  clearDepiction();
  const cid = byId('molecule-result').value;
  requireValue(moleculeResults.some(row => row.id === cid), 'Search and select a PubChem result first.');
  await requestMolecule(async signal => {
    const result = await loadPubChemDepiction(cid, { signal });
    requireValue(!signal.aborted && byId('molecule-result').value === cid, 'Molecule selection changed.');
    const image = byId('molecule-image'), target = byId('molecule-image-data');
    moleculeImageUrl = URL.createObjectURL(new Blob([result.data], { type: result.mediaType }));
    image.alt = 'PubChem 2D depiction of CID ' + cid;
    image.onload = () => { image.hidden = false; };
    image.onerror = () => { clearDepiction(); display('status', 'The provider PNG could not be displayed.'); };
    paragraph(target, 'PubChem CID ' + cid + ' · provider-supplied 2D depiction · retrieved ' + result.retrievedAt);
    paragraph(target, result.identityCheck + ' ' + result.license + ' This image does not establish physical 3D geometry.');
    const link = document.createElement('a'); link.href = result.sourceUrl; link.textContent = 'PubChem compound record ' + cid; target.append(link);
    image.src = moleculeImageUrl;
  });
});
let codResults = [], codRequest, codNativeGeneration = 0;
function syncCodInspect() {
  byId('cod-inspect').disabled = busy || !codResults.some(row => row.id === byId('cod-result').value);
}
function clearCodNative() {
  codNativeGeneration++;
  byId('cod-native-data').replaceChildren();
  display('cod-native-raw', '');
  byId('cod-native-source-details').hidden = true;
  byId('cod-native-source-text').textContent = '';
  byId('cod-native-file').value = '';
}
function clearCodRecord() { byId('cod-data').replaceChildren(); display('cod-raw', ''); clearCodNative(); }
async function requestCod(action) {
  const controller = new AbortController(); codRequest = controller;
  byId('cancel-cod').disabled = false;
  try { await action(controller.signal); }
  finally { if (codRequest === controller) codRequest = undefined; byId('cancel-cod').disabled = true; }
}
byId('cancel-cod').addEventListener('click', () => codRequest?.abort());
byId('cod-query').addEventListener('input', () => {
  codRequest?.abort(); codResults = []; byId('cod-result').replaceChildren(); clearCodRecord(); syncCodInspect();
});
byId('cod-result').addEventListener('change', () => { codRequest?.abort(); clearCodRecord(); syncCodInspect(); });
on('cod-search', async () => {
  clearCodRecord(); codResults = []; byId('cod-result').replaceChildren();
  const query = byId('cod-query').value;
  await requestCod(async signal => {
    const found = await searchCodCrystals(query, { signal });
    requireValue(!signal.aborted && byId('cod-query').value === query, 'COD search cancelled or changed.');
    codResults = found;
    options('cod-result', found, row => 'COD ' + row.id + ' · ' + (row.metadata.reducedFormula ?? 'formula unknown'));
    paragraph(byId('cod-data'), found.length ? 'Select a COD record to inspect its source fields.' : 'No matching COD records returned.');
  });
});
on('cod-inspect', async () => {
  clearCodRecord();
  const id = byId('cod-result').value, selected = codResults.find(row => row.id === id);
  requireValue(selected, 'Search and select a COD record first.');
  await requestCod(async signal => {
    const { record, decision } = await selectCodPeriodicGeometry({ id,
      formula: selected.metadata.reducedFormula ?? selected.metadata.chemicalFormula }, { signal });
    const sourceFieldsSHA256 = await hashText(JSON.stringify(record.sourceFields));
    requireValue(!signal.aborted && byId('cod-result').value === id, 'COD selection changed.');
    const target = byId('cod-data'), f = record.sourceFields;
    paragraph(target, 'COD ' + id + ' · ' + (f.chemical_formula_reduced ?? 'formula unknown')
      + ' · source updated ' + (f.last_modified ?? 'unknown') + ' · API ' + (record.apiVersion ?? 'unknown'));
    paragraph(target, record.identityCheck + ' ' + record.license + ' Retrieved ' + record.retrievedAt + '.');
    paragraph(target, 'Sites: ' + (f.nsites ?? 'unknown') + ' · periodic dimensions: ' + (f.nperiodic_dimensions ?? 'unknown')
      + ' · dimension types: ' + (f.dimension_types ? JSON.stringify(f.dimension_types) : 'unknown') + '.');
    paragraph(target, decision.eligible
      ? 'Ordered 3D geometry passed the periodic input checks · ' + decision.geometry.coordinateKind + '.'
      : 'Periodic input unavailable · ' + decision.reasons.map(reason => reason.replaceAll('_', ' ').toLowerCase()).join(', ') + '.');
    paragraph(target, 'Selected source-field representation SHA-256 · ' + sourceFieldsSHA256 + '.');
    paragraph(target, record.units + ' No coordinates are reconstructed. Physical specimen and property applicability are not established.');
    for (const [label, value] of [['Source lattice vectors (angstrom)', f.lattice_vectors],
      ['Source Cartesian positions (angstrom)', f.cartesian_site_positions],
      ['Source fractional positions (cell fractions)', f.fractional_site_positions],
      ['Source species at sites', f.species_at_sites], ['Source species', f.species]]) {
      const heading = document.createElement('h3'), content = document.createElement('pre');
      heading.textContent = label; content.textContent = value == null ? 'Unknown or not supplied' : JSON.stringify(value, null, 2);
      target.append(heading, content);
    }
    const link = document.createElement('a'); link.href = record.sourceUrl; link.textContent = 'COD record and original attribution ' + id; target.append(link);
    display('cod-raw', { record, decision, sourceFieldsSHA256 });
  });
});
byId('cod-native-file').addEventListener('change', async event => {
  const token = ++codNativeGeneration, id = byId('cod-result').value;
  const selected = codResults.find(row => row.id === id);
  const file = event.currentTarget.files?.[0];
  const target = byId('cod-native-data');
  target.replaceChildren();
  display('cod-native-raw', '');
  byId('cod-native-source-details').hidden = true;
  byId('cod-native-source-text').textContent = '';
  if (!file) return;
  try {
    requireValue(selected, 'Search and select a COD record before attaching native CIF evidence.');
    requireValue(/\.(?:cif|mmcif)$/iu.test(file.name) && Number.isSafeInteger(file.size)
      && file.size > 0 && file.size <= 2 * 1024 * 1024, 'Choose a nonempty CIF or mmCIF no larger than 2 MiB.');
    const bytes = await file.arrayBuffer();
    requireValue(bytes.byteLength === file.size, 'CIF file size changed while reading.');
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const evidence = await inspectCodNativeCifEvidence({ id,
      formula: selected.metadata.reducedFormula ?? selected.metadata.chemicalFormula,
      fileName: file.name, text });
    requireValue(token === codNativeGeneration && byId('cod-result').value === id
      && codResults.some(row => row.id === id), 'COD selection changed while reading the local CIF.');
    const source = evidence.nativeSource;
    paragraph(target, 'Local CIF retained beside selected COD ' + id + ' · ' + source.sourceBytes
      + ' UTF-8 bytes · SHA-256 ' + source.sourceSHA256 + '.');
    paragraph(target, 'Identity: ' + source.identityStatus + ' · declared COD ID: '
      + (source.declaredCodId ?? 'not supplied') + ' · declared formula: '
      + (source.declaredFormula ?? 'not supplied') + '. Rights: ' + source.rights + '.');
    paragraph(target, 'Source cell tokens are retained verbatim, including uncertainty notation. Parsed sites remain in parser order before any XYZ conversion ('
      + source.orderedSites.length + ' sites).');
    const cell = document.createElement('pre'); cell.textContent = source.cellTokenLines.join('\n'); target.append(cell);
    const sites = document.createElement('pre'); sites.textContent = JSON.stringify(source.orderedSites.slice(0, 200), null, 2); target.append(sites);
    byId('cod-native-source-text').textContent = source.sourceText;
    byId('cod-native-source-details').hidden = false;
    display('cod-native-raw', { selectedRecord: evidence.selectedRecord, nativeSource: {
      ...source, sourceText: '[retained in local source text details]', orderedSites: undefined,
    }, limitations: evidence.limitations });
  } catch (error) {
    if (token === codNativeGeneration) paragraph(target,
      'Unable to inspect local CIF: ' + (error instanceof Error ? error.message : 'Unknown error'));
  }
});
makeCostControls();

import { mountNist3452CalibrationView } from './nist-srm3452-calibration-view.mjs';
mountNist3452CalibrationView(byId('nist-srm3452-calibration-panel'));
import { mountAbsorberComparison } from './absorber-comparison-view.mjs';
import { createSyntheticAbsorberComparisonEvidence } from './absorber-comparison-example.mjs';
export const absorberComparisonView = mountAbsorberComparison(byId('absorber-comparison-panel'));
void createSyntheticAbsorberComparisonEvidence().then(evidence => absorberComparisonView.updateHostEvidence(evidence));
