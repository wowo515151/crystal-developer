import { createOptimadeClient, optimadeProviders } from './clients/optimade.mjs';
import { parseFormula } from './clients/query.mjs';

const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
const byId = id => document.getElementById(id);
const entry = byId('entry'), formula = byId('formula'), status = byId('status');
const result = byId('result'), details = byId('details'), cell = byId('cell'), xyz = byId('xyz');
const source = byId('source'), load = byId('load'), cancel = byId('cancel');
let generation = 0, pending;

function clearResult() {
  result.hidden = true;
  details.replaceChildren();
  cell.textContent = '';
  xyz.textContent = '';
  source.removeAttribute('href');
}
function addDetail(label, value) {
  const row = document.createElement('div'), term = document.createElement('dt'), description = document.createElement('dd');
  term.textContent = label;
  description.textContent = value == null ? 'Not supplied' : String(value);
  row.append(term, description);
  details.append(row);
}
function finish() {
  pending = undefined;
  cancel.disabled = true;
}
function invalidate() {
  generation++;
  pending?.abort();
  finish();
  clearResult();
}
for (const input of [entry, formula]) input.addEventListener('input', () => {
  invalidate();
  status.textContent = 'Selection changed. Load the entry when ready.';
});
cancel.addEventListener('click', () => {
  invalidate();
  status.textContent = 'Request cancelled.';
});
load.addEventListener('click', async () => {
  const id = entry.value.trim(), expected = formula.value.trim();
  invalidate();
  const token = generation;
  if (!/^[A-Za-z0-9_-]{20,40}$/u.test(id) || (expected && !parseFormula(expected))) {
    status.textContent = 'Enter an exact 20–40 character NOMAD ID and, if supplied, a valid chemical formula.';
    return;
  }
  pending = new AbortController();
  cancel.disabled = false;
  status.textContent = 'Loading the public entry and its matching geometry…';
  try {
    const record = await client.loadSelectedNomadEntry(id, expected || undefined, { signal: pending.signal });
    if (token !== generation) return;
    const url = new URL(record.sourceUrl);
    if (record.id !== id || record.source !== 'optimade-nomad' || url.origin !== 'https://nomad-lab.eu'
        || url.pathname !== '/prod/v1/gui/search/entries/entry/id/' + encodeURIComponent(id)
        || url.search || url.hash || url.username || url.password) throw new Error('Source identity could not be verified.');
    const m = record.metadata;
    for (const [label, value] of [
      ['Entry ID', record.id], ['Upload ID', m.nativeUploadId], ['Formula', m.chemicalFormula],
      ['Reduced formula', m.chemicalFormulaReduced], ['Source-declared license', record.license],
      ['Retrieved at', m.retrievedAt], ['Coordinate units', m.coordinateUnits], ['Site count', m.siteCount],
      ['Periodicity by lattice vector', m.dimensionTypes == null ? null : JSON.stringify(m.dimensionTypes)],
      ['Cell availability', m.providerCellStatus ?? (m.latticeVectors ? 'Source vectors supplied' : null)],
      ['Source format', m.sourceFormat], ['Retrieval', m.retrievalMode],
    ]) addDetail(label, value);
    cell.textContent = JSON.stringify({ activeCell: m.latticeVectors ?? null,
      ...(Object.hasOwn(m, 'sourceLatticeVectors') ? { sourceLatticeVectors: m.sourceLatticeVectors } : {}),
      ...(m.sourceLatticeVectorsPresence ? { sourceLatticeVectorsPresence: m.sourceLatticeVectorsPresence } : {}),
      ...(Object.hasOwn(m, 'dimensionTypesRaw') ? { dimensionTypesRaw: m.dimensionTypesRaw } : {}),
      ...(m.dimensionTypesSourcePresence ? { dimensionTypesSourcePresence: m.dimensionTypesSourcePresence } : {}),
      ...(m.dimensionTypesRawCaptureStatus ? { dimensionTypesRawCaptureStatus: m.dimensionTypesRawCaptureStatus } : {}) }, null, 2);
    xyz.textContent = record.data;
    source.href = url.href;
    result.hidden = false;
    status.textContent = 'Public entry loaded. Review the source terms before reuse.';
  } catch (error) {
    if (token !== generation) return;
    clearResult();
    status.textContent = 'Unable to load this entry: ' + (error instanceof Error ? error.message : 'Unknown error');
  } finally {
    if (token === generation) finish();
  }
});
