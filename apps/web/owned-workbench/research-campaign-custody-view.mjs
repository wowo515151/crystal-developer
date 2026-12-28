import { inspectResearchCampaignCustodyIndex, inspectResearchCampaignCustodyPart,
  inspectResearchCampaignCustodyReceipt } from '../../../packages/sdk/src/research-campaign-custody.mjs';

const bytesOf = value => new TextEncoder().encode(value).byteLength;
const failureText = code => ({
  FILE_REQUIRED: 'Choose the required local file before this check.',
  INTEGRITY_MISMATCH: 'Digest, byte count, index pin, or package identity differs from the selected custody index.',
  RESOURCE_LIMIT: 'The selected item exceeds its documented limit.',
  REFERENCE_UNRESOLVED: 'The included external receipt file is required before package review.',
  VALIDATION_FAILED: 'The index or selected package does not match the custody contract.',
  CANCELLED: 'Review cancelled after an input changed.'
}[code] ?? 'Review withheld. Re-select the index and verify the local receipt pin.');

/** Incremental local custody review. Only the index and one selected body are resident at a time. */
export function mountResearchCampaignCustody(root) {
  const q = key => root.querySelector('[data-campaign-custody="' + key + '"]');
  let generation = 0, active = null, index = null, indexSHA256 = '',
    receiptChecked = false, receiptSummary = null, verified = new Map();

  function progress() {
    const included = index?.parts.filter(row => row.availability === 'included') ?? [];
    const reference = index?.parts.filter(row => row.availability === 'reference-only').length ?? 0;
    const unavailable = index?.parts.filter(row => row.availability === 'unavailable').length ?? 0;
    const complete = !!index && receiptChecked && verified.size === included.length;
    const result = q('result');
    result.replaceChildren();
    if (!index) { q('status').textContent = 'Choose the local index and verify its external receipt pin.'; return; }
    const next = included.find(row => !verified.has(row.ordinal));
    q('ordinal').value = next ? String(next.ordinal) : '';
    q('next').textContent = next ? `Next included part: ${next.ordinal + 1} of ${index.parts.length} (${next.projectId}); select this ordinal in order.` : 'All included parts checked.';
    q('status').textContent = complete
      ? `Custody seal complete: ${verified.size} included package(s), ${reference} reference-only, ${unavailable} explicitly unavailable. Authority none; rights and scientific qualification not assessed.`
      : `Index ${indexSHA256}; ${verified.size}/${included.length} included packages checked; receipt ${receiptChecked ? receiptSummary.state : 'not checked'}; ${reference} reference-only; ${unavailable} unavailable.`;
    const items = [
      `Campaign: ${index.campaignId}`,
      `Index SHA-256: ${indexSHA256}`,
      `Included verified: ${verified.size}/${included.length}`,
      `Receipt: ${receiptSummary ? `${receiptSummary.id} (${receiptSummary.state}, ${receiptSummary.sha256 ?? 'no content digest'})` : 'not checked'}`,
      `Authority: none · trust: validated inert data · scientific qualification: not assessed`
    ];
    for (const [ordinal, part] of [...verified.entries()].sort((a, b) => a[0] - b[0])) {
      items.push(`Part ${ordinal + 1}: ${part.projectId}; ${part.state}; package ${part.packageId}; source runs ${part.sourceRunIds.join(', ') || '(none)'}`);
    }
    for (const row of index.parts.filter(part => part.availability !== 'included')) {
      items.push(`Part ${row.ordinal + 1}: ${row.projectId}; ${row.availability}${row.unavailableReason ? ' (' + row.unavailableReason + ')' : ''}; no package body inspected.`);
    }
    const list = root.ownerDocument.createElement('ul');
    for (const text of items) { const item = root.ownerDocument.createElement('li'); item.textContent = text; list.append(item); }
    result.append(list);
  }

  function cancelOperation(message) {
    generation++;
    const old = active; active = null; old?.abort();
    q('cancel').disabled = true;
    q('status').textContent = message;
  }

  function clearAll(message = 'Cleared. Select a local index to begin again.') {
    cancelOperation(message);
    index = null; indexSHA256 = ''; receiptChecked = false; receiptSummary = null; verified = new Map();
    q('index').value = ''; q('receipt').value = ''; q('part').value = '';
    q('result').replaceChildren(); q('next').textContent = '';
  }

  async function readText(file, limit) {
    if (!file) throw Object.assign(Error(), { code: 'FILE_REQUIRED' });
    if (file.size < 1 || file.size > limit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const text = await file.text();
    if (bytesOf(text) !== file.size || bytesOf(text) > limit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return text;
  }

  async function loadIndex() {
    const file = q('index').files?.[0], run = ++generation;
    active?.abort(); active = new AbortController(); const operation = active;
    index = null; indexSHA256 = ''; receiptChecked = false; receiptSummary = null; verified = new Map();
    q('result').replaceChildren(); q('part').value = ''; q('status').textContent = 'Reading one bounded index file locally…'; q('cancel').disabled = false;
    try {
      const text = await readText(file, 262144);
      if (run !== generation || q('index').files?.[0] !== file) return;
      const parsed = JSON.parse(text);
      if (!parsed || parsed.format !== 'crystal-research-campaign-index') throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
      const pinFile = q('index-pin').value.trim();
      if (!/^[a-f0-9]{64}$/u.test(pinFile)) throw Object.assign(Error(), { code: 'INTEGRITY_MISMATCH' });
      const checked = await inspectResearchCampaignCustodyIndex(parsed, pinFile);
      if (run !== generation || q('index').files?.[0] !== file) return;
      index = parsed; indexSHA256 = checked.indexSHA256;
      const chooser = q('ordinal'); chooser.replaceChildren();
      for (const row of index.parts) if (row.availability === 'included') {
        const option = root.ownerDocument.createElement('option'); option.value = String(row.ordinal); option.textContent = `${row.ordinal + 1}: ${row.projectId}`; chooser.append(option);
      }
      q('status').textContent = 'Index structure and SHA-256 verified. Verify the external receipt pin next.';
      progress();
    } catch (error) {
      if (run === generation) { index = null; q('status').textContent = failureText(error?.code); }
    } finally { if (active === operation) { active = null; q('cancel').disabled = true; } }
  }

  async function verifyReceipt() {
    if (!index) { q('status').textContent = 'Verify a local index first.'; return; }
    const run = ++generation, operation = new AbortController(); active?.abort(); active = operation;
    const file = q('receipt').files?.[0]; q('cancel').disabled = false;
    try {
      const pin = index.externalReceipt;
      let text;
      if (pin.availability === 'included') text = await readText(file, 65536);
      const summary = await inspectResearchCampaignCustodyReceipt(index, indexSHA256, text);
      if (run !== generation || (pin.availability === 'included' && q('receipt').files?.[0] !== file)) return;
      receiptSummary = summary; receiptChecked = true; progress();
    } catch (error) { if (run === generation) q('status').textContent = failureText(error?.code); }
    finally { if (active === operation) { active = null; q('cancel').disabled = true; } }
  }

  async function verifyPart() {
    if (!index || !receiptChecked) { q('status').textContent = 'Verify the index and receipt pin before selecting a package.'; return; }
    const ordinal = Number(q('ordinal').value), expected = index.parts.find(row => row.availability === 'included' && !verified.has(row.ordinal));
    if (!expected || ordinal !== expected.ordinal) { q('status').textContent = expected ? `Wrong order. Select indexed part ${expected.ordinal + 1} next.` : 'Every included part is already checked.'; return; }
    const file = q('part').files?.[0];
    if (!file || file.size > 2 * 1024 * 1024) { q('status').textContent = 'Select the exact local package file (maximum 2 MiB).'; return; }
    const run = ++generation, operation = new AbortController(); active?.abort(); active = operation; q('cancel').disabled = false;
    q('status').textContent = `Reading indexed part ${ordinal + 1} locally…`;
    try {
      const text = await readText(file, 2 * 1024 * 1024);
      if (run !== generation || q('part').files?.[0] !== file) return;
      const checked = await inspectResearchCampaignCustodyPart(index, indexSHA256, { ordinal, text }, operation.signal);
      if (run !== generation || q('part').files?.[0] !== file) return;
      verified.set(ordinal, { projectId: checked.projectId, state: checked.state, packageId: checked.packageId,
        sourceRunIds: [...checked.sourceRunIds], sha256: checked.sha256, bytes: checked.bytes });
      q('part').value = '';
      progress();
    } catch (error) { if (run === generation) q('status').textContent = failureText(error?.code); }
    finally { if (active === operation) { active = null; q('cancel').disabled = true; } }
  }

  q('load-index').addEventListener('click', loadIndex);
  q('verify-receipt').addEventListener('click', verifyReceipt);
  q('verify-part').addEventListener('click', verifyPart);
  q('cancel').addEventListener('click', () => { cancelOperation('Review cancelled; no part was added.'); progress(); });
  q('clear').addEventListener('click', () => clearAll());
  q('index').addEventListener('change', () => {
    const file = q('index').files?.[0];
    cancelOperation('Index selection changed; prior receipt and part checks cleared.');
    index = null; indexSHA256 = ''; receiptChecked = false; receiptSummary = null; verified = new Map();
    q('receipt').value = ''; q('part').value = ''; q('result').replaceChildren(); q('next').textContent = '';
  });
  q('index-pin').addEventListener('input', () => {
    cancelOperation('Index pin edited; re-verify the selected index before continuing.');
    index = null; indexSHA256 = ''; receiptChecked = false; receiptSummary = null; verified = new Map();
    q('receipt').value = ''; q('part').value = ''; q('result').replaceChildren(); q('next').textContent = '';
  });
  q('receipt').addEventListener('change', () => { cancelOperation('Receipt selection changed; re-verify the pin before continuing.');
    receiptChecked = false; receiptSummary = null; verified = new Map(); progress(); });
  q('part').addEventListener('change', () => { cancelOperation('Package selection changed; any pending check was cancelled.'); });
  q('ordinal').addEventListener('change', () => { cancelOperation('Part order selection changed; no pending check was kept.'); });
  return { dispose() { clearAll('View closed.'); } };
}
