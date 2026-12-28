import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { mountVaspProcarIngress } from '../apps/web/owned-workbench/vasp-procar-ingress-view.mjs';
import { inspectVaspProcar, pinVaspProcarInput } from '../packages/sdk/src/vasp-procar-printed.mjs';

class ElementStub {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; Object.defineProperty(this.children, 'at', { value: undefined }); this.listeners = new Map(); this.attributes = {}; this.textContent = ''; this.hidden = false; this.disabled = false; this._value = ''; this.files = []; }
  get value() { return this._value; }
  set value(value) { this._value = value; if (value === '') this.files = []; }
  setAttribute(key, value) { this.attributes[key] = value; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  removeEventListener(type, callback) { if (this.listeners.get(type) === callback) this.listeners.delete(type); }
  fire(type) { return this.listeners.get(type)?.({ type, target: this }); }
}

const textOf = node => (node?.textContent || '') + (node?.children || []).map(textOf).join(' ');
const buffer = text => new TextEncoder().encode(text).buffer;
function file(text) { const source = buffer(text); return { size: source.byteLength, async arrayBuffer() { return source.slice(0); } }; }
function reportValue() {
  return {
    schema: 'vasp-procar-printed-review@1', sourceSHA256: 'a'.repeat(64), bindingSHA256: 'b'.repeat(64), selectionSHA256: 'f'.repeat(64),
    binding: { phaseId: 'phase:caller-bound-si', taskId: 'task:one', sourceRunId: 'run:one', inputSHA256: 'c'.repeat(64),
      structureSHA256: 'd'.repeat(64), method: { name: 'VASP', version: '6.4.3', parametersSHA256: 'e'.repeat(64) },
      siteOrder: [{ ionIndex: 1, siteId: 'Si-A', element: 'Si', fractional: [0, 0, 0], occupancy: 1 }],
      cellUnit: 'angstrom', cellRows: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], energyUnit: 'eV', energyZero: 'caller supplied' },
    metadataBinding: 'caller-supplied, not independently verified', sourceVerified: false, rightsVerified: false,
    scientificValidation: 'not-performed', admission: 'none',
    state: { spinConvention: 'nonmagnetic', spinComponent: 1, kOccurrenceIndex: 2, printedKPointIndex: 3,
      kRaw: [0.5, 0.25, 0], kPointWeight: 0.125, bandNumber: 6, energyEV: -3.5, energyToken: '-3.500',
      occupation: 2, occupationToken: '2.000', ionIndex: 1, siteId: 'Si-A', element: 'Si',
      siteFractional: [0, 0, 0], siteOccupancy: 1, channel: 'p', rawPrintedValue: 0.468,
      rawPrintedToken: '0.468', channelScope: 'aggregate-angular-shell-channel',
      totalVsM: 'Aggregate p channel, not m-resolved.', spinorInterpretation: 'not-supported' }
  };
}

function fixture(inspect, pin) {
  const controls = Object.fromEntries(['source', 'receipt', 'binding', 'spin', 'occurrence', 'band', 'ion', 'channel', 'pin', 'receipt-text', 'reopen', 'clear', 'status', 'report'].map(name => [name, new ElementStub(name)]));
  const root = { querySelector(selector) { const match = /data-procar="([^"]+)"/.exec(selector); return match ? controls[match[1]] : null; } };
  const documentObject = { createElement: tag => new ElementStub(tag), createTextNode: text => ({ textContent: text, children: [] }) };
  const view = mountVaspProcarIngress(root, { inspect, pin, documentObject });
  return { controls, view };
}

test('file intake reopens pinned local bytes and renders caller phase, raw selection and explicit vetoes', async () => {
  let requestSeen;
  const ui = fixture(async request => { requestSeen = request; return reportValue(); });
  const { source, receipt, reopen, status, report } = ui.controls;
  source.files = [file('PROCAR exact bytes')]; receipt.files = [file(JSON.stringify({ schema: 'vasp-procar-selection@1', binding: {}, selection: {} }))];
  await source.fire('change'); await receipt.fire('change');
  assert.equal(reopen.disabled, false);
  await reopen.fire('click');
  assert.ok(requestSeen.sourceBytes instanceof Uint8Array);
  assert.equal(new TextDecoder().decode(requestSeen.sourceBytes), 'PROCAR exact bytes');
  const rendered = textOf(report);
  assert.equal(report.hidden, false);
  assert.match(rendered, /phase:caller-bound-si/);
  assert.match(rendered, /task:one; source run: run:one/);
  assert.ok(rendered.includes('k-point occurrence / printed index 2 / 3'));
  assert.ok(rendered.includes('Ion / site / element 1 / Si-A / Si'));
  assert.ok(rendered.includes('p / aggregate-angular-shell-channel'));
  assert.ok(rendered.includes('Raw value / printed token 0.468 / 0.468'));
  assert.match(rendered, /Veto and evidence limits/);
  assert.match(rendered, /Source verified: false/);
  assert.match(rendered, /Rights verified: false/);
  assert.match(rendered, /Scientific validation: not-performed/);
  assert.match(rendered, /Admission: none/);
  assert.match(status.textContent, /not independently verified/);
  ui.view.dispose();
});

test('vetoed reopen and changed files clear prior readout; clear removes both file selections', async () => {
  const ui = fixture(async () => { throw Object.assign(Error(), { code: 'STALE_SELECTION' }); });
  const { source, receipt, reopen, clear, status, report } = ui.controls;
  const receiptInput = JSON.stringify({ schema: 'vasp-procar-selection@1', binding: {}, selection: {} });
  source.files = [file('bytes')]; receipt.files = [file(receiptInput)];
  await source.fire('change'); await receipt.fire('change'); await reopen.fire('click');
  assert.equal(report.hidden, true);
  assert.match(status.textContent, /Veto: PROCAR reopen withheld · STALE_SELECTION/);
  const fresh = fixture(async () => reportValue());
  fresh.controls.source.files = [file('bytes')]; fresh.controls.receipt.files = [file(receiptInput)];
  await fresh.controls.source.fire('change'); await fresh.controls.receipt.fire('change'); await fresh.controls.reopen.fire('click');
  assert.equal(fresh.controls.report.hidden, false);
  await fresh.controls.source.fire('change');
  assert.equal(fresh.controls.report.hidden, true);
  assert.equal(fresh.controls.report.children.length, 0);
  assert.match(fresh.controls.status.textContent, /prior selection and readout cleared/);
  await fresh.controls.clear.fire('click');
  assert.equal(fresh.controls.source.value, '');
  assert.equal(fresh.controls.receipt.value, '');
  assert.equal(fresh.controls.reopen.disabled, true);
  ui.view.dispose(); fresh.view.dispose();
});

test('workbench mounts the panel inside retained periodic workflow with accessible local-file controls', async () => {
  const [html, entry, view] = await Promise.all([
    readFile(new URL('../apps/web/owned-workbench/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../apps/web/owned-workbench/entry.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../apps/web/owned-workbench/vasp-procar-ingress-view.mjs', import.meta.url), 'utf8')
  ]);
  const reference = html.indexOf('data-part="published-reference-inspector"'), panel = html.indexOf('id="vasp-procar-ingress"'), retainedLoad = html.indexOf('data-part="load"');
  assert.ok(reference >= 0 && reference < panel && panel < retainedLoad);
  assert.match(html, /type="file" data-procar="source"/);
  assert.match(html, /accept="\.json,application\/json" data-procar="receipt"/);
  assert.match(html, /data-procar="pin" disabled/);
  assert.match(html, /data-procar="occurrence"/);
  assert.match(html, /data-procar="channel"/);
  assert.match(html, /data-procar="receipt-text" rows="8" readonly/);
  assert.match(html, /data-procar="status" role="status" aria-live="polite"/);
  assert.match(entry, /mountVaspProcarIngress\(byId\('vasp-procar-ingress'\)\)/);
  assert.match(entry, /vaspProcarIngress\.dispose\(\)/);
  assert.match(view, /new Uint8Array\(sourceBuffer\)/);
  assert.match(view, /Veto and evidence limits/);
});

test('mounted workbench pins and reopens with SDK services, rejects changed axis, and clears stale reports', async () => {
  const ui = fixture(inspectVaspProcar, pinVaspProcarInput);
  const { source, receipt, binding, spin, occurrence, band, ion, channel, pin, 'receipt-text': receiptText, reopen, status, report } = ui.controls;
  const sourceText = `PROCAR lm decomposed\n# of k-points: 1 # of bands: 1 # of ions: 1\nk-point 1 : 0.50000000 0.00000000 0.00000000 weight = 1.00000000\n` +
    `band 1 # energy -0.50000000 # occ. 1.00000000\nion s p d tot\n1 0.100 0.200 0.000 0.300\ntot 0.100 0.200 0.000 0.300\n`;
  const callerBinding = { phaseId: 'phase:synthetic-ui', taskId: 'task:synthetic-ui', sourceRunId: 'run:synthetic-ui',
    inputSHA256: '1'.repeat(64), structureSHA256: '2'.repeat(64), cellRows: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], cellUnit: 'angstrom',
    siteOrder: [{ ionIndex: 1, siteId: 'site:Si1', element: 'Si', fractional: [0, 0, 0], occupancy: 1 }],
    method: { name: 'VASP', version: '6.4.3', parametersSHA256: '3'.repeat(64) },
    spinConvention: 'nonmagnetic', energyUnit: 'eV', energyZero: 'caller-supplied Fermi energy' };
  source.files = [file(sourceText)]; await source.fire('change');
  binding.value = JSON.stringify(callerBinding); await binding.fire('input');
  for (const [field, value] of [[spin, '1'], [occurrence, '0'], [band, '1'], [ion, '1'], [channel, 'p']]) {
    field.value = value; await field.fire('input');
  }
  assert.equal(pin.disabled, false);
  await pin.fire('click');
  assert.equal(report.hidden, false);
  channel.value = ''; await channel.fire('input');
  await pin.fire('click');
  assert.match(status.textContent, /Veto: choose the original PROCAR/);
  assert.equal(report.hidden, true);
  channel.value = 'p'; await channel.fire('input');
  await pin.fire('click');
  const repinnedOriginal = JSON.parse(receiptText.value);
  assert.equal(repinnedOriginal.selection.channel, 'p');
  assert.equal(report.hidden, false);
  const receiptValue = repinnedOriginal;
  assert.equal(receiptValue.schema, 'vasp-procar-selection@1');
  assert.match(receiptValue.selection.selectionSHA256, /^[a-f0-9]{64}$/);
  assert.match(textOf(report), /aggregate-angular-shell-channel/);
  assert.match(textOf(report), new RegExp(receiptValue.selection.selectionSHA256));
  assert.match(textOf(report), /Admission: none/);

  receipt.files = [file(receiptText.value)]; await receipt.fire('change'); await reopen.fire('click');
  assert.equal(report.hidden, false);
  assert.match(status.textContent, /not independently verified/);
  const altered = { ...receiptValue, selection: { ...receiptValue.selection, channel: 'd' } };
  receipt.files = [file(JSON.stringify(altered))]; await receipt.fire('change'); await reopen.fire('click');
  assert.equal(report.hidden, true);
  assert.match(status.textContent, /Veto: PROCAR reopen withheld · STALE_SELECTION/);
  channel.value = 'd'; await channel.fire('input'); await pin.fire('click');
  const repinned = JSON.parse(receiptText.value);
  assert.equal(repinned.selection.channel, 'd');
  assert.notEqual(repinned.selection.selectionSHA256, receiptValue.selection.selectionSHA256);
  assert.equal(report.hidden, false);

  occurrence.value = ''; await occurrence.fire('input'); await pin.fire('click');
  assert.match(status.textContent, /Veto: choose the original PROCAR/);
  assert.equal(receiptText.value, '');
  ui.view.dispose();
});

test('compact multibyte-safe receipt stays within the exact CLI reopen byte limit for a large valid binding', async () => {
  const ui = fixture(inspectVaspProcar, pinVaspProcarInput);
  const { source, binding, spin, occurrence, band, ion, channel, pin, 'receipt-text': receiptText, status, report } = ui.controls;
  const siteOrder = Array.from({ length: 512 }, (_, index) => ({ ionIndex: index + 1,
    siteId: `site:${String(index).padStart(3, '0')}${'x'.repeat(101)}`, element: 'Si', fractional: [index / 512, 0, 0], occupancy: 1 }));
  const largeBinding = { phaseId: 'phase:large', taskId: 'task:large', sourceRunId: 'run:large', inputSHA256: '1'.repeat(64),
    structureSHA256: '2'.repeat(64), cellRows: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], cellUnit: 'angstrom', siteOrder,
    method: { name: 'VASP', version: '6.4.3', parametersSHA256: '3'.repeat(64) }, spinConvention: 'nonmagnetic',
    energyUnit: 'eV', energyZero: 'caller supplied' };
  const sourceText = `PROCAR lm decomposed\n# of k-points: 1 # of bands: 1 # of ions: 512\nk-point 1 : 0.50000000 0.00000000 0.00000000 weight = 1.00000000\n` +
    `band 1 # energy -0.50000000 # occ. 1.00000000\nion s p d tot\n` +
    siteOrder.map(site => `${site.ionIndex} 0.001 0.000 0.000 0.001`).join('\n') + '\ntot 0.512 0.000 0.000 0.512\n';
  source.files = [file(sourceText)]; await source.fire('change');
  binding.value = JSON.stringify(largeBinding); await binding.fire('input');
  const bindingBytes = new TextEncoder().encode(binding.value).byteLength;
  assert.ok(bindingBytes > 100000 && bindingBytes < 131072);
  for (const [field, value] of [[spin, '1'], [occurrence, '0'], [band, '1'], [ion, '1'], [channel, 's']]) {
    field.value = value; await field.fire('input');
  }
  await pin.fire('click');
  assert.equal(report.hidden, false);
  const receiptBytes = new TextEncoder().encode(receiptText.value).byteLength;
  assert.ok(receiptBytes > 100000 && receiptBytes + 1 <= 131072);
  assert.match(status.textContent, /Pinned and reopened/);
  ui.view.dispose();
});
