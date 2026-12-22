// Explicit retained-source recalculation. Imported evidence never supplies code,
// a runtime, a case handle, or authority to execute a caller's definition.
// The same sorted-key JSON convention as packages/imports/src/json.ts. Inputs
// here are bounded, validated JSON returned by the native inspector.
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);

const check = (ok, message) => { if (!ok) throw Error(message); };
const hash = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  b => b.toString(16).padStart(2, '0')).join('');
const equal = (a, b) => canonical(a) === canonical(b);

/** Validate through the existing native inspector and compare against the current
 * closed catalogue. No calculation is dispatched by preparation. */
export async function prepareChainFReplay(client, project, signal) {
  check(typeof project === 'string' && project.length > 0 && project.length <= 1048576 &&
    new TextEncoder().encode(project).byteLength <= 1048576, 'Project exceeds the supported limit.');
  const opened = await client.inspect(project, signal);
  check(typeof client.prepareReplay === 'function', 'Version-bound replay is unavailable.');
  const binding = await client.prepareReplay(project, signal);
  const { evidence } = opened, ref = evidence.case;
  check(binding.protocol === 'chain-f-replay@2' && equal(binding.source, ref.source) &&
    equal(binding.case, ref) && equal(binding.definition, evidence.result.definition) &&
    binding.definitionSHA256 === evidence.result.definitionSHA256 &&
    binding.inputsSHA256 === evidence.result.inputsSHA256, 'The current declared versions do not match this project.');
  check(!signal?.aborted, 'Cancelled.');
  return { projectSHA256: await hash(project), case: ref, definition: evidence.result.definition,
    definitionSHA256: evidence.result.definitionSHA256, inputsSHA256: evidence.result.inputsSHA256,
    versionBinding: binding, trust: 'integrity-checked-untrusted', runtimeIdentity: 'not-pinned', scientificQualification: false,
    outcomes: evidence.result.results.map(node => ({ id: node.id, status: node.status, code: node.code ?? null,
      artifactSHA256: node.artifact?.sha256 ?? null })) };
}

// Native cost evaluations issue new IDs. Compare the retained value excluding
// only that ID and its dependent output hash, and report both original hashes.
export function comparableChainFResult(result) {
  return result.results.map(node => {
    if (node.id !== 'cost' || !node.artifact) return node;
    const { id, outputHash, ...cost } = node.artifact.value.cost;
    return { id: node.id, status: node.status, receipt: node.receipt,
      value: { ...node.artifact.value, cost } };
  });
}

/** A separate explicit action rechecks the preview and dispatches only the
 * current host's fixed declared study. It cannot execute an imported graph. */
export async function runChainFReplay(client, project, preview, signal) {
  const verified = await prepareChainFReplay(client, project, signal);
  check(equal(verified, preview), 'The selected source changed. Prepare again.');
  const original = await client.inspect(project, signal);
  check(!signal?.aborted, 'Cancelled.');
  const next = await client.run(verified.case.source.studyId, [...verified.case.unreported], signal);
  check(!signal?.aborted && next.trust === 'native-produced', 'Fresh native result unavailable.');
  const a = original.evidence, b = next.evidence;
  const sameInputs = equal(a.case, b.case) && equal(a.result.definition, b.result.definition) &&
    a.result.definitionSHA256 === b.result.definitionSHA256 && a.result.inputsSHA256 === b.result.inputsSHA256;
  const sameValues = sameInputs && equal(comparableChainFResult(a.result), comparableChainFResult(b.result));
  const comparison = { kind: 'chain-f-declared-recalculation@1', parentProjectSHA256: verified.projectSHA256,
    versionBinding: verified.versionBinding,
    newProjectSHA256: await hash(next.project), sameInputs, sameValues,
    comparison: !sameInputs ? 'source-or-definition-mismatch' : sameValues ? 'declared-values-match' : 'result-mismatch',
    excludedFromValueComparison: ['new cost id', 'cost outputHash', 'cost artifact hash'],
    original: verified.outcomes, fresh: b.result.results.map(node => ({ id: node.id, status: node.status,
      code: node.code ?? null, artifactSHA256: node.artifact?.sha256 ?? null })),
    runtimeIdentity: 'not-pinned', scientificQualification: false, importedAuthority: false };
  check(!signal?.aborted, 'Cancelled.');
  return { project: next.project, comparison };
}
