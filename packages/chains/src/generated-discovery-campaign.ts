import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { freezeChain } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';
import { runDeclaredCandidateProposal, type DeclaredCandidateRequest } from './candidate-proposal-service.ts';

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
interface DecisionRow { outcome: Outcome; decision: Decision | null; candidateId: string | null; reason: string }
interface EntryRow {
  id: string; domain: DiscoveryDomain; requestSHA256: string; status: 'complete' | 'cancelled' | 'pending' | 'failed';
  proposal: Proposal | null; decisions: DecisionRow[]; reason: string | null;
}
const issued = new WeakMap<object, { request: DiscoveryRequest; rows: EntryRow[] }>();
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
// No installed candidate-bound PV model, transport curves or ceramic property
// evidence exists for these native JARVIS substitutions. A domain label does
// not grant any of those capabilities. Never transfer parent properties.
function missingBinding(domain: DiscoveryDomain) {
  return domain === 'photovoltaic' ? 'CANDIDATE_BOUND_PV_MODEL_AND_FEATURES_MISSING' :
    domain === 'thermoelectric' ? 'CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING' :
    'CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING';
}
type Progress = (entry: Readonly<{ id: string; status: EntryRow['status'] }>) => void;
async function perform(request: DiscoveryRequest, prior?: EntryRow[], signal?: AbortSignal, progress?: Progress) {
  const rows: EntryRow[] = [];
  const seen = new Map<string, string>();
  for (const [index, entry] of request.entries.entries()) {
    const requestSHA256 = await hash({ method: generatedDiscoveryMethod, entry });
    const old = prior?.[index];
    if (old && old.requestSHA256 !== requestSHA256) return fail('INTEGRITY_MISMATCH');
    if (old && (old.status === 'complete' || old.status === 'failed')) {
      rows.push(old);
      for (const decision of old.decisions) if (decision.outcome === 'missing-evidence' && decision.candidateId)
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
        decisions.push({ outcome: duplicate ? 'duplicate' : 'missing-evidence', decision,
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
    rows.push({ ...base, status: 'complete', proposal, decisions,
      reason: proposal.batch.accounting.unvisitedTuples ? 'UNVISITED_' + proposal.batch.accounting.stop : null });
    try { progress?.(Object.freeze({ id: entry.id, status: 'complete' })); } catch { /* advisory only */ }
  }
  const body = { method: generatedDiscoveryMethod, scope: 'hypothetical-unqualified' as const,
    request, requestSHA256: await hash(request), rows,
    accounting: { requested: request.entries.length, complete: rows.filter(r => r.status === 'complete').length,
      failed: rows.filter(r => r.status === 'failed').length, pending: rows.filter(r => r.status === 'pending').length,
      cancelled: rows.filter(r => r.status === 'cancelled').length,
      generated: rows.reduce((n, r) => n + (r.proposal?.batch.candidates.length ?? 0), 0),
      unvisitedTuples: rows.reduce((n, r) => n + (r.proposal?.batch.accounting.unvisitedTuples ?? 0), 0) } };
  const evidence = freezeChain({ ...body, evidenceSHA256: await hash(body) });
  const handle = Object.freeze({ evidence });
  issued.set(handle, { request, rows });
  return handle;
}
/** Native-only handle. Imported or serialized evidence cannot authorize resume. */
export async function runGeneratedDiscovery(raw: unknown, signal?: AbortSignal, progress?: Progress) {
  return perform(capture(raw), undefined, signal, progress);
}
export async function resumeGeneratedDiscovery(handle: object, raw: unknown, signal?: AbortSignal) {
  const prior = issued.get(handle);
  if (!prior) return fail('NATIVE_HANDLE_REQUIRED');
  const request = capture(raw);
  if (await hash(request) !== await hash(prior.request)) return fail('INTEGRITY_MISMATCH');
  return perform(prior.request, prior.rows, signal);
}
