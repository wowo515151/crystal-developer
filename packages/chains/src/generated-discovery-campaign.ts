import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { freezeChain } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';
import { runDeclaredCandidateProposal, runIssuedDeclaredCandidateTerminal, captureDeclaredTerminalConfiguration, declaredTerminalSource,
  type DeclaredCandidateRequest, type DeclaredTerminalConfiguration } from './candidate-proposal-service.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';
import { modelData, tableData, type AdmittedModel, type AdmittedTable } from '../../models/src/admission.ts';
import { prepareHypotheticalFeatures } from '../../models/src/features.ts';
import { assessPhotovoltaicCandidate, type PVCandidateRequest, type PVAssessment } from '../../models/src/photovoltaic-candidate.ts';
import { assessThermoelectricCandidate, type ThermoelectricBinding } from '../../models/src/thermoelectric-candidate.ts';
import { assessCeramicCandidate, type CeramicBinding } from '../../models/src/ceramic-candidate.ts';
import type { CompositionDescriptorProfile } from '../../models/src/composition-descriptors.ts';

export const generatedDiscoveryMethod = 'generated-discovery-campaign@1';
export type DiscoveryDomain = 'photovoltaic' | 'thermoelectric' | 'ceramic';
export interface DiscoveryRequest {
  method: typeof generatedDiscoveryMethod;
  id: string;
  entries: { id: string; domain: DiscoveryDomain; selection: DeclaredCandidateRequest }[];
}
type Proposal = Awaited<ReturnType<typeof runDeclaredCandidateProposal>>;
type Decision = Proposal['batch']['decisions'][number];
type Outcome = 'missing-evidence' | 'duplicate' | 'unchanged-source' | 'out-of-domain' | 'cancelled' | 'budget' | 'pending';
interface PVReceipt {
  candidateId: string; geometrySHA256: string; inputSHA256: string; modelSHA256: string;
  features: Awaited<ReturnType<typeof prepareHypotheticalFeatures>>; assessment: PVAssessment | null;
}
interface PVBinding {
  model: AdmittedModel; table?: AdmittedTable; compositionDescriptorProfile?: CompositionDescriptorProfile;
  conditions: Record<string, number>; context: Record<string, string>;
  request: Omit<PVCandidateRequest, 'candidateId' | 'inputSHA256'>;
}
type TEPayload = Awaited<ReturnType<typeof assessThermoelectricCandidate>>;
interface TEReceipt { candidateId: string; geometrySHA256: string; inputSHA256: string; assessment: TEPayload }
type CampaignBinding = { pv?: PVBinding; te?: ThermoelectricBinding; ceramic?: CeramicBinding; terminal?: DeclaredTerminalConfiguration };
interface DiscoveryBindings { pv?: PVBinding; te?: ThermoelectricBinding; ceramic?: CeramicBinding; terminal?: DeclaredTerminalConfiguration }
interface CeramicReceipt { candidateId: string; geometrySHA256: string; inputSHA256: string; assessment: Awaited<ReturnType<typeof assessCeramicCandidate>> }
interface DecisionRow { outcome: Outcome | 'assessed' | 'assessment-failed'; decision: Decision | null; candidateId: string | null; reason: string; pv?: PVReceipt; te?: TEReceipt; ceramic?: CeramicReceipt }
interface EntryRow {
  id: string; domain: DiscoveryDomain; requestSHA256: string; status: 'complete' | 'cancelled' | 'pending' | 'failed';
  proposal: Proposal | null; decisions: DecisionRow[]; reason: string | null;
  terminal?: { status: 'evaluated'; selectedCandidateIds: string[]; excludedCandidateIds: string[];
    result: Awaited<ReturnType<typeof runIssuedDeclaredCandidateTerminal>> } |
    { status: 'not-run' | 'failed'; selectedCandidateIds: string[]; excludedCandidateIds: string[]; reason: string };
}
const issued = new WeakMap<object, { request: DiscoveryRequest; rows: EntryRow[]; binding?: CampaignBinding }>();
/** Read-only evidence from an actual live issuance. This grants no resume or model authority. */
export function readIssuedGeneratedDiscovery(handle: unknown) {
  if (!handle || typeof handle !== 'object' || !issued.has(handle)) return fail('NATIVE_HANDLE_REQUIRED');
  return (handle as Awaited<ReturnType<typeof perform>>).evidence;
}
const hash = (value: unknown) => sha256Text(canonical(value));
const fail = (code = 'VALIDATION_FAILED'): never => { throw Object.assign(Error(code), { code }); };
const id = (value: unknown) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.:@-]{0,159}$/.test(value);
function fields(value: unknown, names: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
}
function capture(raw: unknown): DiscoveryRequest {
  inspectJson(raw, { maxBytes: 65536, maxDepth: 12, maxNodes: 2048 });
  if (!fields(raw, ['method','id','entries'])) return fail();
  const request = raw as unknown as DiscoveryRequest;
  if (request.method !== generatedDiscoveryMethod || !id(request.id) || !Array.isArray(request.entries) ||
      !request.entries.length || request.entries.length > 12) return fail();
  const ids = new Set<string>();
  for (const entry of request.entries) {
    if (!fields(entry, ['id','domain','selection']) || !id(entry.id) || ids.has(entry.id) ||
        !['photovoltaic','thermoelectric','ceramic'].includes(entry.domain)) return fail();
    ids.add(entry.id);
  }
  return freezeChain(JSON.parse(JSON.stringify(request)));
}
// A domain label alone grants no candidate-bound model or property evidence.
// Never transfer parent properties.
function missingBinding(domain: DiscoveryDomain) {
  return domain === 'photovoltaic' ? 'CANDIDATE_BOUND_PV_MODEL_AND_FEATURES_MISSING' :
    domain === 'thermoelectric' ? 'CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING' :
    'CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING';
}
type Progress = (entry: Readonly<{ id: string; status: EntryRow['status'] }>) => void;
async function assessPV(candidate: Proposal['batch']['candidates'][number], binding: PVBinding): Promise<PVReceipt> {
  const input = { composition: candidate.composition, phase: candidate.phase, structure: candidate.structure,
    conditions: binding.conditions, context: binding.context };
  const [geometrySHA256, inputSHA256] = await Promise.all([hash(candidate.structure), hash(input)]);
  const features = await prepareHypotheticalFeatures(binding.model, input, {
    contracts: ownedCatalogueContracts, arithmetic: new RationalArithmetic(),
    compositionDescriptorProfile: binding.compositionDescriptorProfile,
  }, binding.table);
  let assessment: PVAssessment | null = null;
  if (features.status === 'prepared') {
    const subjectId = features.subject.kind === 'composition' ? candidate.composition.id : candidate.structure.id;
    if (features.inputSHA256 !== inputSHA256 || features.subject.id !== subjectId) return fail('INTEGRITY_MISMATCH');
    assessment = await assessPhotovoltaicCandidate(binding.model, features, { ...binding.request, candidateId: subjectId, inputSHA256 });
  }
  // Evidence is a portable description, not a reusable native feature token.
  const description = JSON.parse(JSON.stringify(features)) as typeof features;
  return { candidateId: candidate.id, geometrySHA256, inputSHA256, modelSHA256: binding.model.sha256, features: description, assessment };
}
async function assessTE(candidate: Proposal['batch']['candidates'][number], binding: ThermoelectricBinding): Promise<TEReceipt> {
  const input = { composition: candidate.composition, phase: candidate.phase, structure: candidate.structure,
    conditions: binding.conditions, context: binding.context };
  const [geometrySHA256, inputSHA256] = await Promise.all([hash(candidate.structure), hash(input)]);
  const assessment = await assessThermoelectricCandidate(binding, input, inputSHA256);
  return { candidateId: candidate.id, geometrySHA256, inputSHA256, assessment };
}
async function assessCeramic(candidate: Proposal['batch']['candidates'][number], binding: CeramicBinding): Promise<CeramicReceipt> {
  const input = { composition: candidate.composition, phase: candidate.phase, structure: candidate.structure,
    conditions: binding.conditions, context: binding.context };
  const [geometrySHA256, inputSHA256] = await Promise.all([hash(candidate.structure), hash(input)]);
  const assessment = await assessCeramicCandidate(binding, input, inputSHA256, sha256Text);
  return { candidateId: candidate.id, geometrySHA256, inputSHA256, assessment };
}
async function perform(request: DiscoveryRequest, prior?: EntryRow[], signal?: AbortSignal, progress?: Progress, binding?: CampaignBinding) {
  const rows: EntryRow[] = [];
  const seen = new Map<string, string>();
  for (const [index, entry] of request.entries.entries()) {
    const requestSHA256 = await hash({ method: generatedDiscoveryMethod, entry });
    const old = prior?.[index];
    if (old && old.requestSHA256 !== requestSHA256) return fail('INTEGRITY_MISMATCH');
    if (old && (old.status === 'complete' || old.status === 'failed')) {
      rows.push(old);
      for (const decision of old.decisions) if ((decision.outcome === 'missing-evidence' || decision.outcome === 'assessed' || decision.outcome === 'assessment-failed') && decision.candidateId)
        seen.set(entry.domain + ':' + old.proposal!.batch.candidates.find(c => c.id === decision.candidateId)!.generation.fingerprint, decision.candidateId);
      continue;
    }
    const base = { id: entry.id, domain: entry.domain, requestSHA256 };
    if (signal?.aborted) {
      rows.push({ ...base, status: 'pending', proposal: null, decisions: [], reason: 'CANCELLED_BEFORE_START' });
      continue;
    }
    let proposal: Proposal;
    try { proposal = await runDeclaredCandidateProposal(entry.selection, signal); }
    catch (error) {
      if (signal?.aborted || (error as { code?: string }).code === 'CANCELLED') {
        rows.push({ ...base, status: 'cancelled', proposal: null, decisions: [], reason: 'CANCELLED_BEFORE_PUBLICATION' });
      } else {
        rows.push({ ...base, status: 'failed', proposal: null, decisions: [], reason: 'SELECTION_OR_GENERATION_UNAVAILABLE' });
      }
      continue;
    }
    const decisions: DecisionRow[] = [];
    for (const decision of proposal.batch.decisions) {
      if (decision.disposition === 'retained' && decision.candidateId && decision.fingerprint) {
        const key = entry.domain + ':' + decision.fingerprint;
        const duplicate = seen.has(key);
        if (!duplicate) seen.set(key, decision.candidateId);
        const candidate = proposal.batch.candidates.find(c => c.id === decision.candidateId);
        if (!candidate) return fail('INTEGRITY_MISMATCH');
        if (!duplicate && entry.domain === 'photovoltaic' && binding?.pv) {
          // A started entry settles its bounded assessments before cancellation
          // is observed at the next entry boundary. Retain the generated evidence.
          try {
            const pv = await assessPV(candidate, binding.pv);
            decisions.push({ outcome: 'assessed', decision, candidateId: candidate.id,
              reason: pv.assessment ? 'NATIVE_PV_ASSESSMENT' : 'NATIVE_FEATURES_ABSTAINED', pv });
          } catch {
            // Keep the generated candidate and its denominator. Never expose
            // exception text or replace a failed assessment with a prediction.
            decisions.push({ outcome: 'assessment-failed', decision, candidateId: candidate.id,
              reason: 'NATIVE_PV_ASSESSMENT_FAILED' });
          }
        } else if (!duplicate && entry.domain === 'thermoelectric' && binding?.te) {
          try {
            const te = await assessTE(candidate, binding.te);
            decisions.push({ outcome: 'assessed', decision, candidateId: candidate.id, reason: 'NATIVE_TE_ASSESSMENT', te });
          } catch {
            decisions.push({ outcome: 'assessment-failed', decision, candidateId: candidate.id, reason: 'NATIVE_TE_ASSESSMENT_FAILED' });
          }
        } else if (!duplicate && entry.domain === 'ceramic' && binding?.ceramic) {
          try {
            const ceramic = await assessCeramic(candidate, binding.ceramic);
            decisions.push({ outcome: 'assessed', decision, candidateId: candidate.id, reason: 'NATIVE_CERAMIC_ASSESSMENT', ceramic });
          } catch {
            decisions.push({ outcome: 'assessment-failed', decision, candidateId: candidate.id, reason: 'NATIVE_CERAMIC_ASSESSMENT_FAILED' });
          }
        } else decisions.push({ outcome: duplicate ? 'duplicate' : 'missing-evidence', decision,
          candidateId: decision.candidateId, reason: duplicate ? 'DUPLICATE_REPRESENTED_CELL' : missingBinding(entry.domain) });
      } else {
        const outcome = decision.disposition === 'duplicate' ? 'duplicate' :
          decision.disposition === 'unchanged-source' ? 'unchanged-source' :
          decision.disposition === 'composition-limit' ? 'out-of-domain' : 'cancelled';
        decisions.push({ outcome, decision, candidateId: null, reason: decision.disposition });
      }
    }
    // Unvisited tuples remain in the generator's exact denominator; no candidate
    // or assessment is invented for them.
    let terminal: EntryRow['terminal'];
    if (binding?.terminal) {
      // Duplicate rows stay in the denominator but do not trigger another traversal.
      const eligible = decisions.filter(d => d.candidateId && d.outcome !== 'duplicate')
        .map(d => d.candidateId!);
      const selectedCandidateIds = [...eligible].sort().slice(0, 8);
      const excludedCandidateIds = proposal.batch.candidates.map(c => c.id)
        .filter(id => !selectedCandidateIds.includes(id)).sort();
      if (!selectedCandidateIds.length) {
        terminal = { status: 'not-run', selectedCandidateIds, excludedCandidateIds, reason: 'NO_ELIGIBLE_CANDIDATES' };
      } else {
        try {
          // Like model assessment, a started entry settles before cancellation
          // is observed at the next entry boundary.
          const result = await runIssuedDeclaredCandidateTerminal(proposal, binding.terminal, selectedCandidateIds);
          terminal = { status: 'evaluated', selectedCandidateIds, excludedCandidateIds, result };
        } catch {
          terminal = { status: 'failed', selectedCandidateIds, excludedCandidateIds, reason: 'NATIVE_TERMINAL_EVALUATION_FAILED' };
        }
      }
    }
    rows.push({ ...base, status: 'complete', proposal, decisions, ...(terminal ? { terminal } : {}),
      reason: proposal.batch.accounting.unvisitedTuples ? 'UNVISITED_' + proposal.batch.accounting.stop : null });
    try { progress?.(Object.freeze({ id: entry.id, status: 'complete' })); } catch { /* advisory only */ }
  }
  const body = { method: generatedDiscoveryMethod, scope: 'hypothetical-unqualified' as const,
    ...(binding?.terminal ? { terminalBinding: { ...declaredTerminalSource,
      configuration: binding.terminal, configurationSHA256: await hash(binding.terminal) } } : {}),
    request, requestSHA256: await hash(request), pvBinding: binding?.pv ? {
      modelSHA256: binding.pv.model.sha256, tableSHA256: binding.pv.table?.sha256 ?? null,
      contextSHA256: await hash({ conditions: binding.pv.conditions, context: binding.pv.context, request: binding.pv.request }),
      compositionProfileSHA256: binding.pv.compositionDescriptorProfile?.sha256 ?? null,
    } : null, teBinding: binding?.te ? {
      models: binding.te.models.map(item => ({ modelSHA256: item.model.sha256, tableSHA256: item.table?.sha256 ?? null,
        compositionProfileSHA256: item.compositionDescriptorProfile?.sha256 ?? null })),
      contextSHA256: await hash({ conditions: binding.te.conditions, context: binding.te.context }),
    } : null, ceramicBinding: binding?.ceramic ? {
      models: binding.ceramic.models.map(item => ({ modelSHA256: item.model.sha256, tableSHA256: item.table?.sha256 ?? null,
        densityAveraging: item.densityAveraging ?? null,
        compositionProfileSHA256: item.compositionDescriptorProfile?.sha256 ?? null })),
      contextSHA256: await hash({ conditions: binding.ceramic.conditions, context: binding.ceramic.context }),
    } : null, rows,
    accounting: { requested: request.entries.length, complete: rows.filter(r => r.status === 'complete').length,
      failed: rows.filter(r => r.status === 'failed').length, pending: rows.filter(r => r.status === 'pending').length,
      cancelled: rows.filter(r => r.status === 'cancelled').length,
      generated: rows.reduce((n, r) => n + (r.proposal?.batch.candidates.length ?? 0), 0),
      unvisitedTuples: rows.reduce((n, r) => n + (r.proposal?.batch.accounting.unvisitedTuples ?? 0), 0) } };
  const evidence = freezeChain({ ...body, evidenceSHA256: await hash(body) });
  const handle = Object.freeze({ evidence });
  issued.set(handle, { request, rows, binding });
  return handle;
}
/** Native-only handle. Imported or serialized evidence cannot authorize resume. */
export async function runGeneratedDiscovery(raw: unknown, signal?: AbortSignal, progress?: Progress) {
  return perform(capture(raw), undefined, signal, progress);
}
export async function resumeGeneratedDiscovery(handle: object, raw: unknown, signal?: AbortSignal) {
  const prior = issued.get(handle);
  if (!prior) return fail('NATIVE_HANDLE_REQUIRED');
  if (prior.binding) return fail('NATIVE_HANDLE_REQUIRED');
  const request = capture(raw);
  if (await hash(request) !== await hash(prior.request)) return fail('INTEGRITY_MISMATCH');
  return perform(prior.request, prior.rows, signal);
}

/** Native host only. Serialized tokens cannot grant model or checkpoint authority. */
export function createNativeGeneratedDiscovery(bindings: DiscoveryBindings) {
  const native: CampaignBinding = {};
  const options = (value: unknown) => {
    inspectJson(value, { maxBytes: 8192, maxDepth: 8, maxNodes: 128 });
    return freezeChain(JSON.parse(JSON.stringify(value)));
  };
  if (bindings.terminal) native.terminal = captureDeclaredTerminalConfiguration(bindings.terminal);
  if (bindings.pv) {
    const b = bindings.pv;
    modelData(b.model); tableData(b.model, b.table);
    native.pv = Object.freeze({ model: b.model, table: b.table,
      compositionDescriptorProfile: b.compositionDescriptorProfile,
      ...options({ conditions: b.conditions, context: b.context, request: b.request }) });
  }
  if (bindings.te) {
    const b = bindings.te;
    if (!Array.isArray(b.models) || !b.models.length || b.models.length > 4) return fail();
    const models = b.models.map(item => {
      modelData(item.model); tableData(item.model, item.table);
      return Object.freeze({ model: item.model, table: item.table, compositionDescriptorProfile: item.compositionDescriptorProfile });
    });
    if (new Set(models.map(item => item.model.sha256)).size !== models.length) return fail();
    native.te = Object.freeze({ models: Object.freeze(models), ...options({ conditions: b.conditions, context: b.context }) });
  }
  if (bindings.ceramic) {
    const b = bindings.ceramic;
    if (!Array.isArray(b.models) || !b.models.length || b.models.length > 4) return fail();
    const models = b.models.map(item => {
      modelData(item.model); tableData(item.model, item.table);
      return Object.freeze({ model: item.model, table: item.table, compositionDescriptorProfile: item.compositionDescriptorProfile,
        densityAveraging: item.densityAveraging });
    });
    if (new Set(models.map(item => item.model.sha256)).size !== models.length) return fail();
    native.ceramic = Object.freeze({ models: Object.freeze(models), ...options({ conditions: b.conditions, context: b.context }) });
  }
  Object.freeze(native);
  return Object.freeze({
    run: (raw: unknown, signal?: AbortSignal, progress?: Progress) => perform(capture(raw), undefined, signal, progress, native),
    async resume(handle: object, raw: unknown, signal?: AbortSignal) {
      const prior = issued.get(handle);
      if (!prior || prior.binding !== native) return fail('NATIVE_HANDLE_REQUIRED');
      const request = capture(raw);
      if (await hash(request) !== await hash(prior.request)) return fail('INTEGRITY_MISMATCH');
      return perform(prior.request, prior.rows, signal, undefined, native);
    },
  });
}

/** Compatibility wrappers retain the same native-only capture and resume boundary. */
export function createPVGeneratedDiscovery(binding: PVBinding) { return createNativeGeneratedDiscovery({ pv: binding }); }
export function createThermoelectricGeneratedDiscovery(binding: ThermoelectricBinding) { return createNativeGeneratedDiscovery({ te: binding }); }
