import { planMolecularCompatibility } from '../../../packages/chains/src/molecular-compatibility.mjs';

const failures = Object.freeze({
  SOURCE_RECORD_UNAVAILABLE: 'No matching record exists in the pinned receipt.',
  SOURCE_IDENTITY_UNMATCHED: 'The retained record identity did not match; verify source provenance before any use.',
  SOURCE_RIGHTS_UNASSESSED: 'The receipt has only aggregate rights evidence. Obtain item-specific terms and permission before reuse or execution.',
  SOURCE_DATA_UNAVAILABLE: 'The retained source body is unavailable; no acquisition is attempted here.',
  REQUIRED_DIMENSION_UNAVAILABLE: 'This method requires a 3D source record; obtain an authorized item with that dimension.',
  RETAINED_SDF_BODY_ABSENT: 'The receipt does not retain the SDF body required by this method.',
  RETAINED_ISOMERIC_SMILES_ABSENT: 'The receipt does not retain the isomeric SMILES required by this method.',
  DUPLICATE_REQUEST: 'This selector repeats an earlier ordered request.',
  CANCELLED: 'Inspection was cancelled before this row was checked.',
  NO_COMPATIBLE_RECORD: 'No source record satisfies the method requirements.'
});

const explain = code => failures[code] ?? 'Resolve the listed source or method prerequisite before proceeding.';

/** Local, explicit receipt inspection only; no receipt is embedded or retained by the view. */
export function mountMolecularCompatibility(host) {
  const field = key => host.querySelector('[data-molecular="' + key + '"]');
  let pending = null;

  function clearOutput() {
    field('output').hidden = true;
    field('summary').textContent = '';
    field('limits').textContent = '';
    field('rows').replaceChildren();
  }

  function invalidate(message = 'Inputs changed. Inspect again.') {
    const old = pending;
    pending = null;
    field('cancel').disabled = true;
    clearOutput();
    field('status').textContent = message;
    old?.abort();
  }

  async function receiptText() {
    const pasted = field('receipt-text').value;
    if (pasted.length) {
      if (new TextEncoder().encode(pasted).length > 524288) throw Object.assign(Error(), { code: 'RECEIPT_SIZE' });
      return pasted;
    }
    const file = field('receipt-file').files?.[0];
    if (!file || file.size > 524288) throw Object.assign(Error(), { code: file ? 'RECEIPT_SIZE' : 'RECEIPT_REQUIRED' });
    const text = await file.text();
    if (new TextEncoder().encode(text).length !== file.size || new TextEncoder().encode(text).length > 524288)
      throw Object.assign(Error(), { code: 'RECEIPT_SIZE' });
    return text;
  }

  function render(value) {
    const counts = value.accounting;
    field('summary').textContent = value.direction + ' · ' + counts.requested + ' ordered requests · ' +
      counts.dispositions.duplicate + ' duplicates · ' + counts.retrieved + ' retrieved · ' +
      counts.uniqueSourceRecordCount + ' distinct source records · ' + counts.methodEligible +
      ' eligible · ' + counts.attempted + ' attempted · ' + counts.completed + ' completed.';
    field('limits').textContent = 'Pinned receipt SHA-256 ' + value.evidence.receiptSHA256 + ' · ' +
      value.evidence.providerRecordsReturned + ' retained summary rows · ' + value.evidence.rawSdfBodiesRetained +
      ' SDF bodies retained · ' + value.evidence.itemSpecificRightsPermitted +
      ' rows with item-specific permission · execution not run. Aggregate rights notice does not grant reuse permission.';

    const body = field('rows');
    const fragment = host.ownerDocument.createDocumentFragment();
    for (const row of value.rows) {
      const tr = host.ownerDocument.createElement('tr');
      for (const content of [row.requestId, row.selector, row.disposition,
        row.firstFailure ? row.firstFailure + ': ' + explain(row.firstFailure) : 'No blocking prerequisite reported.']) {
        const td = host.ownerDocument.createElement('td');
        td.textContent = String(content);
        tr.append(td);
      }
      const checks = host.ownerDocument.createElement('td');
      const list = host.ownerDocument.createElement('ul');
      const pairs = row.methods ?? row.records ?? [];
      for (const pair of pairs) {
        const item = host.ownerDocument.createElement('li');
        const key = value.direction === 'record-first' ? pair.methodId : 'record ' + pair.recordCid;
        item.textContent = key + ': ' + (pair.firstFailure ?? 'eligible');
        list.append(item);
      }
      if (row.duplicateOf) {
        const item = host.ownerDocument.createElement('li');
        item.textContent = 'Duplicate of ' + row.duplicateOf;
        list.append(item);
      }
      if (!pairs.length && !row.duplicateOf) {
        const item = host.ownerDocument.createElement('li');
        item.textContent = explain(row.firstFailure);
        list.append(item);
      }
      checks.append(list);
      tr.append(checks);
      fragment.append(tr);
    }
    body.replaceChildren(fragment);
    field('output').hidden = false;
  }

  async function inspect() {
    const operation = new AbortController();
    pending = operation;
    clearOutput();
    field('cancel').disabled = false;
    field('status').textContent = 'Checking the supplied receipt and ordered selectors locally…';
    const sourceDirection = field('direction').value;
    const selectorText = field('selectors').value;
    try {
      const selectors = selectorText.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
      if (selectors.length < 1 || selectors.length > 16) throw Object.assign(Error(), { code: 'REQUESTS' });
      const text = await receiptText();
      if (pending !== operation) return;
      const requests = selectors.map((selector, index) => ({ requestId: 'request-' + (index + 1),
        [sourceDirection === 'record-first' ? 'recordCid' : 'methodId']: selector }));
      const result = await planMolecularCompatibility(text, { direction: sourceDirection, requests, signal: operation.signal });
      if (pending !== operation) return;
      render(result);
      field('status').textContent = result.accounting.requested + ' ordered rows inspected. No provider, parser, solver or method ran.';
    } catch (error) {
      if (pending !== operation) return;
      const messages = {
        RECEIPT_REQUIRED: 'Choose or paste the exact retained receipt text.',
        RECEIPT_SIZE: 'Receipt exceeds the 512 KiB limit.',
        RECEIPT_DIGEST: 'Receipt bytes do not match the pinned retained receipt.',
        RECEIPT_JSON: 'Receipt is not valid JSON.',
        RECEIPT_IDENTITY: 'Receipt does not match the pinned retained sample identity.',
        RECEIPT_RECORD: 'Receipt record fields do not match the retained summary contract.',
        REQUESTS: 'Supply between 1 and 16 ordered selectors.',
        METHOD: 'Use a supported method ID from the documented list.',
        CANCELLED: 'Inspection cancelled.'
      };
      field('status').textContent = messages[error?.code] ?? 'Inspection unavailable. Check the receipt, selectors and browser WebCrypto support.';
    } finally {
      if (pending === operation) {
        pending = null;
        field('cancel').disabled = true;
      }
    }
  }

  for (const key of ['receipt-text', 'receipt-file', 'direction', 'selectors']) {
    field(key).addEventListener(key === 'receipt-text' || key === 'selectors' ? 'input' : 'change', () => invalidate());
  }
  field('inspect').addEventListener('click', inspect);
  field('cancel').addEventListener('click', () => invalidate('Inspection cancelled.'));
  field('clear').addEventListener('click', () => {
    field('receipt-text').value = '';
    field('receipt-file').value = '';
    field('selectors').value = '';
    invalidate('Receipt and result cleared.');
  });
  return { invalidate: () => invalidate('View cleared.') };
}
