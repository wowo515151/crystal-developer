import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { MaterialFlowScenario } from '../../../packages/core/src/material-flow.ts';
import { assertMgoRouteCallerContext } from '../../../packages/data/src/mgo-process-reference.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { planMgoProcessFlowInputAppend, resolveMgoProcessFlowInputs, type MgoProcessFlowContextInput } from '../../../packages/data/src/mgo-process-flow-reference.ts';

export type MgoFlowSaveState = { readonly project: { readonly id: string; readonly revision: number } };
export interface MgoProcessFlowSavePort<State extends MgoFlowSaveState> {
  readonly renderedProjectId: string;
  readonly renderedProjectRevision: number;
  readonly routeId: string;
  readonly routeBindingSHA256: string;
  readonly draft: unknown;
  readonly getState: () => State;
  readonly getAuthoredRecords: () => readonly JsonRecord[];
  readonly getRoutes: () => readonly JsonRecord[];
  readonly appendAuthoredRecords: (expectedRevision: number, additions: readonly JsonRecord[]) => Promise<{ readonly state: State }>;
  readonly refreshReadback: () => Promise<readonly JsonRecord[]>;
  readonly hashText: (text: string) => Promise<string>;
  readonly ensureActive: () => void;
}

export interface MgoProcessFlowAssessPort<State extends MgoFlowSaveState> {
  readonly renderedProjectId: string;
  readonly renderedProjectRevision: number;
  readonly inputId: string;
  readonly routeId: string;
  readonly routeBindingSHA256: string;
  readonly getState: () => State;
  readonly getAuthoredRecords: () => readonly JsonRecord[];
  readonly getRoutes: () => readonly JsonRecord[];
  readonly hashText: (text: string) => Promise<string>;
  readonly ensureActive: () => void;
  readonly assess: (scenario: MaterialFlowScenario, context: MgoProcessFlowContextInput) => Promise<unknown> | unknown;
}

function fail(message: string): never { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }

/** Save an input-only model, preserving post-append truth if the active view changes. */
export async function saveMgoProcessFlowInput<State extends MgoFlowSaveState>(port: MgoProcessFlowSavePort<State>): Promise<{
  readonly record: JsonRecord; readonly state: State; readonly created: boolean;
}> {
  const initial = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, initial.project.id, initial.project.revision);
  port.ensureActive();

  const routeMatches = port.getRoutes().filter(route => route.id === port.routeId && route.bindingSHA256 === port.routeBindingSHA256);
  if (routeMatches.length !== 1) fail('Choose exactly one currently validated MgO documentary route binding.');
  const planned = await planMgoProcessFlowInputAppend(port.getAuthoredRecords(), port.renderedProjectId, routeMatches[0], port.draft, port.hashText);
  const afterPlanning = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, afterPlanning.project.id, afterPlanning.project.revision);
  port.ensureActive();

  const currentRoutes = port.getRoutes().filter(route => route.id === port.routeId && route.bindingSHA256 === port.routeBindingSHA256);
  if (currentRoutes.length !== 1) fail('The selected MgO documentary route changed during input validation; no input was appended.');
  const currentPlan = await planMgoProcessFlowInputAppend(port.getAuthoredRecords(), port.renderedProjectId, currentRoutes[0], port.draft, port.hashText);
  const beforeAppend = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, beforeAppend.project.id, beforeAppend.project.revision);
  port.ensureActive();
  if (currentPlan.created !== planned.created || canonicalPackJson(currentPlan.record) !== canonicalPackJson(planned.record)) {
    fail('Process-flow input history changed during validation; no input was appended.');
  }

  const appended = await port.appendAuthoredRecords(port.renderedProjectRevision, planned.created ? [planned.record] : []);
  const expectedRevision = port.renderedProjectRevision + (planned.created ? 1 : 0);
  if (appended.state.project.id !== port.renderedProjectId || appended.state.project.revision !== expectedRevision) {
    fail('Process-flow input append returned an unexpected committed identity or revision. The append may have persisted; inspect the original project history.');
  }
  const readback = await port.refreshReadback();
  const matches = readback.filter(value => value.id === planned.record.id);
  if (matches.length !== 1 || canonicalPackJson(matches[0]) !== canonicalPackJson(planned.record)) {
    fail(`Process-flow inputs were saved in project revision ${appended.state.project.revision}, but current-project readback failed validation. Reopen the original project; stored bytes were not rolled back.`);
  }
  return { record: matches[0], state: appended.state, created: planned.created };
}

/** Explicit-only reevaluation. The result is returned transiently and is never appended to project history. */
export async function assessSavedMgoProcessFlowInput<State extends MgoFlowSaveState>(port: MgoProcessFlowAssessPort<State>): Promise<{
  readonly record: JsonRecord; readonly result: unknown; readonly projectId: string; readonly revision: number;
}> {
  const initial = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, initial.project.id, initial.project.revision);
  port.ensureActive();
  const readback = await resolveMgoProcessFlowInputs(port.getAuthoredRecords(), port.renderedProjectId, port.getRoutes(), port.hashText);
  const afterReadback = port.getState();
  assertMgoRouteCallerContext(port.renderedProjectId, port.renderedProjectRevision, afterReadback.project.id, afterReadback.project.revision);
  port.ensureActive();
  const selected = readback.inputs.filter(value => {
    const route = value.routeReference && typeof value.routeReference === 'object' && !Array.isArray(value.routeReference)
      ? value.routeReference as Record<string, unknown> : {};
    return value.id === port.inputId && value.projectId === port.renderedProjectId
      && route.id === port.routeId && route.bindingSHA256 === port.routeBindingSHA256;
  });
  if (selected.length !== 1 || readback.issues.some(issue => issue.id === port.inputId)) fail('The selected process-flow input or its current route binding is missing, duplicated, stale or invalid.');
  const record = selected[0];
  const draftScenario = record.scenario as unknown as MaterialFlowScenario;
  const context = record.context as unknown as MgoProcessFlowContextInput;
  const result = await port.assess(draftScenario, context);
  const afterAssessment = port.getState();
  if (afterAssessment.project.id !== port.renderedProjectId || afterAssessment.project.revision !== port.renderedProjectRevision) {
    fail('The project changed while the process-flow assessment was running; its transient result was withheld.');
  }
  port.ensureActive();
  return { record, result, projectId: afterAssessment.project.id, revision: afterAssessment.project.revision };
}
