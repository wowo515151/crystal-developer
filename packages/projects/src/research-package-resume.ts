import { canonical, freeze, hash, object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { planMultiChainInvalidation, checkMultiChainNodeRetention,
  type MultiChainInvalidationDefinition, type MultiChainInputChange } from '../../chains/src/chain-invalidation.ts';
import { validateResearchPackageJSON } from './research-package.ts';

function requireEvidence(ok: unknown, code: string): asserts ok {
  if (!ok) throw Object.assign(new Error(code), { code });
}

function study(value: unknown) {
  const row = object(value, ['schema', 'definition', 'inputs', 'runtime', 'environment', 'permissions']);
  requireEvidence(row.schema === 'chain-study-bindings@1', 'UNSUPPORTED_STUDY');
  const definition = row.definition as MultiChainInvalidationDefinition;
  object(definition, ['schemaVersion', 'id', 'nodes', 'outputs', 'limits']);
  requireEvidence(Array.isArray(definition.nodes) && definition.nodes.length <= 256, 'UNSUPPORTED_CHAIN');
  const inputs = row.inputs;
  requireEvidence(inputs && typeof inputs === 'object' && !Array.isArray(inputs) &&
    Object.keys(inputs).length <= 32 && Object.values(inputs).every(item => item !== null), 'INVALID_INPUTS');
  for (const key of ['runtime', 'environment', 'permissions']) hash(row[key]);
  return { definition, inputs: inputs as Record<string, unknown>, runtime: row.runtime,
    environment: row.environment, permissions: row.permissions };
}

/** Pinned manifest identity comes from outside the archive. No output or execution capability escapes. */
export async function inspectResearchPackageResume(archiveText: string, recordedManifestSHA256: string, currentText: string) {
  hash(recordedManifestSHA256);
  const current = object(parseJSON(currentText), ['source', 'study']);
  const next = study(current.study);
  const { manifest } = await validateResearchPackageJSON(archiveText, sha256Text);
  requireEvidence(manifest.integrity.sha256 === recordedManifestSHA256, 'ARCHIVE_SUBSTITUTION');
  requireEvidence(manifest.completeness.state === 'complete' &&
    manifest.entries.every(item => item.availability === 'included'), 'INCOMPLETE_ARCHIVE');
  const source = manifest.entries.find(item => item.kind === 'source')!;
  const inputs = manifest.entries.find(item => item.kind === 'inputs')!;
  requireEvidence(source.data != null && current.source != null, 'MISSING_SOURCE');
  const events = manifest.entries.find(item => item.kind === 'events')!;
  const history = object(events.data, ['schema', 'completed']);
  requireEvidence(history.schema === 'chain-completed@1' && Array.isArray(history.completed) &&
    history.completed.length <= 256, 'INVALID_HISTORY');
  const prior = study(inputs.data);
  const initial = await planMultiChainInvalidation(prior.definition, []);
  const nodes = new Map(prior.definition.nodes.map(node => [node.id, node]));
  const recorded = new Map<string, string>();
  for (const event of history.completed) {
    const row = object(event, ['nodeId', 'resultSHA256']);
    hash(row.resultSHA256);
    requireEvidence(typeof row.nodeId === 'string' && !recorded.has(row.nodeId), 'INVALID_EVENT_NODE');
    const node = nodes.get(row.nodeId);
    requireEvidence(node, 'INVALID_EVENT_NODE');
    // A completion can follow any independent work, but every parent must already have finished.
    requireEvidence(node.bindings.every(binding => 'input' in binding || recorded.has(binding.node)),
      'INVALID_COMPLETION_ORDER');
    recorded.set(row.nodeId, row.resultSHA256);
  }
  const candidate = await planMultiChainInvalidation(next.definition, []);
  const external = new Set(prior.definition.nodes.flatMap(node =>
    node.bindings.flatMap(binding => 'input' in binding ? [binding.input] : [])));
  const keys = [...external].sort();
  for (const record of [prior.inputs, next.inputs]) {
    requireEvidence(canonical(Object.keys(record).sort()) === canonical(keys), 'INPUT_SET_MISMATCH');
  }
  const changes: MultiChainInputChange[] = keys.filter(key => canonical(prior.inputs[key]) !== canonical(next.inputs[key]))
    .map(input => ({ input, scope: 'descendants', reason: 'canonical value changed' }));
  const plan = await planMultiChainInvalidation(prior.definition, changes);
  const global: string[] = [];
  if (canonical(source.data) !== canonical(current.source)) global.push('source');
  if (initial.definitionSHA256 !== candidate.definitionSHA256) global.push('definition');
  for (const key of ['runtime', 'environment', 'permissions'] as const) {
    if (prior[key] !== next[key]) global.push(key);
  }
  if (manifest.replayCompatibility.runtime?.sha256 !== prior.runtime)
    global.push('runtime-conflict');
  if (manifest.replayCompatibility.blockers.length) global.push('unresolved-package-replay');
  const artifacts = new Map(manifest.entries.filter(entry => entry.kind === 'artifact-data').map(entry => [entry.id, entry]));
  requireEvidence(artifacts.size === prior.definition.nodes.length && recorded.size === artifacts.size, 'ARTIFACT_COUNT');
  const rows = [];
  for (const { id } of prior.definition.nodes) {
    const item = artifacts.get(id);
    requireEvidence(item && item.bytes && item.sha256, 'MISSING_ARTIFACT');
    const output = object(item.data, ['nodeId', 'sourceSHA256', 'inputsSHA256', 'eventsSHA256', 'result']);
    requireEvidence(output.nodeId === id && output.eventsSHA256 === events.sha256 &&
      output.sourceSHA256 === source.sha256 && output.inputsSHA256 === inputs.sha256 &&
      typeof output.result === 'object' && output.result !== null && Object.keys(output.result).length > 0, 'STALE_ARTIFACT_BINDING');
    requireEvidence(recorded.get(id) === await sha256Text(canonical(output.result)), 'RESULT_MISMATCH');
    const changedInputs = plan.invalidated.find(row => row.nodeId === id)?.reasons.map(change => change.input) ?? [];
    if (!global.length && !changedInputs.length) checkMultiChainNodeRetention(plan, id, initial.definitionSHA256);
    rows.push({ nodeId: id, sha256: item.sha256, bytes: item.bytes, changedInputs,
      status: global.length || changedInputs.length ? 'stale' : 'independent-integrity-checked' });
  }
  return freeze({ schema: 'research-package-resume-inspection@1', resumeAllowed: false, manifestSHA256: recordedManifestSHA256,
    archivedDefinitionSHA256: initial.definitionSHA256, currentDefinitionSHA256: candidate.definitionSHA256,
    currentStudySHA256: await sha256Text(canonical(current)), global, rows });
}
