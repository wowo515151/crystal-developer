import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { assertMgoRouteCallerContext, planMgoEiaIndustrialPriceReferenceAppend } from '../../../packages/data/src/mgo-process-reference.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';

export type MgoEiaSaveState = { readonly project: { readonly id: string; readonly revision: number } };
export type MgoEiaSaveContracts = Parameters<typeof planMgoEiaIndustrialPriceReferenceAppend>[2];
export type MgoEiaSaveHash = Parameters<typeof planMgoEiaIndustrialPriceReferenceAppend>[3];

export interface MgoEiaSavePort<State extends MgoEiaSaveState> {
  readonly referenceId?: string;
  readonly renderedProjectId: string;
  readonly renderedProjectRevision: number;
  readonly getState: () => State;
  readonly getAuthoredRecords: () => readonly JsonRecord[];
  readonly appendAuthoredRecords: (expectedRevision: number, additions: readonly JsonRecord[]) => Promise<{ readonly state: State }>;
  readonly refreshReadback: () => Promise<readonly JsonRecord[]>;
  readonly contracts: MgoEiaSaveContracts;
  readonly hashText: MgoEiaSaveHash;
  readonly ensureActive: () => void;
}

function fail(message: string): never { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }

/** Shared saved-project orchestration. All caller/CAS guards precede persistence; postcommit checks report saved state truthfully. */
export async function saveMgoEiaIndustrialPriceReference<State extends MgoEiaSaveState>(port: MgoEiaSavePort<State>): Promise<{
  readonly reference: JsonRecord; readonly state: State; readonly created: boolean;
}> {
  const rendered = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, rendered.project.id, rendered.project.revision);
  port.ensureActive();

  const planned = await planMgoEiaIndustrialPriceReferenceAppend(port.getAuthoredRecords(), port.renderedProjectId, port.contracts, port.hashText, port.referenceId);
  const afterPlanning = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, afterPlanning.project.id, afterPlanning.project.revision);
  port.ensureActive();

  const currentPlan = await planMgoEiaIndustrialPriceReferenceAppend(port.getAuthoredRecords(), port.renderedProjectId, port.contracts, port.hashText, port.referenceId);
  const beforeAppend = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, beforeAppend.project.id, beforeAppend.project.revision);
  port.ensureActive();
  if (currentPlan.created !== planned.created || canonicalPackJson(currentPlan.record) !== canonicalPackJson(planned.record)) {
    fail('EIA price-reference history changed during validation; no record was appended.');
  }

  const appended = await port.appendAuthoredRecords(port.renderedProjectRevision, planned.created ? [planned.record] : []);
  const expectedRevision = port.renderedProjectRevision + (planned.created ? 1 : 0);
  if (appended.state.project.id !== port.renderedProjectId || appended.state.project.revision !== expectedRevision) {
    fail(`EIA price-reference append returned an unexpected committed identity or revision. The append may have persisted; inspect the original project history.`);
  }

  const readback = await port.refreshReadback();
  const matches = readback.filter(value => value.id === planned.record.id);
  if (matches.length !== 1 || canonicalPackJson(matches[0]) !== canonicalPackJson(planned.record)) {
    fail(`EIA price-reference save completed at revision ${appended.state.project.revision}, but current-project readback did not validate it. Reopen the original project to inspect; saved bytes were not rolled back.`);
  }
  return { reference: matches[0], state: appended.state, created: planned.created };
}

export function mgoEiaPriceReferenceSaveContextNotice(projectId: string, revision: number, contextChanged: boolean): string | null {
  return contextChanged
    ? `EIA price-reference save completed in project ${projectId} at revision ${revision}; the active view changed during saving. Reopen that project to inspect the saved reference.`
    : null;
}
