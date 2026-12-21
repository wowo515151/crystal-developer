import { startBrowserCapturedChainB, probeBrowserCapturedChainB } from './chain-b-captured-browser-host.mjs';

// Copy ordinary wire data without invoking accessors or serialization hooks.
function snapshotParallelInput(input) {
  let nodes = 0, characters = 0;
  const active = new WeakSet();
  const invalid = () => { throw new TypeError('Captured requests must be ordinary JSON data.'); };
  function copy(value, depth) {
    if (++nodes > 512 || depth > 10) throw new RangeError('Captured requests exceed the input limit.');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') { if (!Number.isFinite(value)) invalid(); return value; }
    if (typeof value === 'string') {
      characters += value.length;
      if (characters > 64000) throw new RangeError('Captured requests exceed the input limit.');
      return value;
    }
    if (typeof value !== 'object' || active.has(value)) return invalid();
    const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) invalid();
    active.add(value);
    const keys = Reflect.ownKeys(value);
    let result;
    if (array) {
      const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
      if (!Number.isSafeInteger(length) || length < 0 || length > 256 || keys.length !== length + 1) invalid();
      result = new Array(length);
      Object.defineProperty(result, 'toJSON', { value:undefined });
      for (let i = 0; i < length; i++) {
        const d = Object.getOwnPropertyDescriptor(value, String(i));
        if (!d || !Object.hasOwn(d, 'value') || !d.enumerable) invalid();
        result[i] = copy(d.value, depth + 1);
      }
    } else {
      if (keys.length > 32) invalid();
      result = Object.create(null);
      for (const key of keys) {
        if (typeof key !== 'string' || ['__proto__','prototype','constructor','toJSON'].includes(key)) invalid();
        const d = Object.getOwnPropertyDescriptor(value, key);
        if (!d || !Object.hasOwn(d, 'value') || !d.enumerable) invalid();
        characters += key.length;
        if (characters > 64000) throw new RangeError('Captured requests exceed the input limit.');
        result[key] = copy(d.value, depth + 1);
      }
    }
    active.delete(value);
    return result;
  }
  return copy(input, 0);
}

// The fixed Chain B host owns both worker leases and validates each capture.
export async function runOpenChemLibCapturedParallel(input, { signal } = {}) {
  const snapshot = snapshotParallelInput(input);
  if (!snapshot || Reflect.ownKeys(snapshot).length !== 1 || !Object.hasOwn(snapshot, 'parallelCaptures') ||
      !Array.isArray(snapshot.parallelCaptures) || snapshot.parallelCaptures.length !== 2)
    throw new TypeError('Provide exactly two captured requests in parallelCaptures.');
  const encoded = JSON.stringify(snapshot.parallelCaptures);
  if (new TextEncoder().encode(encoded).length > 64000) throw new RangeError('Captured requests exceed the input limit.');
  const requests = JSON.parse(encoded);
  const cancelled = () => new DOMException('Run cancelled.', 'AbortError');
  if (signal?.aborted) throw cancelled();
  if (!await probeBrowserCapturedChainB()) throw new Error('The fixed captured-source runtime is not provisioned.');
  if (signal?.aborted) throw cancelled();
  const owner = new AbortController(), tasks = [];
  const abort = () => owner.abort();
  signal?.addEventListener('abort', abort, { once:true });
  try {
    for (const request of requests) {
      const task = startBrowserCapturedChainB(request, owner.signal);
      // Observe rejection immediately, including a later admission failure.
      task.result.catch(() => {});
      tasks.push(task);
    }
    const projects = await Promise.all(tasks.map(task => task.result));
    await Promise.all(tasks.map(task => task.settled));
    if (signal?.aborted) throw cancelled();
    // This fixed module is emitted by the opt-in owned host. Default registry
    // imports do not load it or require a provisioned TypeScript runtime.
    const inspector = new URL('../../../packages/chains/src/chain-b-study.js', import.meta.url);
    const { inspectCapturedChainBProject } = await import(inspector.href);
    const inspected = await Promise.all(projects.map(project => inspectCapturedChainBProject(project, owner.signal)));
    if (signal?.aborted) throw cancelled();
    const bindings = inspected.map(({ trust, evidence }) => {
      if (trust !== 'integrity-checked-untrusted') throw new Error('Captured result was not inspected.');
      const result = evidence.result, node = result.outputs[0], value = node.artifact.value;
      const selected = value.attempts.find(attempt => attempt.seed === value.selectedSeed && attempt.status === 'success');
      if (evidence.kind !== 'chain-b-captured-native@1' || result.executionKind !== 'native' ||
          value.engine !== 'OpenChemLib JS 9.26.0' || !selected || !Number.isFinite(selected.minimizedEnergy))
        throw new Error('Captured result has no supported successful candidate.');
      return { inputs:result.inputsSHA256, definition:result.definitionSHA256, artifact:node.artifact.sha256,
        seed:selected.seed, energy:selected.minimizedEnergy, units:value.energyUnits };
    });
    return {
      summary:'Two independent captured-source OpenChemLib jobs completed. Each selected seed is relative to its own sample.',
      metrics:bindings.flatMap((b, i) => [
        { label:'Job ' + (i+1) + ' selected seed', value:b.seed, units:'fixed seed' },
        { label:'Job ' + (i+1) + ' minimized energy', value:b.energy, units:b.units },
      ]),
      provenance:{ engine:'OpenChemLib JS 9.26.0', mode:'independent browser worker jobs',
        energyUnitBasis:inspected[0].evidence.result.outputs[0].artifact.value.unitBasis,
        sourceTrust:'caller-supplied-unverified', scientificQualification:false,
        job1Inputs:bindings[0].inputs, job1Definition:bindings[0].definition, job1Artifact:bindings[0].artifact,
        job2Inputs:bindings[1].inputs, job2Definition:bindings[1].definition, job2Artifact:bindings[1].artifact,
        scope:'Sample-relative force-field results; no kernel threading, CPU overlap, or speed claim.' },
    };
  } finally {
    owner.abort(); // Existing host retains any abandoned lease until its acknowledgment.
    signal?.removeEventListener('abort', abort);
  }
}

// Authored water fixture from tests/fixtures/rdkit-descriptors-reference.json.
export const openChemLibParallelExample = {"id":"ocl-two-captured-water","label":"Two authored water captures - independent workers","input":{"parallelCaptures":[{"version":1,"capture":{"cid":"1","sourceUrl":"https://pubchem.ncbi.nlm.nih.gov/compound/1","retrievalUrl":"https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d","retrievedAt":"2026-12-20T00:00:00Z","rights":"Authored fixture only; not retrieved from PubChem.","representation":"PubChem SDF text returned by maintained client","dimension":3,"identityCheck":"Embedded CID matches the requested CID.","sdf":"water\nCrystalDeveloper 3D\nHand-authored supplied-geometry fixture\n  3  2  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 O      0  0  0  0  0  0  0  0  0  0  0\n    0.9572    0.0000    0.0000 H      0  0  0  0  0  0  0  0  0  0  0\n   -0.2400    0.9266    0.0000 H      0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0\n  1  3  1  0\nM  END\n> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n","sha256":"e8830c89b2ffe1436fd43a413e44a3dabd6644e8576a1f4eeb809fbff8998543"},"options":{"conformerCount":2,"maxIterations":1000,"forceFieldTable":"MMFF94"}},{"version":1,"capture":{"cid":"1","sourceUrl":"https://pubchem.ncbi.nlm.nih.gov/compound/1","retrievalUrl":"https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d","retrievedAt":"2026-12-20T00:00:00Z","rights":"Authored fixture only; not retrieved from PubChem.","representation":"PubChem SDF text returned by maintained client","dimension":3,"identityCheck":"Embedded CID matches the requested CID.","sdf":"water\nCrystalDeveloper 3D\nHand-authored supplied-geometry fixture\n  3  2  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 O      0  0  0  0  0  0  0  0  0  0  0\n    0.9572    0.0000    0.0000 H      0  0  0  0  0  0  0  0  0  0  0\n   -0.2400    0.9266    0.0000 H      0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0\n  1  3  1  0\nM  END\n> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n","sha256":"e8830c89b2ffe1436fd43a413e44a3dabd6644e8576a1f4eeb809fbff8998543"},"options":{"conformerCount":2,"maxIterations":1000,"forceFieldTable":"MMFF94"}}]}};
