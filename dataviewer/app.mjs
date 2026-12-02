const MAX_QUERY = 180;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ATOMS = 25_000;
const $ = (id) => document.getElementById(id);
const el = {
  query: $('query'), searchForm: $('search-form'), sourceList: $('source-list'), sourceCount: $('source-count'),
  resultList: $('result-list'), resultCount: $('result-count'), searchStatus: $('search-status'), cancelSearch: $('cancel-search'),
  title: $('model-title'), summary: $('model-summary'), origin: $('record-origin'), format: $('record-format'),
  host: $('viewer-host'), overlay: $('viewer-overlay'), renderState: $('render-state'), caption: $('viewer-caption-text'),
  atomCount: $('atom-count'), formatReadout: $('format-readout'), importButton: $('import-button'), fileInput: $('file-input'),
  exportButton: $('export-button'), exportOriginalButton: $('export-original-button'), resetButton: $('reset-button'), cellToggle: $('cell-toggle'), cellNote: $('cell-note'),
  detailTitle: $('detail-title'), detailFormat: $('detail-format'), detailAtoms: $('detail-atoms'), detailIdRow: $('detail-id-row'),
  detailId: $('detail-id'), detailFormulaRow: $('detail-formula-row'), detailFormula: $('detail-formula'),
  sourceAvatar: $('source-avatar'), detailSource: $('detail-source'), detailLicense: $('detail-license'),
  detailDescription: $('detail-description'), sourceLink: $('source-link'), docsLine: $('docs-line'), announcement: $('announcement'),
};

let api;
let sources = [];
let selectedSource = null;
let searchController = null;
let loadController = null;
let activeRecord = null;
let viewer = null;
let resizeObserver = null;
let representation = 'stick';
let showCell = false;
let state = 'starting';
let currentAtomCount = 0;
let loadedSourceId = 'local-demo';

const localRecord = {
  id: 'water-illustrative-xyz', source: 'Local demonstration', title: 'Water · isolated molecule', format: 'xyz',
  data: null, sourceUrl: null, license: 'Illustrative · not empirical data',
  metadata: {
    formula: 'H₂O', atomCount: 3, geometryType: 'isolated molecule', geometryUnits: 'angstrom',
    description: 'A small water molecule used to demonstrate viewer controls. Coordinates are approximate and carry no experimental or computational claim.',
    provenance: 'Illustrative local fixture; not measured, sourced, or calculated data.',
  },
};

function announce(message) { el.announcement.textContent = message; }
function messageOf(error) { return error instanceof Error ? error.message : String(error); }
function text(value, fallback = '—') { return typeof value === 'string' && value.trim() ? value.trim() : fallback; }
function safeHttps(value) {
  if (typeof value !== 'string') return null;
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; }
  catch { return null; }
}
function formatLabel(format) { return String(format || 'unknown').toUpperCase(); }
function sourceIdOf(result) { return typeof result?.source === 'string' ? result.source : result?.source?.id || result?.sourceId || result?.database || ''; }
function sourceById(id) { return sources.find(source => source.id === id); }
function metadataOf(record) { return record?.metadata && typeof record.metadata === 'object' ? record.metadata : {}; }
function displaySource(record) {
  if (record === localRecord || record?.id === localRecord.id) return 'Local demonstration';
  const source = sourceById(sourceIdOf(record));
  return text(source?.name, text(typeof record?.source === 'string' ? record.source : record?.source?.name, 'Data provider'));
}
function activeSourceId(record) {
  if (!record) return null;
  if (record === localRecord || record.id === localRecord.id) return 'local-demo';
  if (record.source === 'Local file' || String(record.id || '').startsWith('local-file-')) return 'local-file';
  return sourceIdOf(record) || null;
}

function setState(next, message = '') {
  state = next;
  const labels = { starting: 'STARTING', ready: 'READY', loading: 'LOADING STRUCTURE', rendering: 'RENDERING', rendered: 'INTERACTIVE 3D VIEW', searching: 'SEARCHING SOURCES', error: 'VIEWER ERROR', 'load-error': 'LOAD ERROR' };
  el.renderState.textContent = labels[next] || String(next).toUpperCase();
  $('viewer-hud')?.classList.toggle('is-error', next === 'error' || next === 'load-error');
  el.host.dataset.status = next;
  if (message) announce(message);
  updateTestingHook();
}

function makeViewer() {
  const library = globalThis.$3Dmol;
  if (!library || typeof library.createViewer !== 'function') throw new Error('The pinned 3D renderer did not load. The local data remains available for export.');
  viewer = library.createViewer(el.host, { backgroundColor: '#111d2c', antialias: true });
  if (!viewer) throw new Error('WebGL is unavailable or the browser could not create a 3D viewer.');
  resizeObserver = new ResizeObserver(() => { if (viewer) { viewer.resize(); viewer.render(); } });
  resizeObserver.observe(el.host);
}

function detachModels() {
  if (!viewer) return;
  viewer.clear();
}

function countFromText(data, format) {
  if (format === 'xyz') {
    const first = data.split(/\r?\n/, 1)[0].trim();
    if (!/^\d+$/.test(first)) throw new Error('XYZ files must begin with an atom count.');
    return Number(first);
  }
  if (format === 'pdb') return data.split(/\r?\n/).filter(line => /^(ATOM  |HETATM)/.test(line)).length;
  if (format === 'sdf') {
    const lines = data.split(/\r?\n/);
    const counts = lines[3] || '';
    const v2000 = Number.parseInt(counts.slice(0, 3).trim(), 10);
    if (Number.isFinite(v2000) && v2000 > 0) return v2000;
    const v3000 = data.match(/M\s+V30\s+COUNTS\s+(\d+)/);
    return v3000 ? Number(v3000[1]) : 0;
  }
  if (format === 'cif') {
    const lines = data.split(/\r?\n/);
    let atomLoop = false, headers = [], count = 0;
    for (const raw of lines) {
      const line = raw.trim();
      if (/^loop_$/i.test(line)) { atomLoop = false; headers = []; continue; }
      if (/^_atom_site[_.]/i.test(line)) { atomLoop = true; headers.push(line); continue; }
      if (atomLoop && headers.length) {
        if (!line || line.startsWith('#')) break;
        if (line.startsWith('_') || /^data_/i.test(line) || /^loop_$/i.test(line)) break;
        count++;
      }
    }
    return count;
  }
  return 0;
}

function representationStyle(kind) {
  if (kind === 'sphere') return { sphere: { scale: 0.31, colorscheme: 'Jmol' } };
  if (kind === 'cartoon') return { cartoon: { color: 'spectrum' }, stick: { radius: 0.12, colorscheme: 'Jmol' } };
  return { stick: { radius: 0.18, colorscheme: 'Jmol' }, sphere: { scale: 0.19, colorscheme: 'Jmol' } };
}

function drawCell() {
  if (!viewer || !activeRecord || !showCell) return;
  const vectors = metadataOf(activeRecord).latticeVectors;
  if (Array.isArray(vectors) && vectors.length === 3 && vectors.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))) {
    const corners = [];
    for (let mask = 0; mask < 8; mask++) corners.push([0, 1, 2].map(axis => [0, 1, 2].reduce((sum, vector) => sum + ((mask >> vector) & 1) * vectors[vector][axis], 0)));
    for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) if (!(corner & (1 << axis)) && typeof viewer.addLine === 'function') {
      const point = value => ({ x: value[0], y: value[1], z: value[2] });
      viewer.addLine({ start: point(corners[corner]), end: point(corners[corner | (1 << axis)]), color: '#7c9caa', linewidth: 1.3 });
    }
    return;
  }
  if (typeof viewer.addUnitCell !== 'function') throw new Error('Unit cell rendering is not available in the pinned renderer.');
  viewer.addUnitCell(viewer.getModel(), { box: { color: '#7c9caa', linewidth: 1.3 }, alabel: 'a', blabel: 'b', clabel: 'c' });
}

function renderRecord(record, { fit = true } = {}) {
  if (!viewer) makeViewer();
  const format = String(record.format || '').toLowerCase();
  if (!['cif', 'mmcif', 'sdf', 'mol', 'pdb', 'ent', 'xyz'].includes(format)) throw new Error(`Unsupported structure format: ${format || 'unknown'}`);
  const normalizedFormat = format === 'mmcif' ? 'cif' : format === 'mol' ? 'sdf' : format === 'ent' ? 'pdb' : format;
  detachModels();
  viewer.addModel(record.data, normalizedFormat, normalizedFormat === 'cif' ? { doAssembly: false } : {});
  const atoms = viewer.selectedAtoms({});
  if (!atoms.length) { detachModels(); currentAtomCount = 0; el.atomCount.textContent = '0'; el.detailAtoms.textContent = '0'; throw new Error('The structure contains no atoms the viewer can read. Original data remain available for export.'); }
  if (atoms.length > MAX_ATOMS) { detachModels(); currentAtomCount = 0; el.atomCount.textContent = '0'; el.detailAtoms.textContent = '0'; throw new Error(`This structure expands to ${atoms.length.toLocaleString()} atoms; the viewer limit is ${MAX_ATOMS.toLocaleString()}. Original data remain available for export.`); }
  const meta = metadataOf(record);
  const expected = Number(meta.atomCount ?? meta.siteCount);
  if (Number.isFinite(expected) && expected > 0 && expected !== atoms.length) {
    // Providers can count asymmetric sites while a parser expands a model; show the rendered count and preserve the provider count in metadata.
  }
  currentAtomCount = atoms.length;
  viewer.setStyle({}, representationStyle(representation));
  if (showCell) drawCell();
  if (fit) viewer.zoomTo();
  viewer.render();
  el.overlay.hidden = true;
  el.atomCount.textContent = atoms.length.toLocaleString();
  el.detailAtoms.textContent = atoms.length.toLocaleString();
  el.formatReadout.textContent = `${formatLabel(normalizedFormat)} format`;
  setState('rendered', `${atoms.length} atoms rendered from ${displaySource(record)}.`);
  updateTestingHook();
}

function commitRecord(record) {
  const previous = activeRecord;
  const previousSourceId = activeSourceId(previous) || loadedSourceId;
  activeRecord = record;
  loadedSourceId = activeSourceId(record) || loadedSourceId;
  updateProvenance(record);
  try {
    renderRecord(record);
  } catch (error) {
    activeRecord = previous;
    loadedSourceId = previousSourceId;
    if (previous) {
      updateProvenance(previous);
      try { renderRecord(previous); }
      catch { currentAtomCount = 0; el.atomCount.textContent = '0'; el.detailAtoms.textContent = '0'; el.overlay.hidden = false; }
    } else {
      currentAtomCount = 0; el.atomCount.textContent = '0'; el.detailAtoms.textContent = '0';
      el.exportButton.disabled = true; el.exportOriginalButton.disabled = true;
      el.overlay.hidden = false;
    }
    updateTestingHook();
    throw error;
  }
}

function normalizeRecord(record) {
  if (!record || typeof record !== 'object' || typeof record.data !== 'string') throw new Error('The source returned an invalid structure record.');
  if (new TextEncoder().encode(record.data).byteLength > MAX_FILE_BYTES) throw new Error('The source structure exceeds the 2 MiB viewer limit.');
  const format = String(record.format || '').toLowerCase();
  if (!['cif', 'mmcif', 'sdf', 'mol', 'pdb', 'ent', 'xyz'].includes(format)) throw new Error(`Unsupported structure format: ${format || 'unknown'}`);
  if (record.data.includes('\0')) throw new Error('The structure contains binary data; only inert text formats are supported.');
  const count = countFromText(record.data, format === 'mmcif' ? 'cif' : format === 'mol' ? 'sdf' : format === 'ent' ? 'pdb' : format);
  if (count > MAX_ATOMS) throw new Error(`This structure contains ${count.toLocaleString()} atoms; the viewer limit is ${MAX_ATOMS.toLocaleString()}.`);
  return { ...record, format, metadata: { ...(record.metadata || {}) } };
}

function updateProvenance(record) {
  const local = record === localRecord || record?.id === localRecord.id;
  const meta = metadataOf(record);
  const source = local ? null : sourceById(sourceIdOf(record));
  const format = formatLabel(record.format);
  const title = text(record.title, 'Untitled structure');
  el.title.textContent = title;
  el.summary.textContent = local
    ? '3 atoms · illustrative geometry · no empirical source claim'
    : [meta.formula, meta.geometryType, meta.geometryUnits].filter(value => typeof value === 'string' && value.trim()).join(' · ') || 'Source record · inspect provenance before use';
  el.origin.textContent = local ? 'LOCAL EXAMPLE' : text(source?.name, displaySource(record)).toUpperCase();
  el.format.textContent = format;
  el.detailTitle.textContent = title;
  el.detailFormat.textContent = format;
  el.detailIdRow.hidden = !record.id;
  el.detailId.textContent = text(record.id);
  const formula = text(meta.formula, text(meta.chemicalFormula, text(meta.chemicalFormulaReduced, '')));
  const geometrySummary = text(meta.geometryType, meta.latticeVectors ? 'periodic crystal structure' : text(meta.coordinateUnits, 'structure record'));
  el.summary.textContent = local ? 'Three atoms · illustrative geometry · no empirical source claim' : [formula, geometrySummary, meta.geometryUnits || meta.coordinateUnits].filter(Boolean).join(' · ');
  el.detailFormulaRow.hidden = !formula;
  el.detailFormula.textContent = formula || '—';
  el.sourceAvatar.textContent = local ? 'L' : text(source?.name, displaySource(record)).slice(0, 1).toUpperCase();
  el.detailSource.textContent = local ? 'Local demonstration' : displaySource(record);
  el.detailLicense.textContent = local ? 'Illustrative · not empirical data' : text(record.license, text(source?.license, 'License not supplied by source'));
  el.detailDescription.textContent = local
    ? localRecord.metadata.description
    : text(meta.description, text(meta.provenance, 'Provider metadata not supplied.'));
  const url = safeHttps(record.sourceUrl);
  if (url) { el.sourceLink.href = url; el.sourceLink.hidden = false; }
  else { el.sourceLink.removeAttribute('href'); el.sourceLink.hidden = true; }
  const docs = safeHttps(typeof source?.docs === 'string' ? source.docs.split(';', 1)[0].trim() : source?.docs);
  if (docs) { el.docsLine.textContent = `Provider documentation: ${docs}`; el.docsLine.hidden = false; }
  else { el.docsLine.textContent = ''; el.docsLine.hidden = true; }
  const vectors = meta.latticeVectors;
  const hasLattice = Array.isArray(vectors) && vectors.length === 3 && vectors.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite));
  const recordFormat = String(record.format).toLowerCase();
  const hasNativeCell = (['cif', 'mmcif'].includes(recordFormat) && /_cell_length_[abc]\s+/i.test(record.data || '')) ||
    (['pdb', 'ent'].includes(recordFormat) && /^CRYST1/m.test(record.data || ''));
  const hasCell = hasLattice || hasNativeCell;
  el.cellToggle.disabled = !hasCell;
  if (!hasCell) { el.cellToggle.checked = false; showCell = false; el.cellNote.textContent = 'CIF / PDB'; }
  else { el.cellNote.textContent = hasLattice ? `lattice · ${text(meta.coordinateUnits, 'Å')}` : 'available'; }
  el.exportButton.disabled = false;
  el.exportButton.title = `Download ${format} data with source and license provenance as JSON`;
  el.exportOriginalButton.disabled = false;
  el.caption.textContent = local
    ? 'The local water example is for interaction testing only. Coordinates are illustrative, in angstroms, and are not a measured structure.'
    : `Structure text from ${displaySource(record)}. ${text(meta.geometryType, meta.latticeVectors ? 'periodic crystal structure' : 'geometry type not specified')}${meta.geometryUnits || meta.coordinateUnits ? ` · ${meta.geometryUnits || meta.coordinateUnits}` : ''}. Renderer bonds and atom appearance are a visual aid; bond inference and display styling are not evidence.`;
  const siteCount = Number(meta.atomCount ?? meta.siteCount);
  $('detail-atoms').textContent = siteCount > 0 ? siteCount.toLocaleString() : 'Count from rendered model';
  $('model-summary').textContent = local ? el.summary.textContent : el.summary.textContent;
  const retrieval = text(record.retrievedAt, text(meta.retrievedAt, ''));
  const extra = [meta.sourceFormat ? `Source format: ${String(meta.sourceFormat)}` : '', retrieval ? `Retrieved: ${retrieval}` : '',
    meta.latticeVectors ? `Lattice vectors: ${JSON.stringify(meta.latticeVectors)} ${text(meta.coordinateUnits, 'units not specified')}` : '',
    record.license ? `Terms: ${String(record.license)}` : ''].filter(Boolean).join(' · ');
  if (extra) { el.docsLine.textContent = `${docs ? `Provider documentation: ${docs} · ` : ''}${extra}`; el.docsLine.hidden = false; }
}

async function prepareLocalExample() {
  const response = await fetch('./fixtures/water.xyz', { cache: 'no-store' });
  if (!response.ok) throw new Error(`Local demonstration could not be loaded (HTTP ${response.status}).`);
  localRecord.data = await response.text();
  if (new Blob([localRecord.data]).size > MAX_FILE_BYTES) throw new Error('The local example exceeds the viewer data limit.');
}

async function loadLocalExample() {
  await prepareLocalExample();
  commitRecord(localRecord);
}

function formatSourceAccess(source) {
  const keyNeeded = source.noKey === false || Boolean(source.keyRequired || source.requiresApiKey || source.access?.requiresKey);
  const badge = document.createElement('span');
  const unsupported = source.supported === false;
  badge.className = `access-badge ${unsupported ? 'access-key' : keyNeeded ? 'access-open' : 'access-open'}`;
  badge.textContent = unsupported ? 'NOT LIVE' : keyNeeded ? 'KEY NEEDED' : 'NO KEY';
  return badge;
}

function renderSources() {
  el.sourceList.replaceChildren();
  if (!sources.length) {
    const empty = document.createElement('div'); empty.className = 'no-results';
    empty.textContent = 'Source catalogue is unavailable. Local example remains ready.';
    el.sourceList.append(empty); el.sourceCount.textContent = '0'; return;
  }
  el.sourceCount.textContent = String(sources.length).padStart(2, '0');
  const all = document.createElement('button'); all.type = 'button'; all.className = 'source-row';
  all.setAttribute('aria-pressed', selectedSource === null ? 'true' : 'false');
  const allAvatar = document.createElement('span'); allAvatar.className = 'source-avatar'; allAvatar.textContent = '✧';
  const allCopy = document.createElement('span'); allCopy.className = 'source-copy';
  const allName = document.createElement('span'); allName.className = 'source-name'; allName.textContent = 'All sources';
  const allSub = document.createElement('span'); allSub.className = 'source-sub'; allSub.textContent = 'Search every supported provider';
  allCopy.append(allName, allSub); all.append(allAvatar, allCopy);
  all.addEventListener('click', () => { selectedSource = null; renderSources(); }); el.sourceList.append(all);
  for (const source of sources) {
    const row = document.createElement('button'); row.type = 'button'; row.className = 'source-row';
    const unsupported = source.supported === false;
    row.disabled = unsupported;
    if (unsupported) row.classList.add('source-unavailable');
    row.setAttribute('aria-pressed', selectedSource === source.id ? 'true' : 'false'); row.dataset.sourceId = source.id;
    const avatar = document.createElement('span'); avatar.className = 'source-avatar'; avatar.textContent = text(source.name, '?').slice(0, 1).toUpperCase();
    const copy = document.createElement('span'); copy.className = 'source-copy';
    const name = document.createElement('span'); name.className = 'source-name'; name.textContent = text(source.name, source.id);
    const sub = document.createElement('span'); sub.className = 'source-sub'; sub.textContent = text(source.description, text(source.family, 'Public structure data'));
    const status = document.createElement('span'); status.className = 'source-status'; status.textContent = unsupported ? `Not implemented · ${[source.access, source.limits].filter(Boolean).join(' · ') || 'search unavailable'}` : [source.access, source.browser, source.limits].filter(Boolean).join(' · ') || text(source.status, 'Supported by the browser client; provider availability may vary.');
    copy.append(name, sub, status); row.append(avatar, copy, formatSourceAccess(source));
    row.title = [source.access, source.browser, source.limits, source.license, source.docs ? `Documentation: ${source.docs}` : ''].filter(Boolean).join(' · ');
    row.setAttribute('aria-label', `${text(source.name, source.id)}. ${unsupported ? 'Not currently searchable.' : source.noKey === false ? 'API key required.' : 'No API key required.'} ${text(source.status, '')}`);
    row.addEventListener('click', () => { selectedSource = selectedSource === source.id ? null : source.id; renderSources(); });
    el.sourceList.append(row);
  }
}

function resultLabel(result) {
  const meta = result?.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  return text(result.title, text(meta.title, text(result.id, 'Untitled structure')));
}

function renderResults(results) {
  el.resultList.replaceChildren();
  el.resultCount.textContent = String(results.length).padStart(2, '0');
  if (!results.length) {
    const empty = document.createElement('div'); empty.className = 'no-results'; empty.textContent = 'No structures matched this query. Try a formula, common name, or provider record ID.'; el.resultList.append(empty); return;
  }
  results.forEach((result, index) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'result-card'; button.role = 'option';
    button.setAttribute('aria-selected', 'false'); button.dataset.resultIndex = String(index);
    const title = document.createElement('span'); title.className = 'result-title'; title.textContent = resultLabel(result);
    const meta = document.createElement('span'); meta.className = 'result-meta';
    const source = sourceById(sourceIdOf(result)); const formula = result?.metadata?.formula || result?.formula;
    meta.textContent = [formula, source?.name || (typeof result?.source === 'string' ? result.source : ''), typeof result.format === 'string' ? result.format.toUpperCase() : ''].filter(Boolean).join(' · ');
    button.append(title, meta);
    button.addEventListener('click', () => void selectResult(result, button));
    el.resultList.append(button);
  });
}

async function runSearch(query = el.query.value) {
  const clean = String(query || '').trim().slice(0, MAX_QUERY);
  if (!clean) { el.searchStatus.textContent = 'Enter a name, formula, or record ID to search.'; el.searchStatus.className = 'search-status'; return; }
  if (!api || typeof api.searchDatabases !== 'function') { el.searchStatus.textContent = 'Live source clients are unavailable. Check the source catalog and try again.'; el.searchStatus.className = 'search-status is-error'; return; }
  searchController?.abort(); searchController = new AbortController(); const controller = searchController;
  setState('searching', `Searching ${selectedSource ? sourceById(selectedSource)?.name || 'selected source' : 'all supported sources'}.`);
  el.searchStatus.textContent = 'Searching supported sources…'; el.searchStatus.className = 'search-status';
  el.cancelSearch.hidden = false; el.resultCount.textContent = '…';
  try {
    const options = { signal: controller.signal, ...(selectedSource ? { sourceIds: [selectedSource] } : {}) };
    const results = await api.searchDatabases(clean, options);
    if (controller.signal.aborted) return;
    if (!Array.isArray(results)) throw new Error('The search client returned an invalid response.');
    renderResults(results);
    const partialErrors = Array.isArray(results.errors) ? results.errors : [];
    const failedSources = partialErrors.slice(0, 3).map(item => `${text(sourceById(item?.source)?.name, text(item?.source, 'Source'))}: ${text(item?.message, text(item?.error, 'search failed'))}`);
    const partialNote = partialErrors.length ? ` ${partialErrors.length} source${partialErrors.length === 1 ? '' : 's'} could not be searched${failedSources.length ? ` (${failedSources.join('; ')}${partialErrors.length > failedSources.length ? '; …' : ''})` : ''}.` : '';
    el.searchStatus.textContent = results.length
      ? `Found ${results.length} record${results.length === 1 ? '' : 's'}.${partialNote}${partialErrors.length ? '' : ' Select one to load its structure.'}`
      : partialErrors.length ? `No matches returned. ${partialNote}` : 'No matches returned by the selected source(s).';
    setState(activeRecord ? 'rendered' : 'ready');
  } catch (error) {
    if (controller.signal.aborted) return;
    el.resultList.replaceChildren(); el.resultCount.textContent = 'ERR';
    const details = Array.isArray(error?.errors) ? error.errors.map(item => messageOf(item)).join('; ') : '';
    el.searchStatus.textContent = `Search failed: ${details || messageOf(error)}`; el.searchStatus.className = 'search-status is-error';
    setState(activeRecord ? 'rendered' : 'error', 'Search failed. The displayed model, if any, is unchanged.');
  } finally { if (searchController === controller) { searchController = null; el.cancelSearch.hidden = true; } }
}

async function selectResult(summary, selectedCard) {
  if (!api || typeof api.loadStructure !== 'function') return;
  loadController?.abort(); loadController = new AbortController(); const controller = loadController;
  const id = summary.id; const sourceId = sourceIdOf(summary);
  if (!id || !sourceId) { el.searchStatus.textContent = 'This result is missing a source or record ID; it cannot be loaded safely.'; el.searchStatus.className = 'search-status is-error'; return; }
  el.overlay.hidden = false; el.overlay.replaceChildren(); const spinner = document.createElement('span'); spinner.className = 'spinner'; spinner.setAttribute('aria-hidden', 'true'); const status = document.createElement('span'); status.textContent = `Loading ${resultLabel(summary)}…`; el.overlay.append(spinner, status);
  setState('loading', `Loading ${resultLabel(summary)}.`); el.exportButton.disabled = true;
  try {
    const loaded = await api.loadStructure(sourceId, id, { signal: controller.signal });
    if (controller.signal.aborted) return;
    const record = normalizeRecord(loaded);
    if (record.source == null) record.source = sourceId;
    showCell = false; el.cellToggle.checked = false;
    setState('rendering'); commitRecord(record);
    for (const item of el.resultList.querySelectorAll('.result-card')) item.setAttribute('aria-selected', String(item === selectedCard));
    el.searchStatus.textContent = `Loaded ${record.title || record.id} from ${displaySource(record)}.`;
  } catch (error) {
    if (controller.signal.aborted) return;
    if (activeRecord) { el.overlay.hidden = true; setState('rendered', `Could not load ${resultLabel(summary)}. The previously selected structure remains displayed.`); }
    else { el.overlay.hidden = false; el.overlay.replaceChildren(); const label = document.createElement('span'); label.textContent = `Could not load this record: ${messageOf(error)}`; el.overlay.append(label); setState('load-error', `Could not load ${resultLabel(summary)}. No substitute was selected.`); }
    el.searchStatus.textContent = `Load failed: ${messageOf(error)}`; el.searchStatus.className = 'search-status is-error';
    el.exportButton.disabled = !activeRecord;
  } finally { if (loadController === controller) loadController = null; }
}

function exportData() {
  if (!activeRecord || typeof activeRecord.data !== 'string') return;
  const meta = metadataOf(activeRecord);
  const bundle = {
    schema: 'crystal-developer.structure-record.v1', id: activeRecord.id ?? null,
    title: activeRecord.title ?? null,
    source: sourceIdOf(activeRecord) || (activeRecord === localRecord ? 'local-demo' : 'local-file'),
    sourceName: displaySource(activeRecord), format: activeRecord.format,
    data: activeRecord.data, metadata: meta,
    sourceUrl: safeHttps(activeRecord.sourceUrl), license: activeRecord.license ?? null,
    retrievedAt: activeRecord.retrievedAt ?? meta.retrievedAt ?? null,
    provenanceNotice: activeRecord === localRecord ? 'Illustrative demonstration; not empirical data.' : 'Provider claims are shown as supplied and have not been independently verified.',
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = `${String(activeRecord.id || 'structure').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100)}.json`;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportOriginal() {
  if (!activeRecord || typeof activeRecord.data !== 'string') return;
  const type = activeRecord.format.toLowerCase();
  const ext = ({ cif: 'cif', mmcif: 'cif', sdf: 'sdf', mol: 'mol', pdb: 'pdb', ent: 'pdb', xyz: 'xyz' })[type];
  if (!ext) return;
  const blob = new Blob([activeRecord.data], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = `${String(activeRecord.id || 'structure').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100)}.${ext}`;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importFile(file) {
  if (!file) return;
  const extensions = { cif: 'cif', mmcif: 'mmcif', sdf: 'sdf', mol: 'mol', pdb: 'pdb', ent: 'ent', xyz: 'xyz' };
  const extension = file.name.split('.').at(-1)?.toLowerCase(); const format = extensions[extension];
  if (!format) { announce('Choose a .cif, .mmcif, .sdf, .mol, .pdb, .ent, or .xyz text file.'); el.searchStatus.textContent = 'Unsupported file type. Choose CIF, SDF, PDB, or XYZ text.'; el.searchStatus.className = 'search-status is-error'; return; }
  if (file.size > MAX_FILE_BYTES) { announce('The selected file exceeds the 2 MiB limit.'); el.searchStatus.textContent = 'File exceeds the 2 MiB viewer limit.'; el.searchStatus.className = 'search-status is-error'; return; }
  const data = await file.text();
  if (new Blob([data]).size > MAX_FILE_BYTES) { el.searchStatus.textContent = 'Decoded file exceeds the 2 MiB viewer limit.'; el.searchStatus.className = 'search-status is-error'; return; }
  if (data.includes('\0')) { el.searchStatus.textContent = 'Binary content is not accepted. Import a plain-text structure file.'; el.searchStatus.className = 'search-status is-error'; return; }
  try {
    const count = countFromText(data, format === 'mmcif' ? 'cif' : format === 'mol' ? 'sdf' : format === 'ent' ? 'pdb' : format);
    if (!count) throw new Error(`No atom records were found in this ${formatLabel(format)} file.`);
    if (count > MAX_ATOMS) throw new Error(`This file declares ${count.toLocaleString()} atoms; the viewer limit is ${MAX_ATOMS.toLocaleString()}.`);
    if (format === 'xyz') {
      const lines = data.trim().split(/\r?\n/);
      if (lines.length < count + 2) throw new Error(`XYZ atom count declares ${count}, but only ${Math.max(0, lines.length - 2)} atom lines were found.`);
      for (const line of lines.slice(2, count + 2)) {
        const fields = line.trim().split(/\s+/);
        if (!/^[A-Z][a-z]?$/u.test(fields[0] || '') || fields.length < 4 || fields.slice(1, 4).some(value => !Number.isFinite(Number(value)))) throw new Error('XYZ atom records must contain an element and three finite coordinates.');
      }
    }
    const record = normalizeRecord({ id: `local-file-${file.name}`, source: 'Local file', title: file.name, format, data,
      license: 'User-provided file · terms not assessed', sourceUrl: null,
      metadata: { atomCount: count || undefined, description: `Imported locally as inert ${formatLabel(format)} text. Source, license, and geometry claims were not independently verified.`, geometryUnits: format === 'xyz' ? 'angstrom' : undefined } });
    showCell = false; el.cellToggle.checked = false;
    setState('rendering'); commitRecord(record); el.searchStatus.textContent = 'Imported local text. Source and license are not verified.';
    announce(`Imported ${file.name}, ${currentAtomCount} atoms.`);
  } catch (error) {
    const message = `File could not be rendered: ${messageOf(error)}`;
    el.searchStatus.textContent = message; el.searchStatus.className = 'search-status is-error'; announce(message);
    setState(activeRecord ? 'rendered' : 'load-error', message);
  }
}

function updateTestingHook() {
  globalThis.__dataViewerState = Object.freeze({ status: state, selectedSource: activeSourceId(activeRecord), searchSource: selectedSource, format: activeRecord?.format || null, atomCount: currentAtomCount, sourceName: activeRecord ? displaySource(activeRecord) : null });
}

async function initializeClients() {
  try {
    api = await import('./clients/index.mjs');
    const implemented = Array.isArray(api.sources) ? api.sources : [];
    let catalogue = [];
    try {
      const response = await fetch('./sources.json', { cache: 'no-store' });
      if (response.ok) catalogue = (await response.json()).families || [];
    } catch { /* catalogue metadata is optional; the client registry remains authoritative */ }
    sources = implemented.map(source => ({ ...(catalogue.find(item => item.id === source.id) || {}), ...source }));
    for (const entry of catalogue) if (!sources.some(source => source.id === entry.id)) sources.push({
      id: entry.id, name: entry.name, family: entry.kind, supported: entry.status === 'implemented',
      noKey: /not required/i.test(entry.apiKey) || /no documented public.*key/i.test(entry.apiKey),
      description: entry.limitations, docs: entry.docs?.split('; ')[0], endpoint: entry.endpoint,
      access: entry.apiKey, license: entry.terms, browser: entry.browserAccess, limits: entry.limitations,
      status: entry.status === 'implemented' ? 'Client implemented; browser CORS / service availability may vary.' : 'Not implemented · informational catalogue entry only',
      limitations: entry.limitations,
    });
    renderSources();
  } catch (error) {
    sources = []; renderSources(); el.searchStatus.textContent = `Source catalogue unavailable: ${messageOf(error)}`; el.searchStatus.className = 'search-status is-error';
  }
}

el.searchForm.addEventListener('submit', event => { event.preventDefault(); void runSearch(); });
el.cancelSearch.addEventListener('click', () => { searchController?.abort(); searchController = null; el.cancelSearch.hidden = true; el.searchStatus.textContent = 'Search cancelled.'; setState(activeRecord ? 'rendered' : 'ready'); });
el.importButton.addEventListener('click', () => el.fileInput.click());
el.fileInput.addEventListener('change', event => { const file = event.currentTarget.files?.[0]; void importFile(file); event.currentTarget.value = ''; });
el.exportButton.addEventListener('click', exportData);
el.exportOriginalButton.addEventListener('click', exportOriginal);
el.resetButton.addEventListener('click', () => { if (!viewer) return; viewer.zoomTo(); viewer.render(); announce('Camera view reset.'); });
el.host.addEventListener('keydown', event => {
  if (!viewer) return;
  const axis = ({ ArrowLeft: 'y', ArrowRight: 'y', ArrowUp: 'x', ArrowDown: 'x' })[event.key];
  if (!axis) return;
  event.preventDefault();
  viewer.rotate(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -10 : 10, axis);
  viewer.render();
});
el.cellToggle.addEventListener('change', () => { showCell = el.cellToggle.checked; if (activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch (error) { setState('error', messageOf(error)); } } });
document.querySelectorAll('[data-representation]').forEach(button => button.addEventListener('click', () => {
  representation = button.dataset.representation;
  document.querySelectorAll('[data-representation]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  if (activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch (error) { setState('error', messageOf(error)); } }
}));

globalThis.__dataViewer = Object.freeze({
  getState: () => globalThis.__dataViewerState,
  search: query => runSearch(query),
  loadResult: index => { const card = el.resultList.querySelector(`[data-result-index="${Number(index)}"]`); return card?.click(); },
  loadRecord: record => {
    const safe = normalizeRecord(record);
    showCell = false; el.cellToggle.checked = false;
    setState('rendering'); commitRecord(safe); return globalThis.__dataViewerState;
  },
  selectSource: id => { selectedSource = id || null; renderSources(); },
  cancelSearch: () => { searchController?.abort(); searchController = null; el.cancelSearch.hidden = true; el.searchStatus.textContent = 'Search cancelled.'; setState(activeRecord ? 'rendered' : 'ready'); },
  loadLocalFixture: () => loadLocalExample(),
});
updateTestingHook();
void initializeClients();
try { await prepareLocalExample(); makeViewer(); commitRecord(localRecord); }
catch (error) {
  el.overlay.replaceChildren(); el.overlay.hidden = false; const message = document.createElement('span'); message.textContent = `Viewer initialization failed: ${messageOf(error)}`; el.overlay.append(message);
  el.caption.textContent = 'The local demonstration remains a plain-text fixture but could not be rendered.';
  activeRecord = localRecord.data ? localRecord : null;
  if (activeRecord) updateProvenance(localRecord);
  currentAtomCount = 0; el.atomCount.textContent = '—';
  el.exportButton.disabled = !activeRecord; el.exportOriginalButton.disabled = !activeRecord;
  setState('error', messageOf(error));
}
globalThis.addEventListener('pagehide', () => { searchController?.abort(); loadController?.abort(); resizeObserver?.disconnect(); viewer?.clear(); }, { once: true });
