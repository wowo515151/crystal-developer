import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { executeBoundStudy, inspectBoundStudySettlement, type StudyAttempt } from './study-settlement.ts';
import type { NativeScheduler } from '../../runner/src/scheduler.ts';
import type { ChainNodeState } from './chain-executor.ts';

type HostPlan = Parameters<typeof executeBoundStudy>[0];
type Inspection = Awaited<ReturnType<typeof inspectBoundStudySettlement>>;
const hash = (value: unknown) => sha256Text(canonical(value));
type LocalInspection = Inspection & { attemptId: string; definitionSHA256: string; inputsSHA256: string };
const observed = new WeakMap<object, { signal?: AbortSignal; inspection: LocalInspection }>();

/** Only the fixed browser host supplies this admitted plan and callback. Imported JSON cannot issue a receipt. */
export async function executeObservedGraph<P extends HostPlan>(plan: P,
  invoke: Parameters<typeof executeBoundStudy>[2], signal: AbortSignal | undefined, scheduler: NativeScheduler) {
  const source = plan.inputsSHA256;
  // These hashes bind declared fixture contracts. They do not attest to installed binaries or data rights.
  const attempt: StudyAttempt = {
    studyId: plan.definition.id, attemptId: 'attempt-' + crypto.randomUUID(), sourceSHA256: source,
    methodSHA256: await hash(plan.definition.nodes.map(({ operator, parameters, bindings }) => ({ operator, parameters, bindings }))),
    runtimeSHA256: await hash('fixed-browser-histogram@1'),
    environmentSHA256: await hash({ execution: 'browser', limits: plan.definition.limits, concurrency: scheduler.concurrency }),
    permissionsSHA256: await hash({ inputs: 'synthetic-points', authority: 'inspection-only', scientificAdmission: false })
  };
  const outcome = await executeBoundStudy(plan, attempt, invoke, signal, scheduler);
  const inspection = await inspectBoundStudySettlement({
    expectedBinding: { ...attempt, definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256 },
    expectedNodeIds: plan.order, record: outcome.record, recordedSHA256: outcome.settlementSHA256
  });
  const result = freeze({ schemaVersion: 2 as const, executionKind: 'native' as const, definition: plan.definition,
    inputs: plan.inputs, definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256,
    results: outcome.results, outputs: signal?.aborted || inspection.cancelled ? [] as ChainNodeState[] : outcome.outputs });
  observed.set(result, { signal, inspection: freeze({ ...inspection, attemptId: attempt.attemptId,
    definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256 }) });
  return result;
}

/** Final local publication gate. A JSON clone or imported graph has no associated observation. */
export function observedGraphInspection(result: object, signal: AbortSignal) {
  const owner = observed.get(result);
  if (!owner) return null;
  if (owner.signal !== signal) throw Object.assign(new Error('Study attempt mismatch.'), { code: 'STALE_STUDY' });
  const { inspection } = owner;
  return freeze({ ...inspection, outputsWithheld: inspection.cancelled || signal.aborted });
}

/** Format only checked local metadata. The view writes the values as text. */
export function graphInspectionLines(inspection: NonNullable<ReturnType<typeof observedGraphInspection>>) {
  const phases = { 'never-dispatched': 'never dispatched', interrupted: 'interrupted after dispatch', settled: 'settled' };
  const rows = inspection.rows.map(row => row.id + ' · ' + row.status + ' · ' +
    phases[row.phase as keyof typeof phases]);
  const details = ['Attempt  ' + inspection.attemptId, 'Graph  ' + inspection.definitionSHA256,
    'Inputs  ' + inspection.inputsSHA256, 'Outcome  ' + inspection.settlementSHA256].join('\n');
  return { rows, details };
}
