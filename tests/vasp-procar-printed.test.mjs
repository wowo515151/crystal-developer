import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import test from 'node:test';
import { inspectVaspProcarPrinted, pinVaspProcarSelection } from '../packages/data/src/vasp-procar-printed.mjs';
import { dispatchVaspProcarAgent, inspectVaspProcar } from '../packages/sdk/src/vasp-procar-printed.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = text => new TextEncoder().encode(text);
const binding = () => ({
  phaseId: 'phase:diamond-si', taskId: 'task:si-procar-example', sourceRunId: 'run:001',
  inputSHA256: '1'.repeat(64), structureSHA256: '2'.repeat(64),
  cellRows: [[0, 2.715, 2.715], [2.715, 0, 2.715], [2.715, 2.715, 0]], cellUnit: 'angstrom',
  siteOrder: [
    { ionIndex: 1, siteId: 'Si-A', element: 'Si', fractional: [0, 0, 0], occupancy: 1 },
    { ionIndex: 2, siteId: 'Si-B', element: 'Si', fractional: [0.25, 0.25, 0.25], occupancy: 1 }
  ],
  method: { name: 'VASP', version: '6.4.3', parametersSHA256: '3'.repeat(64) },
  spinConvention: 'collinear', energyUnit: 'eV', energyZero: 'caller-declared Fermi reference'
});

function band(energy, ion1 = '0.100 0.200 0.000 0.301', ion2 = '0.100 0.200 0.000 0.300', total = '0.200 0.400 0.000 0.601') {
  return `band     1 # energy  ${energy} # occ.  1.00000000\nion      s      p      d      tot\n   1     ${ion1}\n   2     ${ion2}\ntot     ${total}`;
}

function procar({ secondEnergy = '-0.09900000', component2 = true, rowOverride = null } = {}) {
  const point = (index, energy) => `k-point ${index} : 0.50000000 0.00000000 0.00000000 weight = 0.50000000\n${rowOverride ?? band(energy)}`;
  const one = `spin component 1\n${point(1, '-0.10000000')}\n${point(2, secondEnergy)}`;
  const two = component2 ? `\nspin component 2\n${point(1, '-0.09000000')}\n${point(2, '-0.08000000')}` : '';
  return `PROCAR lm decomposed\n# of k-points: 2         # of bands: 1         # of ions: 2\n\n${one}${two}\n`;
}

function selector(overrides = {}) {
  return { spinComponent: 2, kOccurrenceIndex: 1, bandNumber: 1, ionIndex: 2, channel: 'p', ...overrides };
}

async function pinned(text = procar(), bind = binding(), select = selector()) {
  const source = bytes(text);
  const receipt = await pinVaspProcarSelection(source, bind, select);
  return { source, bind, receipt };
}

test('exact bytes, ordered metadata, repeated k occurrence and selected raw aggregate channel stay bound', async () => {
  const { source, bind, receipt } = await pinned();
  const result = await inspectVaspProcarPrinted(source, bind, receipt);
  assert.equal(result.schema, 'vasp-procar-printed-review@1');
  assert.equal(result.sourceSHA256, hash(source));
  assert.equal(result.sourceBytes, source.byteLength);
  assert.equal(result.binding.phaseId, 'phase:diamond-si');
  assert.equal(result.binding.siteOrder[1].siteId, 'Si-B');
  assert.deepEqual(result.coverage, { kOccurrences: 2, bandsPerOccurrence: 1, ionsPerBand: 2,
    spinComponents: [1, 2], spinKSequenceStatus: 'coordinates-and-weights-match-across-components',
    tableStatus: 'all advertised rows and component totals parsed' });
  assert.equal(result.state.spinComponent, 2);
  assert.equal(result.state.kOccurrenceIndex, 1);
  assert.equal(result.state.printedKPointIndex, 2);
  assert.equal(result.state.energyEV, -0.08);
  assert.equal(result.state.ionIndex, 2);
  assert.equal(result.state.siteId, 'Si-B');
  assert.equal(result.state.channel, 'p');
  assert.equal(result.state.rawPrintedValue, 0.2);
  assert.equal(result.state.channelScope, 'aggregate-angular-shell-channel');
  assert.equal(result.sourceVerified, false);
  assert.equal(result.rightsVerified, false);
  assert.equal(result.admission, 'none');
  assert.ok(Object.isFrozen(result.binding.siteOrder[1].fractional));
  assert.throws(() => { result.binding.siteOrder[1].siteId = 'forged'; }, TypeError);
  const changedLineEndings = await pinned(procar().replaceAll('\n', '\r\n'));
  assert.notEqual(changedLineEndings.receipt.sourceSHA256, receipt.sourceSHA256);
});

test('m-resolved channel and printed ion total are explicit and never synthesized', async () => {
  const resolvedBand = `band 1 # energy -1.25 # occ. 1.0\nion s py pz px dxy dyz dz2 dxz x2-y2 tot\n` +
    `1 0.100 0.000 0.100 0.000 0.000 0.000 0.000 0.000 0.000 0.200\n` +
    `2 0.100 0.000 0.000 0.000 0.000 0.000 0.000 0.000 0.000 0.100\n` +
    `tot 0.200 0.000 0.100 0.000 0.000 0.000 0.000 0.000 0.000 0.300`;
  const template = `# of k-points: 1 # of bands: 1 # of ions: 2\nspin component 1\nk-point 1 : 0 0 0 weight = 1\n${resolvedBand}\n`;
  const source = bytes(template), bind = { ...binding(), spinConvention: 'nonmagnetic' };
  const result = await inspectVaspProcarPrinted(source, bind,
    await pinVaspProcarSelection(source, bind, selector({ spinComponent: 1, kOccurrenceIndex: 0, channel: 'pz' })));
  assert.equal(result.state.rawPrintedValue, 0);
  assert.equal(result.state.channelScope, 'individual-real-harmonic-channel');
  assert.match(result.state.totalVsM, /one raw printed column/);
  const total = await inspectVaspProcarPrinted(source, bind,
    await pinVaspProcarSelection(source, bind, selector({ spinComponent: 1, kOccurrenceIndex: 0, channel: 'tot' })));
  assert.equal(total.state.rawPrintedValue, 0.1);
  assert.equal(total.state.channelScope, 'ion-total-across-printed-channels');
});

test('printed rounding tolerance accepts plausible rounded totals and rejects malformed totals', async () => {
  const accepted = await pinned(procar({ rowOverride: band('-0.1', '0.100 0.200 0.000 0.301', '0.100 0.200 0.000 0.300', '0.200 0.400 0.000 0.601') }));
  assert.equal((await inspectVaspProcarPrinted(accepted.source, accepted.bind, accepted.receipt)).state.rawPrintedValue, 0.2);
  const rejected = await pinned(procar({ rowOverride: band('-0.1', '0.100 0.200 0.000 0.306', '0.100 0.200 0.000 0.300', '0.200 0.400 0.000 0.606') }));
  await assert.rejects(inspectVaspProcarPrinted(rejected.source, rejected.bind, rejected.receipt), error => error.code === 'MALFORMED_TOTAL');
});

test('missing or extra records and inconsistent axis counts are withheld', async () => {
  const sourceText = procar();
  const cases = [
    sourceText.replace('   2     0.100 0.200 0.000 0.300\n', ''),
    sourceText.replace('tot     0.200 0.400 0.000 0.601', '3 0.000 0.000 0.000 0.000\ntot     0.200 0.400 0.000 0.601'),
    sourceText.replace('band     1 # energy  -0.10000000 # occ.  1.00000000', 'band     2 # energy  -0.10000000 # occ.  1.00000000'),
    sourceText.replace('# of bands: 1', '# of bands: 2'),
    sourceText.replace('spin component 2', 'spin component 3')
  ];
  for (const malformed of cases) {
    const item = await pinned(malformed);
    await assert.rejects(inspectVaspProcarPrinted(item.source, item.bind, item.receipt));
  }
});

test('channel headers must stay ordered and in the recognized aggregate or complete component vocabulary', async () => {
  const swapped = await pinned(procar().replace('ion      s      p      d      tot', 'ion      p      s      d      tot'));
  await assert.rejects(inspectVaspProcarPrinted(swapped.source, swapped.bind, swapped.receipt), error => error.code === 'AMBIGUOUS_CHANNELS');
  for (const heading of ['ion s spin d tot', 'ion s p py pz px d tot', 'ion s py pz d tot']) {
    const malformed = await pinned(procar().replace('ion      s      p      d      tot', heading));
    await assert.rejects(inspectVaspProcarPrinted(malformed.source, malformed.bind, malformed.receipt), error =>
      ['UNSUPPORTED_CHANNELS', 'AMBIGUOUS_CHANNELS'].includes(error.code));
  }
});

test('spinor tables, unsupported spin layouts, wrong site order and method/task substitutions fail', async () => {
  const spinor = await pinned(procar().replace('spin component 1', 'spin component 1\nmagnetization'));
  await assert.rejects(inspectVaspProcarPrinted(spinor.source, spinor.bind, spinor.receipt), error => error.code === 'UNSUPPORTED_SPINOR');
  const nonmagnetic = { ...binding(), spinConvention: 'nonmagnetic' };
  const collinearBytes = bytes(procar());
  const wrongSpin = await pinVaspProcarSelection(collinearBytes, nonmagnetic, selector({ spinComponent: 1 }));
  await assert.rejects(inspectVaspProcarPrinted(collinearBytes, nonmagnetic, wrongSpin));
  const reorderedSpinText = procar().replace('spin component 2\nk-point 1 : 0.50000000 0.00000000 0.00000000 weight = 0.50000000',
    'spin component 2\nk-point 1 : 0.25000000 0.00000000 0.00000000 weight = 0.50000000');
  const reorderedSpin = await pinned(reorderedSpinText);
  await assert.rejects(inspectVaspProcarPrinted(reorderedSpin.source, reorderedSpin.bind, reorderedSpin.receipt),
    error => error.code === 'SPIN_K_SEQUENCE_MISMATCH');
  const original = await pinned();
  const reordered = { ...original.bind, siteOrder: original.bind.siteOrder.slice().reverse().map((site, index) => ({ ...site, ionIndex: index + 1 })) };
  await assert.rejects(inspectVaspProcarPrinted(original.source, reordered, original.receipt), error => error.code === 'STALE_SELECTION');
  const changedMethod = { ...original.bind, method: { ...original.bind.method, parametersSHA256: '4'.repeat(64) } };
  await assert.rejects(inspectVaspProcarPrinted(original.source, changedMethod, original.receipt), error => error.code === 'STALE_SELECTION');
});

test('SDK snapshots mutable binding and repeated-k selector before asynchronous digest and freezes returned lineage', async () => {
  const sourceBytes = bytes(procar()), bind = binding(), selection = await pinVaspProcarSelection(sourceBytes, bind, selector());
  const mutableSelection = { ...selection };
  const pending = inspectVaspProcar({ sourceBytes, binding: bind, selection: mutableSelection });
  mutableSelection.kOccurrenceIndex = 0;
  bind.siteOrder[1].siteId = 'mutated-after-call';
  bind.phaseId = 'phase:mutated-after-call';
  bind.method.parametersSHA256 = '4'.repeat(64);
  bind.cellRows[0][1] = 99;
  const result = await pending;
  assert.equal(result.state.kOccurrenceIndex, 1);
  assert.equal(result.binding.phaseId, 'phase:diamond-si');
  assert.equal(result.state.siteId, 'Si-B');
  assert.equal(result.binding.method.parametersSHA256, '3'.repeat(64));
  assert.equal(result.binding.cellRows[0][1], 2.715);
  assert.ok(Object.isFrozen(result.state.kRaw));
});

test('serialized agent preserves exact file bytes and has native parity for pin and inspect', async () => {
  const source = bytes(procar()), bind = binding(), select = selector();
  const sourceBase64 = Buffer.from(source).toString('base64');
  const envelope = operation => JSON.stringify({ protocolVersion: 1, requestId: `procar-${operation}`,
    method: 'catalogue.vasp-procar-printed', arguments: [{ operation, sourceBase64, binding: bind, selection: select }] });
  const pinnedResponse = JSON.parse(await dispatchVaspProcarAgent(envelope('pin')));
  assert.equal(pinnedResponse.ok, true);
  assert.equal(pinnedResponse.value.selection.sourceSHA256, hash(source));
  const inspectEnvelope = JSON.stringify({ protocolVersion: 1, requestId: 'procar-inspect', method: 'catalogue.vasp-procar-printed',
    arguments: [{ operation: 'inspect', sourceBase64, binding: bind, selection: pinnedResponse.value.selection }] });
  const agent = JSON.parse(await dispatchVaspProcarAgent(inspectEnvelope));
  const native = await inspectVaspProcar({ sourceBytes: source, binding: bind, selection: pinnedResponse.value.selection });
  assert.deepEqual(agent.value, JSON.parse(JSON.stringify(native)));
  assert.equal(agent.ok, true);
});

test('headless CLI pins and reopens a raw local file stream without changing its bytes', () => {
  const source = bytes(procar()), bind = binding(), select = selector();
  const directory = mkdtempSync(join(tmpdir(), 'vasp-procar-ingress-'));
  const selectorPath = join(directory, 'selector.json'), receiptPath = join(directory, 'receipt.json');
  const cliPath = fileURLToPath(new URL('../apps/headless/commands/vasp-procar.mjs', import.meta.url));
  try {
    writeFileSync(selectorPath, JSON.stringify({ binding: bind, selection: select }), { flag: 'wx' });
    const pinnedText = execFileSync(process.execPath, [cliPath, 'pin', selectorPath], { input: source, encoding: 'utf8', timeout: 10000 });
    writeFileSync(receiptPath, pinnedText, { flag: 'wx' });
    const inspectedText = execFileSync(process.execPath, [cliPath, 'inspect', receiptPath], { input: source, encoding: 'utf8', timeout: 10000 });
    const inspected = JSON.parse(inspectedText);
    assert.equal(inspected.sourceSHA256, hash(source));
    assert.equal(inspected.state.kOccurrenceIndex, 1);
    assert.equal(inspected.state.siteId, 'Si-B');
  } finally {
    for (const path of [selectorPath, receiptPath]) {
      try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    rmdirSync(directory);
  }
});

test('headless CLI withholds an otherwise valid pin receipt that cannot be reopened under its receipt cap', async () => {
  const siteOrder = Array.from({ length: 512 }, (_, index) => ({ ionIndex: index + 1,
    siteId: `site:${String(index).padStart(3, '0')}${'x'.repeat(index === 511 ? 131 : 151)}`, element: 'Si', fractional: [index / 512, 0.1234, 0.25], occupancy: 1 }));
  const bind = { ...binding(), phaseId: 'phase:x', taskId: 'task:inert', sourceRunId: 'run:inert', energyZero: 'declared', siteOrder };
  const select = { spinComponent: 1, kOccurrenceIndex: 0, bandNumber: 1, ionIndex: 1, channel: 's' };
  const selectorText = JSON.stringify({ binding: bind, selection: select });
  assert.equal(Buffer.byteLength(selectorText), 131071);
  const standaloneSelection = await pinVaspProcarSelection(bytes('bounded receipt fixture'), bind, select);
  assert.ok(Buffer.byteLength(JSON.stringify({ schema: 'vasp-procar-selection@1', binding: bind, selection: standaloneSelection })) + 1 > 131072);
  const sourceText = `PROCAR lm decomposed\n# of k-points: 1 # of bands: 1 # of ions: 512\nk-point 1 : 0.50000000 0.00000000 0.00000000 weight = 1.00000000\n` +
    `band 1 # energy -0.50000000 # occ. 1.00000000\nion s p d tot\n` +
    siteOrder.map(site => `${site.ionIndex} 0.001 0.000 0.000 0.001`).join('\n') + '\ntot 0.512 0.000 0.000 0.512\n';
  const directory = mkdtempSync(join(tmpdir(), 'vasp-procar-large-receipt-'));
  const selectorPath = join(directory, 'selector.json');
  const cliPath = fileURLToPath(new URL('../apps/headless/commands/vasp-procar.mjs', import.meta.url));
  try {
    writeFileSync(selectorPath, selectorText, { flag: 'wx' });
    const result = spawnSync(process.execPath, [cliPath, 'pin', selectorPath], { input: sourceText, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /VASP_PROCAR_INSPECTION_WITHHELD RESOURCE_LIMIT/);
    assert.equal(result.stdout, '');
  } finally {
    try { unlinkSync(selectorPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    rmdirSync(directory);
  }
});
