import { createOptimadeClient, optimadeProviders } from './clients/optimade.mjs';
import { parseFormula, sameFormula } from './clients/query.mjs';

const entryIdPattern = /^[A-Za-z0-9_-]{20,40}$/u;
const providerId = 'optimade-nomad';

// Search summaries are not source-rights or geometry records. Only offer
// unambiguous, formula-matching IDs for the separate exact-entry retrieval.
export function searchChoices(rows, formula) {
  if (!Array.isArray(rows) || !parseFormula(formula)) return [];
  const bounded = rows.slice(0, 20);
  const counts = new Map();
  for (const row of bounded) {
    if (typeof row?.id === 'string') counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  }
  return bounded.flatMap(row => {
    const m = row?.metadata;
    const reduced = m?.reducedFormula ?? m?.chemicalFormula;
    if (row?.source !== providerId || typeof row.id !== 'string' || !entryIdPattern.test(row.id)
        || counts.get(row.id) !== 1 || typeof reduced !== 'string' || !sameFormula(reduced, formula)) return [];
    const upload = m?.uploadId;
    if (upload != null && (typeof upload !== 'string' || !upload.length || upload.length > 128)) return [];
    const sites = m?.siteCount ?? m?.nsites;
    return [Object.freeze({ id: row.id, formula: reduced, uploadId: upload ?? null,
      siteCount: Number.isSafeInteger(sites) && sites >= 0 ? sites : null })];
  });
}

export function matchesLoadedEntry(record, id, expected, uploadId = null) {
  if (record?.id !== id || record?.source !== providerId || typeof record.sourceUrl !== 'string') return false;
  let url;
  try { url = new URL(record.sourceUrl); } catch { return false; }
  if (url.origin !== 'https://nomad-lab.eu' || url.pathname !== '/prod/v1/gui/search/entries/entry/id/' + encodeURIComponent(id)
      || url.search || url.hash || url.username || url.password) return false;
  const m = record.metadata;
  const formula = m?.chemicalFormulaReduced ?? m?.chemicalFormula;
  if (!m || (expected && (typeof formula !== 'string' || !sameFormula(formula, expected)))) return false;
  return uploadId == null || m.nativeUploadId === uploadId;
}

function mountInspection() {
  const client = createOptimadeClient(optimadeProviders[providerId]);
  const byId = id => document.getElementById(id);
  const entry = byId('entry'), formula = byId('formula'), searchFormula = byId('search-formula');
  const status = byId('status'), searchStatus = byId('search-status'), choices = byId('choices');
  const result = byId('result'), details = byId('details'), cell = byId('cell'), xyz = byId('xyz');
  const source = byId('source'), load = byId('load'), cancel = byId('cancel');
  const search = byId('search'), loadSelected = byId('load-selected');
  let generation = 0, pending, selected = null;

  function clearResult() {
    result.hidden = true;
    details.replaceChildren();
    cell.textContent = '';
    xyz.textContent = '';
    source.removeAttribute('href');
  }
  function stopRequest() {
    generation++;
    pending?.abort();
    pending = undefined;
    cancel.disabled = true;
    clearResult();
  }
  function clearChoices() {
    selected = null;
    choices.replaceChildren();
    loadSelected.disabled = true;
  }
  function beginRequest() {
    stopRequest();
    pending = new AbortController();
    cancel.disabled = false;
    return { token: generation, signal: pending.signal };
  }
  function finish(token) {
    if (token !== generation) return;
    pending = undefined;
    cancel.disabled = true;
  }
  function addDetail(label, value) {
    const row = document.createElement('div'), term = document.createElement('dt'), description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value == null ? 'Not supplied' : String(value);
    row.append(term, description);
    details.append(row);
  }
  function showRecord(record) {
    const m = record.metadata;
    for (const [label, value] of [
      ['Entry ID', record.id], ['Upload ID', m.nativeUploadId], ['Formula', m.chemicalFormula],
      ['Reduced formula', m.chemicalFormulaReduced], ['Source-declared license', m.sourceLicense],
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
    source.href = record.sourceUrl;
    result.hidden = false;
  }
  function showChoices(items) {
    for (const item of items) {
      const li = document.createElement('li'), button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      button.textContent = item.formula + ' · ' + item.id + (item.siteCount == null ? '' : ' · ' + item.siteCount + ' sites')
        + (item.uploadId == null ? '' : ' · upload ' + item.uploadId);
      button.addEventListener('click', () => {
        stopRequest();
        selected = item;
        for (const other of choices.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === button));
        loadSelected.disabled = false;
        status.textContent = 'Selection ready. Load it to inspect the source record.';
      });
      li.append(button);
      choices.append(li);
    }
  }
  for (const input of [entry, formula, searchFormula]) input.addEventListener('input', () => {
    stopRequest();
    clearChoices();
    searchStatus.textContent = 'Search when ready.';
    status.textContent = 'Selection changed. Load an entry when ready.';
  });
  cancel.addEventListener('click', () => {
    stopRequest();
    clearChoices();
    searchStatus.textContent = 'Request cancelled.';
    status.textContent = 'Request cancelled.';
  });
  search.addEventListener('click', async () => {
    const query = searchFormula.value.trim();
    const { token, signal } = beginRequest();
    clearChoices();
    status.textContent = 'Select a search result or load by ID.';
    if (!parseFormula(query)) {
      searchStatus.textContent = 'Enter a valid chemical formula.';
      finish(token);
      return;
    }
    searchStatus.textContent = 'Searching public entries…';
    try {
      const rows = await client.searchPublicNomadFormula(query, { signal });
      if (token !== generation) return;
      const items = searchChoices(rows, query);
      showChoices(items);
      searchStatus.textContent = items.length
        ? items.length + ' matching summaries. Select one before loading its structure.'
        : 'No unambiguous matching summaries were returned.';
    } catch (error) {
      if (token !== generation) return;
      clearChoices();
      searchStatus.textContent = 'Unable to search: ' + (error instanceof Error ? error.message : 'Unknown error');
    } finally { finish(token); }
  });
  async function loadEntry(id, expected, uploadId = null) {
    const { token, signal } = beginRequest();
    if (!entryIdPattern.test(id) || (expected && !parseFormula(expected))) {
      status.textContent = 'Enter an exact 20–40 character NOMAD ID and, if supplied, a valid chemical formula.';
      finish(token);
      return;
    }
    status.textContent = 'Loading the public entry and its matching geometry…';
    try {
      const record = await client.loadSelectedNomadEntry(id, expected || undefined, { signal });
      if (token !== generation) return;
      if (!matchesLoadedEntry(record, id, expected, uploadId)) throw new Error('Source identity or formula could not be verified.');
      showRecord(record);
      status.textContent = 'Public entry loaded. Review the source terms before reuse.';
    } catch (error) {
      if (token !== generation) return;
      clearResult();
      status.textContent = 'Unable to load this entry: ' + (error instanceof Error ? error.message : 'Unknown error');
    } finally { finish(token); }
  }
  load.addEventListener('click', () => {
    clearChoices();
    searchStatus.textContent = 'No result selected.';
    void loadEntry(entry.value.trim(), formula.value.trim());
  });
  loadSelected.addEventListener('click', () => {
    const choice = selected;
    if (choice) void loadEntry(choice.id, choice.formula, choice.uploadId);
  });
}

if (typeof document !== 'undefined') mountInspection();
