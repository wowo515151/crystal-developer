import { startBrowserCapturedChainB, probeBrowserCapturedChainB } from './chain-b-captured-browser-host.mjs';

// The fixed Chain B host owns both worker leases and validates each capture.
export async function runOpenChemLibCapturedParallel(input, { signal } = {}) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype ||
      Reflect.ownKeys(input).length !== 1 || !Object.hasOwn(input, 'parallelCaptures') ||
      !Array.isArray(input.parallelCaptures) || input.parallelCaptures.length !== 2)
    throw new TypeError('Provide exactly two captured requests in parallelCaptures.');
  const encoded = JSON.stringify(input.parallelCaptures);
  if (encoded.length > 64000) throw new RangeError('Captured requests exceed the input limit.');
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
    const bindings = projects.map(project => {
      if (typeof project !== 'string' || project.length > 8388608) throw new Error('Captured result exceeds its limit.');
      const record = JSON.parse(project).revisions.at(-1).document.authoredRecords[0];
      const result = record.result, node = result.outputs[0], value = node.artifact.value;
      const selected = value.attempts.find(attempt => attempt.seed === value.selectedSeed && attempt.status === 'success');
      if (record.kind !== 'chain-b-captured-native@1' || result.executionKind !== 'native' ||
          value.engine !== 'OpenChemLib JS 9.26.0' || !selected || !Number.isFinite(selected.minimizedEnergy))
        throw new Error('Captured result has no supported successful candidate.');
      return { inputs:result.inputsSHA256, definition:result.definitionSHA256, artifact:node.artifact.sha256,
        seed:selected.seed, energy:selected.minimizedEnergy };
    });
    return {
      summary:'Two independent captured-source OpenChemLib jobs completed. Each selected seed is relative to its own sample.',
      metrics:bindings.flatMap((b, i) => [
        { label:'Job ' + (i+1) + ' selected seed', value:b.seed, units:'fixed seed' },
        { label:'Job ' + (i+1) + ' minimized energy', value:b.energy, units:'kcal/mol' },
      ]),
      provenance:{ engine:'OpenChemLib JS 9.26.0', mode:'independent browser worker jobs',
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
