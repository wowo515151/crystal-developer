import { inspectVaspProcar, pinVaspProcarInput } from '../../../packages/sdk/src/vasp-procar-printed.mjs';
import { parseJSON } from '../../../packages/imports/src/json.ts';

const sourceLimit = 8 * 1024 * 1024, receiptLimit = 128 * 1024;
const receiptSchema = 'vasp-procar-selection@1';

function appendText(documentObject, parent, tag, value) {
  const node = documentObject.createElement(tag);
  node.textContent = String(value ?? 'unknown');
  parent.append(node);
  return node;
}

function renderResult(documentObject, root, value) {
  root.replaceChildren();
  appendText(documentObject, root, 'h3', 'Reopened printed PROCAR selection');
  appendText(documentObject, root, 'p', `Caller-bound phase: ${value.binding.phaseId}`);
  appendText(documentObject, root, 'p', `Caller-bound task: ${value.binding.taskId}; source run: ${value.binding.sourceRunId}`);
  appendText(documentObject, root, 'p', `Method: ${value.binding.method.name} ${value.binding.method.version}; parameter digest ${value.binding.method.parametersSHA256}`);
  appendText(documentObject, root, 'p', `Structure digest: ${value.binding.structureSHA256}; ordered sites in supplied binding: ${value.binding.siteOrder.length}; cell unit: ${value.binding.cellUnit}.`);
  appendText(documentObject, root, 'p', `Input digest: ${value.binding.inputSHA256}; energy unit/zero: ${value.binding.energyUnit} / ${value.binding.energyZero}.`);
  appendText(documentObject, root, 'p', `Cell rows: ${value.binding.cellRows.map(row => `[${row.join(', ')}]`).join(' ')}`);
  const state = value.state;
  const table = documentObject.createElement('table');
  const caption = documentObject.createElement('caption'); caption.textContent = 'Raw selected state'; table.append(caption);
  const body = documentObject.createElement('tbody');
  for (const [label, text] of [
    ['Source SHA-256', value.sourceSHA256], ['Binding SHA-256', value.bindingSHA256], ['Selection axis SHA-256', value.selectionSHA256],
    ['Spin layout / component', `${state.spinConvention} / ${state.spinComponent}`],
    ['k-point occurrence / printed index', `${state.kOccurrenceIndex} / ${state.printedKPointIndex}`],
    ['Printed reciprocal coordinates / weight', `${state.kRaw.join(', ')} / ${state.kPointWeight}`],
    ['Band / energy / occupation', `${state.bandNumber} / ${state.energyToken} eV / ${state.occupationToken}`],
    ['Ion / site / element', `${state.ionIndex} / ${state.siteId} / ${state.element}`],
    ['Site fractional position / occupancy', `${state.siteFractional.join(', ')} / ${state.siteOccupancy}`],
    ['Printed channel / scope', `${state.channel} / ${state.channelScope}`],
    ['Raw value / printed token', `${state.rawPrintedValue} / ${state.rawPrintedToken}`]
  ]) {
    const row = documentObject.createElement('tr');
    appendText(documentObject, row, 'th', label).setAttribute('scope', 'row');
    appendText(documentObject, row, 'td', text);
    body.append(row);
  }
  table.append(body); root.append(table);
  appendText(documentObject, root, 'p', state.totalVsM);
  appendText(documentObject, root, 'h4', 'Veto and evidence limits');
  const limits = appendText(documentObject, root, 'ul', '');
  for (const text of [
    value.metadataBinding,
    `Source verified: ${value.sourceVerified}.`,
    `Rights verified: ${value.rightsVerified}.`,
    `Scientific validation: ${value.scientificValidation}.`,
    `Admission: ${value.admission}.`
  ]) appendText(documentObject, limits, 'li', text);
}

export function mountVaspProcarIngress(root, { inspect = inspectVaspProcar, pin = pinVaspProcarInput, documentObject = globalThis.document } = {}) {
  if (!root || !documentObject) throw new TypeError('PROCAR ingress root and document are required.');
  const el = name => root.querySelector(`[data-procar="${name}"]`);
  const source = el('source'), receipt = el('receipt'), binding = el('binding'), spin = el('spin'), occurrence = el('occurrence'),
    band = el('band'), ion = el('ion'), channel = el('channel'), pinButton = el('pin'), receiptText = el('receipt-text'),
    reopen = el('reopen'), clearButton = el('clear'), status = el('status'), report = el('report');
  if (![source, receipt, binding, spin, occurrence, band, ion, channel, pinButton, receiptText, reopen, clearButton, status, report].every(Boolean))
    throw new TypeError('PROCAR ingress controls are incomplete.');
  let generation = 0, active = null, disposed = false;

  function clearResult(message, clearInputs = false) {
    generation++; active?.abort(); active = null;
    report.replaceChildren(); report.hidden = true;
    receiptText.value = '';
    if (clearInputs) { source.value = ''; receipt.value = ''; binding.value = ''; spin.value = ''; occurrence.value = ''; band.value = ''; ion.value = ''; channel.value = ''; }
    status.textContent = message;
    reopen.disabled = !(source.files?.[0] && receipt.files?.[0]);
    pinButton.disabled = !(source.files?.[0] && binding.value.trim());
  }

  function readSelector() {
    const integer = (field, min) => { if (typeof field.value !== 'string' || !field.value.trim()) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' }); const value = Number(field.value); if (!Number.isSafeInteger(value) || value < min) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' }); return value; };
    const rawChannel = channel.value.trim();
    if (!rawChannel) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    return { spinComponent: integer(spin, 1), kOccurrenceIndex: integer(occurrence, 0),
      bandNumber: integer(band, 1), ionIndex: integer(ion, 1), channel: rawChannel };
  }

  async function pinSelection() {
    const sourceFile = source.files?.[0], bindingText = binding.value, axis = (() => { try { return readSelector(); } catch { return null; } })();
    const token = ++generation;
    active?.abort(); active = new AbortController(); const controller = active;
    report.replaceChildren(); report.hidden = true; receiptText.value = '';
    if (!sourceFile || !bindingText.trim() || !axis || sourceFile.size > sourceLimit) {
      status.textContent = 'Veto: choose the original PROCAR, caller metadata JSON, and all raw selection axes.';
      pinButton.disabled = true; return;
    }
    pinButton.disabled = true;
    status.textContent = 'Pinning the caller metadata and raw selection to these exact local bytes…';
    try {
      const bindingValue = parseJSON(bindingText);
      const sourceBuffer = await sourceFile.arrayBuffer();
      if (token !== generation || disposed) return;
      if (sourceBuffer.byteLength > sourceLimit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
      const sourceBytes = new Uint8Array(sourceBuffer);
      const selection = await pin(sourceBytes, bindingValue, axis);
      if (token !== generation || disposed) return;
      const receiptValue = { schema: receiptSchema, binding: bindingValue, selection };
      const serializedReceipt = JSON.stringify(receiptValue);
      if (new TextEncoder().encode(serializedReceipt).byteLength + 1 > receiptLimit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
      const value = await inspect({ sourceBytes, binding: bindingValue, selection }, controller.signal);
      if (token !== generation || disposed || source.files?.[0] !== sourceFile || binding.value !== bindingText ||
          JSON.stringify(readSelector()) !== JSON.stringify(axis)) return;
      receiptText.value = serializedReceipt;
      renderResult(documentObject, report, value);
      report.hidden = false;
      status.textContent = 'Pinned and reopened this exact raw state. Copy the receipt text for later offline reopen; caller metadata and rights remain unverified.';
    } catch (error) {
      if (token !== generation || disposed) return;
      receiptText.value = ''; report.replaceChildren(); report.hidden = true;
      status.textContent = `Veto: pin/reopen withheld · ${error?.code || 'VALIDATION_FAILED'}. Check supplied binding, exact axes, and complete printed tables.`;
    } finally {
      if (!disposed && token === generation) pinButton.disabled = !(source.files?.[0] && binding.value.trim());
    }
  }

  async function reopenSelection() {
    const sourceFile = source.files?.[0], receiptFile = receipt.files?.[0];
    const token = ++generation;
    active?.abort(); active = new AbortController();
    const controller = active;
    report.replaceChildren(); report.hidden = true;
    if (!sourceFile || !receiptFile || sourceFile.size > sourceLimit || receiptFile.size > receiptLimit) {
      status.textContent = 'Veto: select one raw PROCAR (up to 8 MiB) and one selection receipt (up to 128 KiB).';
      reopen.disabled = true; return;
    }
    reopen.disabled = true;
    status.textContent = 'Reopening the exact source bytes and pinned selection offline…';
    try {
      const [sourceBuffer, receiptBuffer] = await Promise.all([sourceFile.arrayBuffer(), receiptFile.arrayBuffer()]);
      if (token !== generation || disposed) return;
      if (sourceBuffer.byteLength > sourceLimit || receiptBuffer.byteLength > receiptLimit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
      const receiptText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(receiptBuffer);
      if (new TextEncoder().encode(receiptText).byteLength > receiptLimit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
      const saved = parseJSON(receiptText);
      if (!saved || typeof saved !== 'object' || Array.isArray(saved) || Object.keys(saved).sort().join(',') !== 'binding,schema,selection' || saved.schema !== receiptSchema)
        throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
      const value = await inspect({ sourceBytes: new Uint8Array(sourceBuffer), binding: saved.binding, selection: saved.selection }, controller.signal);
      if (token !== generation || disposed || source.files?.[0] !== sourceFile || receipt.files?.[0] !== receiptFile) return;
      renderResult(documentObject, report, value);
      report.hidden = false;
      status.textContent = 'Complete printed table reopened. Caller phase/task metadata is pinned, not independently verified; the veto panel applies.';
    } catch (error) {
      if (token !== generation || disposed) return;
      report.replaceChildren(); report.hidden = true;
      status.textContent = `Veto: PROCAR reopen withheld · ${error?.code || 'VALIDATION_FAILED'}. Check exact bytes, receipt pins, phase metadata, and complete printed tables.`;
    } finally {
      if (!disposed && token === generation) reopen.disabled = !(source.files?.[0] && receipt.files?.[0]);
    }
  }

  const changed = () => clearResult('Input changed; prior selection and readout cleared.');
  const metadataChanged = () => clearResult('Binding or raw selection edited; prior receipt and readout cleared. Pin the changed selection again.');
  const onClear = () => clearResult('Cleared. Choose the original bytes and a pinned selection receipt to reopen.', true);
  source.addEventListener('change', changed); receipt.addEventListener('change', changed);
  binding.addEventListener('input', metadataChanged);
  for (const field of [spin, occurrence, band, ion, channel]) field.addEventListener('input', metadataChanged);
  pinButton.addEventListener('click', pinSelection);
  reopen.addEventListener('click', reopenSelection);
  clearButton.addEventListener('click', onClear);
  reopen.disabled = true;
  pinButton.disabled = true;
  return Object.freeze({ dispose() {
    disposed = true; generation++; active?.abort();
    source.removeEventListener('change', changed); receipt.removeEventListener('change', changed);
    binding.removeEventListener('input', metadataChanged);
    for (const field of [spin, occurrence, band, ion, channel]) field.removeEventListener('input', metadataChanged);
    pinButton.removeEventListener('click', pinSelection);
    reopen.removeEventListener('click', reopenSelection); clearButton.removeEventListener('click', onClear);
    report.replaceChildren(); report.hidden = true; receiptText.value = '';
  } });
}
