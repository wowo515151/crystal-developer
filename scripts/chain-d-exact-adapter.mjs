// Closed model-bearing counterpart to Chain F replay. Only declared synthetic
// Chain D fixtures can issue new runs. Acquired projects remain inspection-only.
import { createHash } from 'node:crypto';
import { chainDDefinition, chainDMethodContracts, sealChainDRecord, reopenChainDProject } from '../packages/chains/src/chain-d.ts';
import { chainDFixtures } from '../packages/chains/src/chain-d-controller.ts';
import { runDeclaredChainD } from '../packages/chains/src/chain-d-service.ts';
const sha = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const check = (ok, code) => { if (!ok) throw Object.assign(Error(code), { code }); };
const same = (a, b) => canonical(a) === canonical(b);
export function createChainDExactAdapter(observeRuntime) {
  function parse(text) {
    check(typeof text === 'string' && Buffer.byteLength(text) <= 1048576, 'CAPSULE_LIMIT');
    let value; try { value = JSON.parse(text); } catch { check(false, 'CAPSULE_INVALID'); }
    check(value && Object.keys(value).sort().join(',') === 'binding,kind,project,sha256' &&
      value.kind === 'chain-d-exact-capsule@1' && typeof value.project === 'string', 'CAPSULE_INVALID');
    const { sha256, ...body } = value;
    check(typeof sha256 === 'string' && sha(canonical(body)) === sha256, 'CAPSULE_DIGEST');
    return value;
  }
  async function binding(project) {
    const { result } = await reopenChainDProject(project);
    const record = result.inputs.record;
    const fixture = Object.keys(chainDFixtures).find(key => chainDFixtures[key].source.id === record.source.id);
    check(fixture && same(await sealChainDRecord(chainDFixtures[fixture]), record), 'STUDY_UNAVAILABLE');
    const parameters = result.definition.nodes[0]?.parameters;
    check(parameters && same(chainDDefinition(parameters.siteIds, parameters.cutoffAngstrom, parameters.modeCount), result.definition), 'VERSION_UNAVAILABLE');
    return { protocol: 'chain-d-exact-binding@1', fixture, recordSHA256: record.source.sha256,
      request: { fixture, siteIds: parameters.siteIds, cutoffAngstrom: parameters.cutoffAngstrom, modeCount: parameters.modeCount },
      definition: result.definition, definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256,
      methodContractsSHA256: sha(canonical(chainDMethodContracts)),
      model: 'first-party-gnm@1', runtime: observeRuntime(), importedAuthority: false, scientificQualification: false,
      comparisonPolicy: { kind: 'canonical-declared-values@1', numericAbsoluteTolerance: 0, numericRelativeTolerance: 0 } };
  }
  async function seal(project) {
    const body = { kind: 'chain-d-exact-capsule@1', project, binding: await binding(project) };
    return JSON.stringify({ ...body, sha256: sha(canonical(body)) });
  }
  async function prepare(capsule, signal) {
    check(!signal?.aborted, 'CANCELLED');
    const saved = parse(capsule), current = await binding(saved.project);
    check(same(current, saved.binding) && !signal?.aborted, 'VERSION_UNAVAILABLE');
    return { protocol: 'chain-d-exact-preview@1', capsuleSHA256: sha(capsule), bindingSHA256: sha(canonical(current)),
      binding: current, importedAuthority: false };
  }
  async function create(request, signal) {
    const before = observeRuntime();
    const run = await runDeclaredChainD(request, signal), capsule = await seal(run.project);
    check(same(before, parse(capsule).binding.runtime) && !signal?.aborted, 'VERSION_CHANGED_DURING_RUN');
    return { project: run.project, capsule };
  }
  async function recalculate(capsule, preview, signal) {
    const current = await prepare(capsule, signal);
    check(same(current, preview), 'PREVIEW_CHANGED');
    const saved = parse(capsule), original = await reopenChainDProject(saved.project);
    const fresh = await create(current.binding.request, signal), next = parse(fresh.capsule);
    check(same(next.binding, saved.binding), 'VERSION_CHANGED_DURING_RUN');
    const reopened = await reopenChainDProject(fresh.project);
    const sameValues = same(original.result.results, reopened.result.results);
    return { ...fresh, comparison: { kind: 'chain-d-exact-recalculation@1', sameValues,
      comparison: sameValues ? 'declared-values-match' : 'result-mismatch', parentCapsuleSHA256: current.capsuleSHA256,
      freshCapsuleSHA256: sha(fresh.capsule), bindingSHA256: current.bindingSHA256, importedAuthority: false,
      scientificQualification: false } };
  }
  return { create, prepare, recalculate };
}
