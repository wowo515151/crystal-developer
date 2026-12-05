import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { assertQftRHFManifestPaths } from '../scripts/publish-qft-rhf-runtime.mjs';
import { normalizeQftRHFInput, QFT_RHF_STO3G_REFERENCE } from '../dataviewer/solvers/adapters/qft-rhf-sto3g-contract.mjs';

const WORKER_SOURCE = readFileSync(new URL('../dataviewer/solvers/adapters/qft-rhf-sto3g-worker.js', import.meta.url), 'utf8');
const CORE_ORDER = ['basis.js', 'basis631.js', 'linalg.js', 'integrals.js', 'eri.js', 'scf.js', 'uhf.js', 'props.js', 'fci2.js', 'engine.js', 'optimize.js', 'vib.js'];

test('public QFT manifest preserves relative js paths under one versioned directory', () => {
  const pin = JSON.parse(readFileSync(new URL('../solver-pipeline/qft-rhf-sto3g-runtime.json', import.meta.url), 'utf8'));
  const directory = 'assets/solvers/qft-c82e243ed7324d488d46ab55031cff3575680d55';
  const manifest = { publicRuntimeDirectory: directory, coreImportOrder: pin.coreImportOrder,
    files: pin.files.map(file => ({ path: `${directory}/${file.path}` })) };
  assertQftRHFManifestPaths(manifest);
  assert.equal(manifest.files[0].path, `${directory}/js/basis.js`);
  assert.throws(() => assertQftRHFManifestPaths({ ...manifest, files: [{ path: `${directory}/js/js/basis.js` }, ...manifest.files.slice(1)] }));
  assert.throws(() => assertQftRHFManifestPaths({ ...manifest, files: [{ path: 'js/basis.js' }, ...manifest.files.slice(1)] }));
});

test('QFT contract accepts bounded neutral singlet H2 and rejects unsupported request fields', () => {
  const normalized = normalizeQftRHFInput(QFT_RHF_STO3G_REFERENCE.input);
  assert.equal(normalized.atomCount, 2);
  assert.equal(normalized.electronCount, 2);
  assert.match(normalized.xyzText, /H 0\.735000 0\.000000 0\.000000/u);
  assert.throws(() => normalizeQftRHFInput({ ...QFT_RHF_STO3G_REFERENCE.input, charge: 1 }), /neutral molecules only/u);
  assert.throws(() => normalizeQftRHFInput({ ...QFT_RHF_STO3G_REFERENCE.input, code: 'no scripts' }), /only xyzText/u);
  assert.throws(() => normalizeQftRHFInput({ ...QFT_RHF_STO3G_REFERENCE.input, xyzText: '1\nF\nF 0 0 0' }), /outside the supported/u);
});

test('QFT classic worker loads only the pinned core and forwards the exact four-field request', async () => {
  const imports = [], messages = [], listeners = new Map();
  const fakeSelf = {
    location: { href: 'https://example.test/crystal-developer/dataviewer/solvers/adapters/qft-rhf-sto3g-worker.js?engine=c82e243ed7324d488d46ab55031cff3575680d55' },
    App: { engine: { async compute(xyzText, charge, multiplicity, basis, progress) {
      assert.equal(charge, 0); assert.equal(multiplicity, 1); assert.equal(basis, 'STO-3G');
      assert.equal(typeof progress, 'function');
      const lines = xyzText.trim().split('\n');
      assert.equal(lines[0], '2');
      return { mult: 1, basisName: 'STO-3G', scf: { E: -1.1169989968520073, Eelec: -1.8369679912778576, Enuc: 0.7199689944258503,
        converged: true, iterations: 2, nelec: 2, nocc: 1, nb: 2 } };
    } } },
    addEventListener(type, callback) { listeners.set(type, callback); },
    postMessage(message) { messages.push(message); },
  };
  const sandbox = { self: fakeSelf, URL, Set, Number, Math, String, TypeError, RangeError, Error, importScripts: (...urls) => imports.push(...urls) };
  vm.runInNewContext(WORKER_SOURCE, sandbox, { timeout: 1000, filename: 'first-party-qft-worker-fixture.js' });
  assert.equal(imports.length, 12);
  assert.deepEqual(imports.map(url => new URL(url).pathname.split('/').pop()), CORE_ORDER);
  assert.ok(imports.every(url => new URL(url).pathname.includes('/assets/solvers/qft-c82e243ed7324d488d46ab55031cff3575680d55/js/')));

  const request = { xyzText: QFT_RHF_STO3G_REFERENCE.input.xyzText, charge: 0, multiplicity: 1, basis: 'STO-3G' };
  await listeners.get('message')({ data: { type: 'run', id: 1, request } });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'result');
  assert.equal(messages[0].result.metrics.find(metric => metric.label === 'RHF total energy (electronic + nuclear)').value, -1.1169989968520073);
  assert.equal(messages[0].result.provenance.totalEnergyField, 'scf.E');
  assert.match(messages[0].result.structure.data, /H 0\.735000 0\.000000 0\.000000/u);

  messages.length = 0;
  await listeners.get('message')({ data: { type: 'run', id: 2, request: { ...request, derivedDistanceAngstrom: 0.735 } } });
  assert.equal(messages[0].type, 'error');
  assert.equal(messages[0].phase, 'input-validation');
  assert.match(messages[0].message, /exactly xyzText/u);
});
