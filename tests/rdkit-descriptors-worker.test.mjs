import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertRDKitWorkerVersionToken, createRDKitWorkerHandler } from '../dataviewer/solvers/adapters/rdkit-descriptors-worker-handler.mjs';
import { validateRDKitDescriptorInput } from '../dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/rdkit-descriptors-reference.json', import.meta.url), 'utf8'));
const input = fixture.cases[1].input;

function fakeMolecule({ atoms = 5, bonds = 4, valid = true, descriptorText = '{"amw":16.043}', descriptorError, deleteError } = {}) {
  return {
    deleted: 0,
    is_valid: () => valid,
    get_num_atoms: heavyOnly => { assert.equal(heavyOnly, false); return atoms; },
    get_num_bonds: () => { throw new Error('must not use undocumented bond-count API'); },
    get_descriptors: () => { if (descriptorError) throw descriptorError; return descriptorText; },
    delete() { this.deleted++; if (deleteError) throw deleteError; },
  };
}

async function invoke({ runtimeFactory, request = { type: 'calculate', input }, messages = [] }) {
  const handler = createRDKitWorkerHandler({ runtimeFactory, postMessage: value => messages.push(value) });
  await handler({ data: request });
  return { messages, handler };
}

test('the owned worker producer returns three finite descriptors and the exact original MOL block through an injected fake runtime', async () => {
  const molecule = fakeMolecule();
  let observedMolBlock = null, observedOptions = null, runtimeCalls = 0;
  const { messages } = await invoke({ runtimeFactory: async () => {
    runtimeCalls++;
    return { get_mol(block, options) { observedMolBlock = block; observedOptions = options; return molecule; } };
  } });
  assert.equal(runtimeCalls, 1);
  assert.equal(observedMolBlock, input.molBlock);
  assert.equal(observedOptions, JSON.stringify({ removeHs: false }));
  assert.equal(molecule.deleted, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ok, true);
  const { result } = messages[0];
  assert.deepEqual(result.metrics.map(item => [item.label, item.value, item.units]), [
    ['Supplied V2000 atom records (explicit atoms)', 5, 'atoms'],
    ['Supplied V2000 bond records', 4, 'bonds'],
    ['RDKit average molecular-weight descriptor', 16.043, 'Da'],
  ]);
  assert.equal(result.structure.format, 'mol');
  assert.equal(result.structure.data, input.molBlock);
  assert.match(result.summary, /implicit-hydrogen conventions/u);
  assert.equal(result.provenance.packageName, '@rdkit/rdkit');
  assert.equal(result.provenance.packageVersion, '2026.9.3');
  assert.match(result.provenance.scope, /No energy, forces, geometry generation or optimization/u);
});

test('lexical and runtime failures are rejected before unsafe use and every returned molecule is deleted', async () => {
  let runtimeCalls = 0, parseCalls = 0;
  const invalid = await invoke({ request: { type: 'calculate', input: { ...input, remote: 'https://example.invalid' } }, runtimeFactory: async () => {
    runtimeCalls++; return { get_mol() { parseCalls++; return fakeMolecule(); } };
  } });
  assert.equal(invalid.messages[0].ok, false);
  assert.equal(runtimeCalls, 0);
  assert.equal(parseCalls, 0);

  const cases = [
    { label: 'invalid molecule', molecule: fakeMolecule({ valid: false }), error: /invalid/u },
    { label: 'missing descriptor', molecule: fakeMolecule({ descriptorText: '{"other":3}' }), error: /missing or non-finite/u },
    { label: 'non-finite descriptor', molecule: fakeMolecule({ descriptorText: '{"amw":null}' }), error: /missing or non-finite/u },
    { label: 'descriptor exception', molecule: fakeMolecule({ descriptorError: new Error('synthetic descriptor failure') }), error: /synthetic descriptor failure/u },
    { label: 'invalid descriptor JSON', molecule: fakeMolecule({ descriptorText: '{broken' }), error: /JSON/u },
  ];
  for (const item of cases) {
    const { messages } = await invoke({ runtimeFactory: async () => ({ get_mol: () => item.molecule }) });
    assert.equal(messages.length, 1, item.label);
    assert.equal(messages[0].ok, false, item.label);
    assert.match(messages[0].error, item.error, item.label);
    assert.equal(item.molecule.deleted, 1, `${item.label}: molecule release`);
  }
  const nullParse = await invoke({ runtimeFactory: async () => ({ get_mol: () => null }) });
  assert.equal(nullParse.messages[0].ok, false);
  assert.match(nullParse.messages[0].error, /could not parse/u);
});

test('one worker handler accepts one request and runtime initialization failures stay bounded data-only errors', async () => {
  let runtimeCalls = 0; const messages = [];
  const handler = createRDKitWorkerHandler({
    runtimeFactory: async () => { runtimeCalls++; throw new Error('synthetic runtime initialization failure'); },
    postMessage: message => messages.push(message),
  });
  await handler({ data: { type: 'calculate', input } });
  await handler({ data: { type: 'calculate', input } });
  assert.equal(runtimeCalls, 1);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].ok, false);
  assert.match(messages[0].error, /synthetic runtime initialization failure/u);
  assert.equal(messages[1].ok, false);
  assert.match(messages[1].error, /one request only/u);
  assert.ok(messages.every(message => JSON.stringify(message).length < 512));
});

test('owned ESM handler requires exact source/package tokens and reads the classic UMD initializer', () => {
  const source = readFileSync(new URL('../dataviewer/solvers/adapters/rdkit-descriptors-worker-handler.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /rdkit-2026\.9\.3-minimal\.js/u);
  assert.match(source, /rdkit-2026\.9\.3-minimal\.wasm/u);
  assert.match(source, /globalThis\.initRDKitModule/u);
  assert.doesNotMatch(source, /await import\(wrapperUrl/u);
  assert.match(source, /assertRDKitWorkerVersionToken\(workerUrl\)/u);
  const sourceCommit = 'a'.repeat(40);
  assert.equal(assertRDKitWorkerVersionToken(`https://example.invalid/rdkit-descriptors-worker-handler.mjs?v=${sourceCommit}&engine=2026.9.3`), '2026.9.3');
  assert.throws(() => assertRDKitWorkerVersionToken('https://example.invalid/rdkit-descriptors-worker-handler.mjs?v=abc&engine=2026.9.3'), /source or package version token/u);
  assert.throws(() => assertRDKitWorkerVersionToken(`https://example.invalid/rdkit-descriptors-worker-handler.mjs?v=${sourceCommit}&engine=2026.9.4`), /source or package version token/u);
  assert.match(source, /filename !== WASM_MEMBER/u);
  assert.equal(/https?:\/\/(?!github\.com\/rdkit\/rdkit-js)/u.test(source), false);
  assert.deepEqual(validateRDKitDescriptorInput(input).atomCount, 5);
});
