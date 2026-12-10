import { validateRDKitDescriptorInput } from './rdkit-descriptors-contract.mjs';

const PACKAGE_VERSION = '2026.9.3';
const PACKAGE_NAME = '@rdkit/rdkit';
const LICENSE = 'BSD-3-Clause';
const WASM_MEMBER = 'RDKit_minimal.wasm';
const MAX_ERROR_CHARS = 320;

export function assertRDKitWorkerVersionToken(workerUrl) {
  const url = workerUrl instanceof URL ? workerUrl : new URL(String(workerUrl));
  if (!/^[0-9a-f]{40}$/u.test(url.searchParams.get('v') || '')
    || url.searchParams.get('engine') !== PACKAGE_VERSION) {
    throw new Error('RDKit worker source or package version token is invalid.');
  }
  return PACKAGE_VERSION;
}

function workerMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, MAX_ERROR_CHARS) || 'RDKit descriptor request failed.';
}

async function loadPinnedRuntime() {
  const workerUrl = new URL(globalThis.location?.href || import.meta.url);
  assertRDKitWorkerVersionToken(workerUrl);
  const wasmUrl = new URL('../../../assets/solvers/rdkit-2026.9.3-minimal.wasm', workerUrl);
  wasmUrl.searchParams.set('v', workerUrl.searchParams.get('v'));
  wasmUrl.searchParams.set('engine', PACKAGE_VERSION);
  if (wasmUrl.origin !== globalThis.location?.origin) {
    throw new Error('RDKit runtime assets must be same-origin with this worker.');
  }
  const initialize = globalThis.initRDKitModule;
  if (typeof initialize !== 'function') throw new Error('Pinned RDKit wrapper did not export its runtime initializer.');
  const runtime = await initialize({
    locateFile(filename) {
      if (filename !== WASM_MEMBER) throw new Error(`Unexpected RDKit runtime asset: ${String(filename).slice(0, 80)}`);
      return wasmUrl.href;
    },
  });
  if (!runtime || typeof runtime.get_mol !== 'function') throw new Error('Pinned RDKit runtime is missing get_mol.');
  return runtime;
}

export function createRDKitWorkerHandler({ runtimeFactory = loadPinnedRuntime, postMessage }) {
  if (typeof runtimeFactory !== 'function' || typeof postMessage !== 'function') throw new TypeError('Worker handler requires a runtime factory and message sink.');
  let runtimePromise;
  let requestSeen = false;
  return async event => {
    if (requestSeen) {
      postMessage({ ok: false, error: 'This RDKit worker accepts one request only.' });
      return;
    }
    requestSeen = true;
    let molecule = null;
    try {
      if (event?.data?.type !== 'calculate') throw new TypeError('Unknown RDKit worker message.');
      const parsedInput = validateRDKitDescriptorInput(event.data.input);
      runtimePromise ??= Promise.resolve().then(runtimeFactory);
      const runtime = await runtimePromise;
      // Ask the pinned parser to retain the submitted explicit H atom records;
      // hosted 2026.9.3 checks must confirm this option for V2000 input.
      molecule = runtime.get_mol(parsedInput.molBlock, JSON.stringify({ removeHs: false }));
      if (!molecule) throw new Error('RDKit could not parse the supplied V2000 MOL block.');
      if (typeof molecule.is_valid !== 'function' || !molecule.is_valid()) throw new Error('RDKit rejected the supplied molecule as invalid.');
      // The strict input parser's records are authoritative display counts.
      // The JS atom/bond count API's explicit-H semantics are not established.
      const atomCount = parsedInput.atomCount;
      const bondCount = parsedInput.bondCount;
      if (typeof molecule.get_descriptors !== 'function') throw new Error('RDKit molecule is missing descriptor access.');
      const descriptors = JSON.parse(molecule.get_descriptors());
      const averageMolecularWeightDa = descriptors?.amw;
      if (!Number.isFinite(averageMolecularWeightDa) || averageMolecularWeightDa <= 0) {
        throw new Error('RDKit average molecular-weight descriptor is missing or non-finite.');
      }
      postMessage({ ok: true, result: {
        summary: 'RDKit.js computed bounded descriptors for the caller-supplied V2000 structure. Parsed atom count counts explicit submitted atoms. Average molecular weight follows the pinned RDKit descriptor and its implicit-hydrogen conventions. The viewer receives the exact submitted MOL block; no coordinates are generated, changed, or optimized.',
        metrics: [
          { label: 'Supplied V2000 atom records (explicit atoms)', value: atomCount, units: 'atoms' },
          { label: 'Supplied V2000 bond records', value: bondCount, units: 'bonds' },
          { label: 'RDKit average molecular-weight descriptor', value: averageMolecularWeightDa, units: 'Da' },
        ],
        structure: { format: 'mol', data: parsedInput.molBlock, label: 'Caller-supplied 3D V2000 geometry (unchanged)', units: 'angstrom' },
        provenance: {
          engine: 'RDKit.js', version: PACKAGE_VERSION, license: LICENSE,
          source: 'https://github.com/rdkit/rdkit-js',
          method: 'Strictly parsed V2000 atom/bond record counts and RDKit average molecular-weight descriptor for one caller-supplied molecule.',
          packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, descriptor: 'amw',
          inputAtomCount: 'explicit atoms in the submitted V2000 block',
          coordinateUnits: 'angstrom', coordinateSource: 'exact original caller-supplied MOL block',
          scope: 'A bounded structure descriptor only. No energy, forces, geometry generation or optimization, conformer generation/ranking, docking, binding, biological activity, prediction, or scientific accuracy claim.',
        },
      } });
    } catch (error) {
      postMessage({ ok: false, error: workerMessage(error) });
    } finally {
      try { molecule?.delete?.(); } catch { /* keep cleanup best-effort after all result paths */ }
    }
  };
}

