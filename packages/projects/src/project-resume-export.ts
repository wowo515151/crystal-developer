import type { JsonValue } from '../../contracts/generated/dtos.js';
import { canonical, freeze, hash, object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { planMultiChainInvalidation, type MultiChainInvalidationDefinition } from '../../chains/src/chain-invalidation.ts';
import { createOwnedProjectContracts } from './owned-project-contracts.ts';
import { validatePortableProject } from './store.ts';
import { researchPackageLimits, sealResearchPackage, type ResearchEntryDraft } from './research-package.ts';
import { inspectResearchPackageResume } from './research-package-resume.ts';

function requireCapture(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Object.assign(new Error(reason), { code: reason });
}

const digest = (value: unknown) => sha256Text(canonical(value));
function entry(kind: ResearchEntryDraft['kind'], data: unknown, id: string = 'record:' + kind): ResearchEntryDraft {
  return { id, kind, path: 'study/' + (kind === 'artifact-data' ? 'output-' + id : kind) + '.json', required: true,
    availability: 'included', data: data as JsonValue };
}

/** Accept only immutable ProjectStore.export and retained-capture JSON. No callback, storage or operator. */
export async function sealProjectResumeInspection(projectText: string, retainedText: string) {
  requireCapture(typeof projectText === 'string' && typeof retainedText === 'string' &&
    projectText.length + retainedText.length <= researchPackageLimits.bytes, 'INVALID_CAPTURE_BUDGET');
  const encoder = new TextEncoder();
  requireCapture(encoder.encode(projectText).length + encoder.encode(retainedText).length <= researchPackageLimits.bytes,
    'INVALID_CAPTURE_BUDGET');
  // Preflight duplicate keys and nesting before the store checks exact, order-sensitive hashes.
  requireCapture(JSON.stringify(parseJSON(projectText)) === projectText, 'EXPECTED_PROJECT_EXPORT');
  const capture = object(parseJSON(retainedText), ['runId', 'events', 'artifacts']);
  const project = await validatePortableProject(projectText, { contracts: createOwnedProjectContracts(),
    hash: sha256Text, timestamp: () => { throw new Error('Unexpected timestamp request'); } });
  const run = project.runs.find(row => row.runId === capture.runId);
  // Finalizing a run increments the envelope counter without creating a new document.
  requireCapture(run?.state === 'succeeded' && run.projectRevision === project.revisions.at(-1)?.revision &&
    !run.packs.length && !run.manifest.models.length, 'UNSUPPORTED_RUN');
  const revision = project.revisions.find(row => row.revision === run.projectRevision)!;
  const manifest = run.manifest;
  const captured = object(run.input.inputs, ['definition', 'inputs']);
  const definition = captured.definition as unknown as MultiChainInvalidationDefinition;
  await planMultiChainInvalidation(definition, []);
  const coverage = object(manifest.coverage, ['profile', 'runtimeSHA256']);
  requireCapture(coverage.profile === 'chain-study-bindings@1', 'UNSUPPORTED_CAPTURE');
  hash(coverage.runtimeSHA256);
  const external = new Set(definition.nodes.flatMap(node =>
    node.bindings.flatMap(binding => 'input' in binding ? [binding.input] : [])));
  requireCapture(external.size === manifest.scenarios.length && manifest.scenarios.every(item =>
    external.has(item.id) && canonical(item.inputPath) === canonical(['inputs', item.id])), 'SCENARIO_MISMATCH');
  const algorithms = new Map(manifest.versions.algorithms.map(item => [item.id, item.version]));
  requireCapture(algorithms.size === new Set(definition.nodes.map(node => node.operator)).size &&
    definition.nodes.every(node => algorithms.has(node.operator)), 'ALGORITHM_MISMATCH');
  const events = object(capture.events, ['status', 'value']);
  requireCapture(events.status === 'retained' && Array.isArray(capture.artifacts) &&
    capture.artifacts.length === run.artifacts.length && run.artifacts.length === definition.nodes.length, 'INCOMPLETE_CAPTURE');
  const remaining = new Map(run.artifacts.map(summary => [summary.id, summary]));
  const results = new Map<string, unknown>();
  const rights = new Map<string, unknown>();
  const bindings: unknown[] = [];
  for (const raw of capture.artifacts) {
    const item = object(raw, ['artifactId', 'status', 'summary', 'source', 'format', 'kind', 'rowType',
      'provenance', 'value', 'durability']);
    const node = definition.nodes.find(row => row.id === item.artifactId);
    const summary = node && remaining.get(node.id);
    requireCapture(node && summary && summary.status === 'complete' && summary.kind === 'json' &&
      item.status === 'retained' && item.kind === summary.kind && item.format === 'json' && item.rowType === 'generic' &&
      (item.durability === 'memory' || item.durability === 'indexeddb') &&
      canonical(item.summary) === canonical(summary) && canonical(item.source) === canonical(run.source) &&
      canonical(item.provenance) === canonical(summary.provenance), 'ARTIFACT_IDENTITY');
    remaining.delete(node.id);
    const provenance = summary.provenance;
    const ports = node.bindings.map(binding => 'input' in binding ? binding.input : binding.node);
    requireCapture(provenance.methodId === node.operator && provenance.methodVersion === algorithms.get(node.operator) &&
      canonical(provenance.inputIds) === canonical(ports) && provenance.sources.length > 0, 'OPERATOR_BINDING');
    const seen = new Set<string>();
    for (const reference of provenance.sources) {
      requireCapture(!seen.has(reference.id) && reference.license.trim() &&
        (!rights.has(reference.id) || canonical(rights.get(reference.id)) === canonical(reference)), 'SOURCE_CONFLICT');
      seen.add(reference.id);
      rights.set(reference.id, reference);
    }
    const result = { format: item.format, kind: item.kind, value: item.value, rowType: item.rowType,
      source: item.source, provenance: item.provenance };
    requireCapture(item.value != null && encoder.encode(canonical(item.value)).length === summary.bytes &&
      await digest(result) === summary.hash, 'CAPTURE_MISMATCH');
    results.set(node.id, result);
    bindings.push({ nodeId: node.id, summary });
  }

  const { releaseId, versions, emittedHash, budget, seed, scenarios } = manifest;
  const { schemaId, schemaVersion, schemaHash } = run.input;
  const environment = { releaseId, versions, emittedHash, budget, seed, schemaId, schemaVersion, schemaHash };
  const permissions = { status: 'unresolved', references: [...rights.values()] };
  const study = { schema: 'chain-study-bindings@1', definition, inputs: captured.inputs, runtime: coverage.runtimeSHA256,
    environment: await digest(environment), permissions: await digest(permissions) };
  const evidence = { projectId: project.id, revision: revision.revision, revisionSHA256: revision.hash,
    runId: run.runId, runSHA256: run.hash, inputSHA256: run.input.hash, environment, permissions, scenarios, bindings };
  const entries = [entry('source', run.source), entry('inputs', study), entry('events', events.value), entry('evidence', evidence)];
  const sourceSHA256 = await digest(run.source), inputsSHA256 = await digest(study), eventsSHA256 = await digest(events.value);
  for (const [nodeId, result] of results) {
    entries.push(entry('artifact-data', { nodeId, result, sourceSHA256, inputsSHA256, eventsSHA256 }, nodeId));
  }
  const archive = await sealResearchPackage({ packageId: run.runId, createdAt: revision.savedAt,
    producer: { id: 'project-chain-inspection', version: '1' },
    completeness: { requestedState: 'complete', dependencyInventory: 'complete', reasons: [] },
    replayCompatibility: { state: 'requires-dependencies' }, entries, dependencies: [] }, sha256Text);
  const currentText = canonical({ source: run.source, study });
  const pin = archive.manifest.integrity.sha256;
  const report = await inspectResearchPackageResume(archive.text, pin, currentText);
  return freeze({ archiveText: archive.text, currentText, report,
    custody: { schema: 'project-study-custody@1', manifestSHA256: pin, archiveSHA256: await sha256Text(archive.text),
      runSHA256: run.hash, projectSHA256: await sha256Text(projectText), currentStudySHA256: report.currentStudySHA256,
      retainSeparately: true, rightsGranted: false, resumeAllowed: false } });
}
