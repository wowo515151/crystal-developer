// Native-only consumer. A copied artifact cannot stand in for the service-local result.
import { readIssuedCandidateTerminal, runDeclaredCandidateTerminal } from '../../chains/src/candidate-proposal-service.ts';
import { reviewTerminalSourceFit } from '../../candidates/src/terminal-source-fit.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

type View = Parameters<typeof reviewTerminalSourceFit>[0];
type SourceContext = Parameters<typeof reviewTerminalSourceFit>[2];
const issuedFitRecords = new WeakMap<object, string>();
const hash = (value: unknown) => sha256Text(canonical(value));
function check(value: unknown): asserts value { if (!value) throw Object.assign(TypeError('Native terminal issuance required.'), { code: 'VALIDATION_FAILED' }); }

export function reviewIssuedTerminalSourceFit(result:unknown,hypothesisId:string,context:SourceContext) {
  const issued=readIssuedCandidateTerminal(result);
  const entry=issued.outcome as {kind?:string; terminal?:View; executionSHA256?:string;
    definitionSHA256?:string; inputsSHA256?:string;scientificQualification?:boolean};
  if (issued.outcome!==result || entry.kind!=='declared-candidate-terminal-demo' ||
      entry.scientificQualification!==false || !entry.terminal ||
      entry.definitionSHA256!==issued.plan.definitionSHA256 || entry.inputsSHA256!==issued.plan.inputsSHA256 ||
      !entry.executionSHA256 || !/^[a-f0-9]{64}$/.test(entry.executionSHA256))
    throw TypeError('Native terminal result required.');
  const review=reviewTerminalSourceFit(entry.terminal,hypothesisId,context);
  return Object.freeze({executionSHA256:entry.executionSHA256,definitionSHA256:entry.definitionSHA256,
    inputsSHA256:entry.inputsSHA256,identity:'same-service-instance-only',review});
}

/** Bind reviewed source context to a live native result and its exact assessed output form/path. */
export async function issueTerminalSourceFitRecord(result: unknown, hypothesisId: string, context: SourceContext) {
  const issued = readIssuedCandidateTerminal(result);
  const assessed = reviewIssuedTerminalSourceFit(result, hypothesisId, context).review;
  check(issued.outcome === result && assessed.hypothesisId === hypothesisId &&
    assessed.outputStateId && assessed.candidateId && assessed.candidatePhaseId &&
    Array.isArray(assessed.path) && Array.isArray(assessed.required) && Array.isArray(assessed.missing));
  const sourceRecord = assessed.source;
  const receipt = (issued.outcome as any).receipt;
  check(receipt && typeof receipt.parentId === 'string' && typeof receipt.policyId === 'string' &&
    /^[a-f0-9]{64}$/.test(receipt.prototypeSHA256) && /^[a-f0-9]{64}$/.test(receipt.policySHA256) &&
    receipt.templatePackSHA256 === assessed.templatePackSHA256 && receipt.scientificQualification === false);
  const license = sourceRecord?.source?.license;
  check(typeof license === 'string' && license.length > 0);
  const body = {
    schema: 'terminal-source-fit-issuance@1',
    issuance: { executionSHA256: issued.outcome.executionSHA256, definitionSHA256: issued.plan.definitionSHA256,
      inputsSHA256: issued.plan.inputsSHA256, parentId: receipt.parentId, policyId: receipt.policyId,
      prototypeSHA256: receipt.prototypeSHA256, policySHA256: receipt.policySHA256,
      templatePackSHA256: assessed.templatePackSHA256 },
    selectedOutput: { hypothesisId, candidateId: assessed.candidateId, candidatePhaseId: assessed.candidatePhaseId,
      outputStateId: assessed.outputStateId, requestedForm: assessed.requestedForm, outputForm: assessed.outputForm,
      path: assessed.path.map(step => ({ stepId: step.stepId, operation: step.operation })),
      requiredOperations: assessed.required, missingOperations: assessed.missing },
    sourceRightsBinding: { context, sourceRecordSHA256: await hash(sourceRecord), declaredLicense: license,
      rightsVerified: false, redistributionGranted: false, scope: 'attributed source context only' },
    lotBinding: { lotId: null, state: 'no physical lot supplied or inferred' },
    assessment: assessed,
    limitations: ['Terminal hypotheses remain synthetic, incomplete software demonstrations.',
      'The product form and operations describe the selected hypothetical output path only.',
      'Declared source licence is retained for attribution; reuse rights are not independently verified.',
      'No physical lot, specimen, accepted yield, route authority, cost, or scientific qualification is established.'],
    authority: 'same-service-instance native issuance; returned JSON is not an issuance token',
    scientificQualification: false,
  };
  const record = freeze({ ...body, recordSHA256: await hash(body) });
  issuedFitRecords.set(record, record.recordSHA256);
  return record;
}

/** Only the original frozen result from this service instance carries issuance authority. */
export async function readIssuedTerminalSourceFitRecord(record: unknown) {
  const pin = record && typeof record === 'object' ? issuedFitRecords.get(record) : undefined;
  check(pin && (record as any).recordSHA256 === pin && (record as any).schema === 'terminal-source-fit-issuance@1');
  const { recordSHA256, ...body } = record as any;
  check(await hash(body) === recordSHA256);
  return record;
}

/** Agent/headless same-call issuance: requests cannot supply a result, rights, lot, or product-form claim. */
export async function issueAndReviewTerminalSourceFit(raw: unknown, signal?: AbortSignal) {
  inspectJson(raw, { maxBytes: 16384, maxDepth: 12, maxNodes: 256 });
  const request = JSON.parse(JSON.stringify(raw));
  check(request && typeof request === 'object' && !Array.isArray(request) &&
    Object.keys(request).sort().join(',') === 'context,hypothesisIndex,terminalRequest' &&
    ['magnesite','confined-kcl','electrodeposited-film'].includes(request.context) &&
    Number.isSafeInteger(request.hypothesisIndex) && request.hypothesisIndex >= 0 && request.hypothesisIndex < 8);
  if (signal?.aborted) throw Object.assign(Error('Terminal review cancelled.'), { code: 'CANCELLED' });
  const result = await runDeclaredCandidateTerminal(request.terminalRequest, signal);
  if (signal?.aborted) throw Object.assign(Error('Terminal review cancelled.'), { code: 'CANCELLED' });
  const terminal = (result as any).terminal;
  check(Array.isArray(terminal?.hypotheses) && request.hypothesisIndex < terminal.hypotheses.length);
  const selected = terminal.hypotheses[request.hypothesisIndex];
  return issueTerminalSourceFitRecord(result, selected.id, request.context);
}
