import { inspectJson } from '../../contracts/src/json.ts';
import { SyntheticSLMEController, syntheticSLMECases, type SyntheticSLMECase } from './chain-slme-controller.ts';

export type SyntheticSLMERequest = { case: SyntheticSLMECase };
export type SyntheticSLMEProjectInspectRequest = { project: string };
const scope = { scope:'synthetic-fixture-only' as const, scientificAdmission:false as const };
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid synthetic SLME request.'), { code:'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Synthetic SLME request cancelled.'), { code:'CANCELLED' });
}
async function withController<T>(signal: AbortSignal | undefined, action: (controller: SyntheticSLMEController) => Promise<T>) {
  active(signal);
  const controller = new SyntheticSLMEController(), cancel = () => controller.cancel();
  signal?.addEventListener('abort', cancel, { once:true });
  try { const result = await action(controller); active(signal); return result; }
  catch (error) { active(signal); throw error; }
  finally { signal?.removeEventListener('abort', cancel); controller.cancel(); }
}

/** An explicit closed selection starts a new native screening study. */
export async function runDeclaredSyntheticSLME(request: SyntheticSLMERequest, signal?: AbortSignal) {
  inspectJson(request, { maxBytes:256, maxDepth:3, maxNodes:4 });
  check(request && Object.keys(request).length === 1 && Object.hasOwn(request,'case') && syntheticSLMECases.includes(request.case));
  const name = request.case;
  return withController(signal, async controller => {
    check(await controller.run(name));
    const study = controller.state.result, project = await controller.export();
    check(study && typeof project === 'string');
    return { trust:'native-produced' as const, ...scope, study, project };
  });
}

/** Inspection uses the shared inert decoder and cannot start or replay a study. */
export async function inspectDeclaredSyntheticSLMEProject(request: SyntheticSLMEProjectInspectRequest, signal?: AbortSignal) {
  inspectJson(request, { maxBytes:1401024, maxDepth:4, maxNodes:4 });
  check(request && Object.keys(request).length === 1 && Object.hasOwn(request,'project') &&
    typeof request.project === 'string' && request.project.length > 0 && request.project.length <= 140000);
  const project = request.project;
  return withController(signal, async controller => {
    check(await controller.reopen(project));
    const { result, imported } = controller.state;
    check(result && imported);
    return { trust:'integrity-checked-untrusted' as const, ...scope, result, project };
  });
}
