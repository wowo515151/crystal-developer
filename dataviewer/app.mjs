const MAX_QUERY = 180;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ATOMS = 25_000;
import { loadOrbitalField, loadOrbitalLibrary } from './orbitals/library.mjs';
import { decodeVolumeFile, singleFieldCube, VOLUME_LIMITS } from './orbitals/volume.mjs';
const $ = (id) => document.getElementById(id);
const el = {
  query: $('query'), searchForm: $('search-form'), sourceList: $('source-list'), sourceCount: $('source-count'),
  resultList: $('result-list'), resultCount: $('result-count'), searchStatus: $('search-status'), cancelSearch: $('cancel-search'),
  title: $('model-title'), summary: $('model-summary'), origin: $('record-origin'), format: $('record-format'),
  host: $('viewer-host'), overlay: $('viewer-overlay'), renderState: $('render-state'), caption: $('viewer-caption-text'), supercellToggle: $('supercell-toggle'),
  atomCount: $('atom-count'), formatReadout: $('format-readout'), importButton: $('import-button'), fileInput: $('file-input'),
  exportButton: $('export-button'), exportOriginalButton: $('export-original-button'), resetButton: $('reset-button'), cellToggle: $('cell-toggle'), cellNote: $('cell-note'),
  detailTitle: $('detail-title'), detailFormat: $('detail-format'), detailAtoms: $('detail-atoms'), detailIdRow: $('detail-id-row'),
  detailId: $('detail-id'), detailFormulaRow: $('detail-formula-row'), detailFormula: $('detail-formula'),
  sourceAvatar: $('source-avatar'), detailSource: $('detail-source'), detailLicense: $('detail-license'),
  detailDescription: $('detail-description'), sourceLink: $('source-link'), docsLine: $('docs-line'), announcement: $('announcement'),
  searchMode: $('search-mode'), relatedSection: $('related-results-section'), relatedResults: $('related-result-list'),
  orbitalStatus: $('orbital-library-status'), orbitalDataset: $('orbital-dataset'), orbitalField: $('orbital-field'), orbitalMode: $('orbital-mode'),
  orbitalIsovalue: $('orbital-isovalue'), orbitalIsovalueReadout: $('orbital-isovalue-readout'), orbitalOpacity: $('orbital-opacity'),
  orbitalOpacityReadout: $('orbital-opacity-readout'), orbitalShowAtoms: $('orbital-show-atoms'), orbitalLoad: $('orbital-load'),
  orbitalImport: $('orbital-import'), orbitalFileInput: $('orbital-file-input'), orbitalExport: $('orbital-export'), orbitalClear: $('orbital-clear'),
  orbitalMessage: $('orbital-message'), orbitalLegend: $('orbital-legend'), orbitalLegendSwatches: $('orbital-legend-swatches'),
  orbitalProvenance: $('orbital-provenance'), orbitalCloudNote: $('orbital-cloud-note'),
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
let showSupercell = false;
let periodicReplicaCount = 1;
let recordCaption = '';
let recordSummary = '';
let state = 'starting';
let currentAtomCount = 0;
let loadedSourceId = 'local-demo';
let orbitalManifest = null;
let activeOrbitalDataset = null;
let activeOrbitalField = null;
let activeVolume = null;
let activeVolumeShapes = [];
let volumeSurfaceCount = 0;
let importedDatasetIndex = 0;
let importedVolume = false;
let orbitalLoadGeneration = 0;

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
  activeVolumeShapes = [];
  volumeSurfaceCount = 0;
}

function fieldSlice(volume, datasetIndex = 0, probability = false) {
  const grid = volume.grid;
  if (grid.valueCount > 1_000_000 || grid.voxelCount > 300_000) throw new Error('This grid exceeds the 300,000 voxel interactive mesh limit. Use a coarser source grid.');
  const datasetCount = grid.datasetCount || 1;
  if (!Number.isSafeInteger(datasetIndex) || datasetIndex < 0 || datasetIndex >= datasetCount) throw new Error('Volume dataset index is out of range.');
  const values = new Float32Array(grid.voxelCount);
  for (let i = 0; i < grid.voxelCount; i++) {
    const amplitude = grid.values[i * datasetCount + datasetIndex];
    values[i] = probability ? amplitude * amplitude : amplitude;
  }
  return values;
}

function volumeUnits() {
  if (importedVolume) return 'units not supplied';
  const sourceUnits = text(activeOrbitalField?.units, 'units not supplied');
  if (el.orbitalMode.value !== 'probability') return sourceUnits;
  if (sourceUnits === 'bohr^(-3/2)' || sourceUnits === 'bohr^-3/2') return 'bohr^-3';
  if (sourceUnits === 'angstrom^-3/2') return 'angstrom^-3';
  return `(${sourceUnits})²`;
}

function fieldVolumeText(values, mode) {
  if (!activeVolume) throw new Error('Load a volume field first.');
  if (activeVolume.format === 'cube') return singleFieldCube(activeVolume.text, activeVolume.grid, values, importedVolume ? importedDatasetIndex : 0);
  if (mode === 'probability') throw new Error('Probability mode needs an orbital amplitude CUBE field.');
  return activeVolume.text;
}

function volumeRange(values) {
  let min = Infinity, max = -Infinity;
  for (const value of values) { if (value < min) min = value; if (value > max) max = value; }
  return { min, max };
}

function cloudTransferFunction(range, threshold, opacity, signed) {
  if (!(range.max > range.min)) throw new Error('This constant field has no visible volumetric range.');
  const clamp = value => Math.max(range.min, Math.min(range.max, value));
  const ramp = Math.min(threshold * 0.02, Math.max(Number.EPSILON, (range.max - range.min) * 0.01));
  const deadband = Math.max(0, threshold - ramp);
  const values = signed ? [range.min, -threshold, -deadband, 0, deadband, threshold, range.max] : [range.min, deadband, threshold, range.max];
  const points = [];
  for (const raw of values) {
    const value = clamp(raw);
    const color = signed ? (value < 0 ? '#e78a62' : value > 0 ? '#57b9df' : '#c4d5e0') : '#57b9df';
    const magnitude = signed ? Math.abs(value) : value;
    const feather = ramp > 0 ? Math.max(0, Math.min(1, (magnitude - deadband) / ramp)) : Number(magnitude >= threshold);
    const point = { value, color, opacity: opacity * feather };
    const existing = points.find(item => Math.abs(item.value - value) <= Number.EPSILON * Math.max(1, Math.abs(value)));
    if (existing) { existing.color = color; existing.opacity = Math.max(existing.opacity, point.opacity); }
    else points.push(point);
  }
  points.sort((a, b) => a.value - b.value);
  if (points.length < 2 || points[0].value === points.at(-1).value) throw new Error('This field has no cloud-renderable value interval.');
  return points;
}

function renderActiveVolume() {
  if (!activeVolume || !viewer) return;
  if (!globalThis.$3Dmol?.VolumeData || typeof viewer.addIsosurface !== 'function') throw new Error('The pinned renderer does not expose volumetric isosurfaces.');
  const mode = el.orbitalMode.value;
  const isOrbital = activeOrbitalField?.quantity === 'orbital';
  if (mode === 'probability' && !isOrbital) throw new Error('Probability mode is defined only for orbital amplitude fields.');
  if (mode === 'density' && isOrbital && !importedVolume) throw new Error('An orbital amplitude cannot be displayed as occupied electron density.');
  const values = fieldSlice(activeVolume, importedVolume ? importedDatasetIndex : 0, mode === 'probability');
  const range = volumeRange(values);
  const volumeData = new globalThis.$3Dmol.VolumeData(fieldVolumeText(values, mode), activeVolume.format);
  const opacity = Number(el.orbitalOpacity.value);
  const threshold = Number(el.orbitalIsovalue.value);
  activeVolumeShapes = [];
  volumeSurfaceCount = 0;
  if (mode === 'cloud') {
    if (typeof viewer.addVolumetricRender !== 'function') throw new Error('Volumetric cloud rendering is unavailable in the pinned 3Dmol build; use a surface mode.');
    const signedField = activeOrbitalField?.quantity === 'orbital' || (importedVolume && range.min < 0 && range.max > 0);
    const transferfn = cloudTransferFunction(range, threshold, opacity, signedField);
    const cloud = viewer.addVolumetricRender(volumeData, { transferfn, subsamples: 4 });
    if (cloud) activeVolumeShapes.push(cloud);
  } else if (mode === 'phase' && (isOrbital || importedVolume)) {
    const positive = viewer.addIsosurface(volumeData, { isoval: threshold, color: '#57b9df', opacity, alpha: opacity, smoothness: 6 });
    const negative = viewer.addIsosurface(volumeData, { isoval: -threshold, color: '#e78a62', opacity, alpha: opacity, smoothness: 6 });
    if (positive) activeVolumeShapes.push(positive);
    if (negative) activeVolumeShapes.push(negative);
    volumeSurfaceCount = 2;
  } else {
    const surface = viewer.addIsosurface(volumeData, { isoval: threshold, color: '#73c8ad', opacity, alpha: opacity, smoothness: 6 });
    if (surface) activeVolumeShapes.push(surface);
    volumeSurfaceCount = 1;
  }
  viewer.render();
  updateTestingHook();
}

function refreshActiveVolume() {
  if (!viewer || !activeVolume) return;
  try {
    if (activeVolumeShapes.length && typeof viewer.removeShape === 'function') {
      for (const shape of activeVolumeShapes) viewer.removeShape(shape);
    } else if (activeVolumeShapes.length && typeof viewer.removeAllShapes === 'function') {
      viewer.removeAllShapes();
      if (showCell) drawCell();
    }
    activeVolumeShapes = [];
    renderActiveVolume();
    el.orbitalMessage.textContent = `Rendered ${volumeSurfaceCount ? `${volumeSurfaceCount} isosurfaces` : 'volumetric cloud'} at ${Number(el.orbitalIsovalue.value).toPrecision(4)} ${volumeUnits()}.`;
    el.orbitalMessage.classList.remove('is-error');
  } catch (error) {
    el.orbitalMessage.textContent = messageOf(error);
    el.orbitalMessage.classList.add('is-error');
  }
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

function periodicXYZInfo(record) {
  const meta = metadataOf(record); const vectors = meta.latticeVectors;
  if (String(record?.format || '').toLowerCase() !== 'xyz' || !Array.isArray(vectors) || vectors.length !== 3 || !vectors.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))) return null;
  if (!/angstrom/i.test(String(meta.coordinateUnits || meta.geometryUnits || ''))) return null;
  const count = countFromText(record.data, 'xyz');
  if (!count || count * 8 > MAX_ATOMS) return null;
  return { vectors, count };
}

function expandXYZCell(record) {
  const periodic = periodicXYZInfo(record);
  if (!periodic) throw new Error('A bounded XYZ structure with angstrom lattice vectors is required for 2×2×2 repetition.');
  const [a, b, c] = periodic.vectors;
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u, v) => u.reduce((sum, value, i) => sum + value * v[i], 0);
  const bc = cross(b, c), ca = cross(c, a), ab = cross(a, b), determinant = dot(a, bc);
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-8) throw new Error('The lattice vectors do not define a finite periodic cell.');
  const lines = record.data.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  const atoms = [];
  for (const line of lines.slice(2, periodic.count + 2)) {
    const fields = line.trim().split(/\s+/);
    if (!/^[A-Z][a-z]?$/u.test(fields[0] || '') || fields.length < 4) throw new Error('XYZ periodic sites must contain an element and three coordinates.');
    const point = fields.slice(1, 4).map(Number);
    if (point.some(value => !Number.isFinite(value))) throw new Error('XYZ periodic coordinates must be finite.');
    const fractional = [dot(point, bc) / determinant, dot(point, ca) / determinant, dot(point, ab) / determinant].map(value => ((value % 1) + 1) % 1);
    atoms.push({ element: fields[0], fractional });
  }
  const replicated = [];
  const seen = new Set();
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) for (const atom of atoms) {
    const key = `${atom.element}:${atom.fractional.map(value => value.toFixed(6)).join(',')}:${i},${j},${k}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const f = atom.fractional.map((value, axis) => value + [i, j, k][axis]);
    const point = [0, 1, 2].map(axis => f[0] * a[axis] + f[1] * b[axis] + f[2] * c[axis]);
    replicated.push(`${atom.element} ${point.map(value => value.toFixed(6)).join(' ')}`);
  }
  if (replicated.length > MAX_ATOMS) throw new Error('The 2×2×2 periodic view exceeds the rendered atom limit.');
  periodicReplicaCount = replicated.length;
  return `${replicated.length}\n2×2×2 periodic supercell expanded from ${periodic.count} source sites.\n${replicated.join('\n')}\n`;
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
  const modelText = showSupercell ? expandXYZCell(record) : record.data;
  periodicReplicaCount = showSupercell ? periodicReplicaCount : periodicXYZInfo(record)?.count || 1;
  viewer.addModel(modelText, normalizedFormat, normalizedFormat === 'cif' ? { doAssembly: false } : {});
  const atoms = viewer.selectedAtoms({});
  if (!atoms.length) { detachModels(); currentAtomCount = 0; el.atomCount.textContent = '0'; el.detailAtoms.textContent = '0'; throw new Error('The structure contains no atoms the viewer can read. Original data remain available for export.'); }
  if (atoms.length > MAX_ATOMS) { detachModels(); currentAtomCount = 0; el.atomCount.textContent = '0'; el.detailAtoms.textContent = '0'; throw new Error(`This structure expands to ${atoms.length.toLocaleString()} atoms; the viewer limit is ${MAX_ATOMS.toLocaleString()}. Original data remain available for export.`); }
  const meta = metadataOf(record);
  const expected = Number(meta.atomCount ?? meta.siteCount);
  if (Number.isFinite(expected) && expected > 0 && expected !== atoms.length) {
    // Providers can count asymmetric sites while a parser expands a model; show the rendered count and preserve the provider count in metadata.
  }
  currentAtomCount = atoms.length;
  viewer.setStyle({}, el.orbitalShowAtoms.checked ? representationStyle(representation) : {});
  if (showCell) drawCell();
  if (activeVolume) renderActiveVolume();
  if (fit) viewer.zoomTo();
  viewer.render();
  el.overlay.hidden = true;
  el.atomCount.textContent = atoms.length.toLocaleString();
  el.detailAtoms.textContent = atoms.length.toLocaleString();
  el.formatReadout.textContent = `${formatLabel(normalizedFormat)} format`;
  if (showSupercell) {
    const sourceSites = periodicXYZInfo(record)?.count || 0;
    el.summary.textContent = `${sourceSites} source sites · 2×2×2 periodic supercell · ${atoms.length} rendered atoms`;
    el.caption.textContent = `${recordCaption} Displayed as a 2×2×2 periodic repeat (${sourceSites} source sites, ${atoms.length} rendered atoms); the outline marks the original unit cell.`;
  } else { el.summary.textContent = recordSummary; el.caption.textContent = recordCaption; }
  setState('rendered', `${atoms.length} atoms rendered from ${displaySource(record)}.`);
  updateTestingHook();
}

function commitRecord(record) {
  const previous = activeRecord;
  const previousSourceId = activeSourceId(previous) || loadedSourceId;
  const previousSupercell = showSupercell;
  activeRecord = record;
  loadedSourceId = activeSourceId(record) || loadedSourceId;
  const periodic = periodicXYZInfo(record);
  showSupercell = Boolean(periodic && !activeVolume);
  showCell = Boolean(periodic);
  el.cellToggle.checked = showCell;
  el.cellToggle.disabled = !periodic && !metadataOf(record).latticeVectors;
  periodicReplicaCount = periodic ? periodic.count * (showSupercell ? 8 : 1) : 1;
  el.supercellToggle.disabled = !periodic || Boolean(activeVolume);
  el.supercellToggle.checked = showSupercell;
  updateProvenance(record);
  try {
    renderRecord(record);
  } catch (error) {
    activeRecord = previous;
    loadedSourceId = previousSourceId;
    showSupercell = previousSupercell;
    showCell = Boolean(metadataOf(previous).latticeVectors);
    el.cellToggle.checked = showCell;
    el.supercellToggle.disabled = !periodicXYZInfo(previous);
    el.supercellToggle.checked = showSupercell;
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
  recordSummary = el.summary.textContent;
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
  recordCaption = el.caption.textContent;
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
  clearActiveVolume();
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

function renderResultCards(results, container, related = false) {
  container.replaceChildren();
  if (!Array.isArray(results) || !results.length) return;
  results.forEach((result, index) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'result-card'; button.role = 'option';
    button.setAttribute('aria-selected', 'false'); button.dataset.resultIndex = String(index);
    const title = document.createElement('span'); title.className = 'result-title'; title.textContent = resultLabel(result);
    const meta = document.createElement('span'); meta.className = 'result-meta';
    const source = sourceById(sourceIdOf(result)); const formula = result?.metadata?.formula || result?.formula;
    meta.textContent = [formula, source?.name || (typeof result?.source === 'string' ? result.source : ''), typeof result.format === 'string' ? result.format.toUpperCase() : ''].filter(Boolean).join(' · ');
    button.append(title, meta);
    if (related) { button.title = 'Related full-text mention; not verified as an exact chemical identity match.'; button.dataset.matchType = 'related'; }
    button.addEventListener('click', () => void selectResult(result, button));
    container.append(button);
  });
}

function renderResults(results) {
  const related = Array.isArray(results.relatedResults) ? results.relatedResults : [];
  renderResultCards(results, el.resultList);
  el.resultCount.textContent = String(results.length).padStart(2, '0');
  el.relatedSection.hidden = !(el.searchMode.value === 'broad' && related.length);
  renderResultCards(related, el.relatedResults, true);
  if (!results.length) {
    const empty = document.createElement('div'); empty.className = 'no-results'; empty.textContent = related.length && el.searchMode.value === 'broad' ? 'No exact identity matches. Related mentions appear separately below.' : 'No structures matched this query. Try a formula, common name, or provider record ID.'; el.resultList.append(empty); return;
  }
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
    const broadText = el.searchMode.value === 'broad';
    const options = { signal: controller.signal, broadText, ...(selectedSource ? { sourceIds: [selectedSource] } : {}) };
    const results = await api.searchDatabases(clean, options);
    if (controller.signal.aborted) return;
    if (!Array.isArray(results)) throw new Error('The search client returned an invalid response.');
    renderResults(results);
    const partialErrors = Array.isArray(results.errors) ? results.errors : [];
    const failedSources = partialErrors.slice(0, 3).map(item => `${text(sourceById(item?.source)?.name, text(item?.source, 'Source'))}: ${text(item?.message, text(item?.error, 'search failed'))}`);
    const partialNote = partialErrors.length ? ` ${partialErrors.length} source${partialErrors.length === 1 ? '' : 's'} could not be searched${failedSources.length ? ` (${failedSources.join('; ')}${partialErrors.length > failedSources.length ? '; …' : ''})` : ''}.` : '';
    const relatedCount = Array.isArray(results.relatedResults) ? results.relatedResults.length : 0;
    el.searchStatus.textContent = results.length
      ? `Found ${results.length} exact record${results.length === 1 ? '' : 's'}.${relatedCount ? ` Also found ${relatedCount} related full-text mention${relatedCount === 1 ? '' : 's'}, listed separately.` : ''}${partialNote}${partialErrors.length ? '' : ' Select an exact result to load its structure.'}`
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
    if (summary.matchType === 'exact' && String(record.id) === String(summary.id) && sourceIdOf(record) === sourceId) record.title = resultLabel(summary);
    clearActiveVolume();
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
    displayGeometry: showSupercell ? { sourceSites: periodicXYZInfo(activeRecord)?.count ?? null, repeatedCells: [2, 2, 2], renderedAtoms: currentAtomCount, originalUnitCellOutlined: showCell } : { repeatedCells: [1, 1, 1], renderedAtoms: currentAtomCount },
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
    clearActiveVolume();
    showCell = false; el.cellToggle.checked = false;
    setState('rendering'); commitRecord(record); el.searchStatus.textContent = 'Imported local text. Source and license are not verified.';
    announce(`Imported ${file.name}, ${currentAtomCount} atoms.`);
  } catch (error) {
    const message = `File could not be rendered: ${messageOf(error)}`;
    el.searchStatus.textContent = message; el.searchStatus.className = 'search-status is-error'; announce(message);
    setState(activeRecord ? 'rendered' : 'load-error', message);
  }
}

function selectedOrbitalDataset() {
  return orbitalManifest?.datasets?.find(dataset => dataset.id === el.orbitalDataset.value) || null;
}

function selectedOrbitalField(dataset = selectedOrbitalDataset()) {
  return dataset?.fields?.find(field => field.id === el.orbitalField.value) || null;
}

function setOrbitalModeAvailability(field, imported = false) {
  const isOrbital = field?.quantity === 'orbital';
  const isDensity = field?.quantity === 'electron-density' || field?.quantity === 'valence-electron-density';
  for (const option of el.orbitalMode.options) {
    if (option.value === 'phase') { option.disabled = !isOrbital && !imported; option.textContent = imported ? 'Signed scalar · ± surface colors' : 'Signed orbital amplitude · phase colors'; }
    if (option.value === 'probability') { option.disabled = !isOrbital; option.textContent = 'Orbital probability |ψ|²'; }
    if (option.value === 'density') { option.disabled = !isDensity && !imported; option.textContent = imported ? 'Positive imported scalar · no density claim' : 'Electron density · positive'; }
    if (option.value === 'cloud') option.disabled = !viewer || typeof viewer.addVolumetricRender !== 'function';
  }
  const valid = Array.from(el.orbitalMode.options).find(option => option.value === el.orbitalMode.value && !option.disabled);
  if (!valid) el.orbitalMode.value = isDensity ? 'density' : 'phase';
  el.orbitalCloudNote.hidden = el.orbitalMode.value !== 'cloud';
}

function populateOrbitalFields(dataset) {
  el.orbitalField.replaceChildren();
  if (!dataset) {
    const option = document.createElement('option'); option.value = ''; option.textContent = 'Choose a calculation'; el.orbitalField.append(option); el.orbitalField.disabled = true; el.orbitalLoad.disabled = true; return;
  }
  for (const field of dataset.fields) {
    const option = document.createElement('option'); option.value = field.id;
    const identity = field.quantity === 'orbital' ? `${field.label} · ${field.occupation ?? 'occupation not supplied'} e⁻ · ${field.spin || 'spin not supplied'} spin · ${field.energyEV ?? 'energy not supplied'} eV`
      : `${field.label} · ${field.quantity} · ${field.units || 'units not supplied'}`;
    option.textContent = identity; el.orbitalField.append(option);
  }
  el.orbitalField.disabled = !dataset.fields.length;
  const field = selectedOrbitalField(dataset);
  el.orbitalLoad.disabled = !field;
  setOrbitalModeAvailability(field);
  if (field?.defaultIsovalue > 0) setOrbitalIsovalue(field.defaultIsovalue, field.units);
}

function setOrbitalIsovalue(value, units = '') {
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) return;
  const number = Number(value);
  const precision = Math.min(8, Math.max(3, -Math.floor(Math.log10(number)) + 1));
  el.orbitalIsovalue.min = String(number / 100);
  el.orbitalIsovalue.max = String(number * 6);
  el.orbitalIsovalue.step = String(number / 100);
  el.orbitalIsovalue.value = String(number);
  el.orbitalIsovalue.disabled = false;
  el.orbitalIsovalueReadout.textContent = `${number.toPrecision(precision)}${units ? ` ${units}` : ''}`;
}

function assertFieldGeometryMatches(geometry, grid) {
  if (!grid.atoms?.length) return;
  const lines = geometry.data.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  const count = Number(lines[0]);
  if (!Number.isSafeInteger(count) || count !== grid.atoms.length) throw new Error('Volume atom block does not match its calculation geometry atom count.');
  const symbols = ['','H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  for (let index = 0; index < count; index++) {
    const fields = lines[index + 2]?.trim().split(/\s+/) || [];
    const expected = grid.atoms[index];
    const coordinates = fields.slice(1, 4).map(Number);
    if (fields[0] !== symbols[expected.atomicNumber] || coordinates.length !== 3 || coordinates.some((value, axis) => !Number.isFinite(value) || Math.abs(value - expected.position[axis]) > 0.02)) throw new Error(`Volume atom ${index + 1} does not match the calculation geometry.`);
  }
}

function updateOrbitalProvenance(dataset, field, { imported = false } = {}) {
  el.orbitalLegend.hidden = false;
  const orbital = field?.quantity === 'orbital';
  el.orbitalLegendSwatches.hidden = !((orbital || imported) && el.orbitalMode.value === 'phase');
  if (el.orbitalMode.value === 'phase' && el.orbitalLegendSwatches.childNodes.length >= 4) {
    el.orbitalLegendSwatches.childNodes[1].textContent = imported ? ' positive scalar' : ' positive phase';
    el.orbitalLegendSwatches.childNodes[3].textContent = imported ? ' negative scalar' : ' negative phase';
  }
  const sourceGeometry = dataset?.calculation?.sourceGeometry || {};
  const references = Array.isArray(dataset?.references) ? dataset.references.filter(value => typeof value === 'string' && value.trim()) : [];
  const source = dataset ? [sourceGeometry.provider, sourceGeometry.id, dataset.geometryLicense, dataset.provenance, references.join(', ')].filter(value => typeof value === 'string' && value.trim()).join(' · ')
    : imported ? 'User-supplied local volume · provenance not assessed' : 'Original calculation output';
  const quantityLabel = el.orbitalMode.value === 'probability' ? 'orbital probability |ψ|²' : field?.quantity || (imported ? 'user-imported scalar field' : 'scalar field');
  const orbitalDetails = field?.quantity === 'orbital' ? [field.orbitalIndex != null && `MO ${field.orbitalIndex}`, field.energyEV != null && `${field.energyEV} eV`, field.occupation != null && `occupation ${field.occupation}`, field.spin && `${field.spin} spin`].filter(Boolean).join(' · ') : '';
  el.orbitalProvenance.textContent = `${imported ? 'Local import' : `${dataset?.name || dataset?.id} · ${dataset?.method || 'method not supplied'} / ${dataset?.basis || 'basis not supplied'}`} · ${quantityLabel} · ${volumeUnits()}${orbitalDetails ? ` · ${orbitalDetails}` : ''}${source ? ` · ${source}` : ''}`;
}

async function loadSelectedOrbital() {
  const dataset = selectedOrbitalDataset(); const field = selectedOrbitalField(dataset);
  if (!dataset || !field) return;
  const generation = ++orbitalLoadGeneration;
  const previous = { dataset: activeOrbitalDataset, field: activeOrbitalField, volume: activeVolume, imported: importedVolume };
  let renderAttempted = false;
  el.orbitalLoad.disabled = true; el.orbitalMessage.textContent = 'Verifying and loading the calculation field…'; el.orbitalMessage.classList.remove('is-error');
  try {
    const geometryText = dataset.geometry.data;
    if (dataset.geometry.sha256) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(geometryText));
      const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (hash.toLowerCase() !== String(dataset.geometry.sha256).toLowerCase()) throw new Error('Calculation geometry integrity check failed.');
    }
    const loaded = await loadOrbitalField(dataset, field);
    if (generation !== orbitalLoadGeneration || selectedOrbitalDataset()?.id !== dataset.id || selectedOrbitalField()?.id !== field.id) throw new Error('Calculation or field selection changed while the volume was loading.');
    if (loaded.grid.voxelCount > 300_000) throw new Error('This field exceeds the 300,000 voxel interactive surface limit.');
    assertFieldGeometryMatches(dataset.geometry, loaded.grid);
    const count = countFromText(geometryText, 'xyz');
    if (!count || count > MAX_ATOMS) throw new Error('Calculation geometry has an unsupported atom count.');
    const sourceGeometry = dataset.calculation?.sourceGeometry || {};
    const references = Array.isArray(dataset.references) ? dataset.references.filter(value => typeof value === 'string') : [];
    const provenance = text(dataset.provenance, 'Original calculation provenance not supplied.');
    const description = `${provenance} New ${dataset.method || 'quantum chemistry'} calculation with ${dataset.basis || 'basis not supplied'}; charge ${dataset.charge ?? 'not supplied'}, multiplicity ${dataset.multiplicity ?? 'not supplied'}, ${dataset.calculation?.electrons ?? 'electron count not supplied'} electrons; ${dataset.calculation?.converged ? 'converged' : 'convergence not reported'}. This is a calculated reference field, not a measurement or a database-retrieved wavefunction.`;
    const record = normalizeRecord({ id: `calculation-${dataset.id}`, source: 'Local calculation', title: `${dataset.name || dataset.id} · calculated geometry`, format: 'xyz', data: geometryText,
      license: text(dataset.geometryLicense, text(dataset.dataLicense, text(orbitalManifest?.dataLicense, 'Calculation output · input-data rights and redistribution terms are recorded with the source'))), sourceUrl: safeHttps(sourceGeometry.url),
      metadata: { formula: dataset.formula, atomCount: count, geometryType: 'calculated isolated-molecule geometry', geometryUnits: dataset.geometry.units,
        ...(Array.isArray(dataset.geometry.latticeVectorsAngstrom) ? { latticeVectors: dataset.geometry.latticeVectorsAngstrom, coordinateUnits: 'angstrom', geometryType: 'calculated periodic crystal geometry' } : {}),
        description, provenance: [provenance, sourceGeometry.provider, sourceGeometry.id, sourceGeometry.url, dataset.geometryLicense, dataset.dataLicense || orbitalManifest?.dataLicense, references.join(', '), dataset.calculation?.software && `${dataset.calculation.software} ${dataset.calculation.version || ''}`, dataset.method, dataset.basis, dataset.calculation?.energyHartree != null && `${dataset.calculation.energyHartree} Hartree`, dataset.calculation?.converged ? 'SCF converged' : 'convergence not reported'].filter(Boolean).join(' · '),
        geometryLicense: dataset.geometryLicense || null, dataLicense: dataset.dataLicense || orbitalManifest?.dataLicense || null, references,
        quantity: field.quantity, fieldId: field.id, orbitalIndex: field.orbitalIndex, occupation: field.occupation, spin: field.spin, energyEV: field.energyEV, fieldUnits: field.units } });
    activeOrbitalDataset = dataset; activeOrbitalField = field; activeVolume = loaded; importedVolume = false; importedDatasetIndex = 0;
    showCell = Boolean(dataset.geometry.latticeVectorsAngstrom); el.cellToggle.checked = showCell;
    setOrbitalModeAvailability(field);
    updateOrbitalProvenance(dataset, field);
    el.orbitalIsovalue.disabled = false; el.orbitalOpacity.disabled = false;
    setState('rendering'); renderAttempted = true; commitRecord(record);
    el.orbitalExport.disabled = false; el.orbitalClear.disabled = false;
    el.orbitalMessage.textContent = `${field.label} loaded on the matching ${dataset.geometry.units} calculation geometry. Grid: ${loaded.grid.dimensions.join(' × ')} voxels.`;
    announce(`Loaded ${field.label} for ${dataset.name || dataset.id}; the displayed geometry is from the same calculation.`);
  } catch (error) {
    if (generation !== orbitalLoadGeneration) return;
    activeVolume = previous.volume; activeOrbitalDataset = previous.dataset; activeOrbitalField = previous.field; importedVolume = previous.imported;
    if (renderAttempted && activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch { /* Keep the selected calculation model if field recovery fails. */ } }
    el.orbitalMessage.textContent = messageOf(error); el.orbitalMessage.classList.add('is-error');
  } finally { if (generation === orbitalLoadGeneration) el.orbitalLoad.disabled = false; }
}

function geometryFromCube(grid) {
  if (!grid.atoms.length) return null;
  const symbols = ['','H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  return `${grid.atoms.length}\nImported from CUBE volumetric atom block; coordinates converted to angstrom.\n${grid.atoms.map(atom => `${symbols[atom.atomicNumber] || `E${atom.atomicNumber}`} ${atom.position.map(value => value.toFixed(8)).join(' ')}`).join('\n')}\n`;
}

async function importVolumeFile(file) {
  if (!file) return;
  el.orbitalMessage.textContent = 'Parsing local volume with byte, grid and value limits…'; el.orbitalMessage.classList.remove('is-error');
  try {
    if (file.size > VOLUME_LIMITS.maxTextBytes) throw new Error('Compressed volume exceeds the 32 MiB limit.');
    const loaded = await decodeVolumeFile(file);
    if (loaded.grid.voxelCount > 300_000) throw new Error('This field exceeds the 300,000 voxel interactive surface limit.');
    activeOrbitalDataset = null; activeOrbitalField = null; activeVolume = loaded; importedVolume = true; importedDatasetIndex = 0;
    const geometry = loaded.format === 'cube' ? geometryFromCube(loaded.grid) : null;
    if (geometry) {
      const count = loaded.grid.atoms.length;
      const record = normalizeRecord({ id: `local-volume-${Date.now()}`, source: 'Local volume file', title: file.name, format: 'xyz', data: geometry, license: 'User-provided local volume · source and terms not assessed', sourceUrl: null,
        metadata: { atomCount: count, geometryType: 'atom block embedded with imported CUBE', geometryUnits: 'angstrom', description: 'Displayed geometry comes from the atom block in this same imported CUBE file.' } });
      showCell = false; el.cellToggle.checked = false; commitRecord(record);
    } else {
      setState('rendering', 'Displaying a standalone volume because the imported field has no atom coordinates.');
      activeRecord = null; currentAtomCount = 0; detachModels();
      showSupercell = false; periodicReplicaCount = 1; el.supercellToggle.checked = false; el.supercellToggle.disabled = true;
      el.title.textContent = file.name; el.summary.textContent = 'Imported scalar field · no structure geometry supplied'; el.origin.textContent = 'LOCAL VOLUME'; el.format.textContent = loaded.format.toUpperCase();
      el.atomCount.textContent = '0'; el.detailAtoms.textContent = '0'; el.formatReadout.textContent = `${loaded.format.toUpperCase()} volume`;
      el.detailTitle.textContent = file.name; el.detailFormat.textContent = loaded.format.toUpperCase(); el.detailIdRow.hidden = true; el.detailFormulaRow.hidden = true;
      el.detailSource.textContent = 'User-provided local volume'; el.detailLicense.textContent = 'Source and terms not assessed'; el.detailDescription.textContent = 'This scalar field has no attached atom coordinates or source calculation record; it is displayed without a molecular structure.';
      el.overlay.hidden = true;
    }
    const first = Number(loaded.grid.values[0]); const signed = loaded.grid.values.some(value => value < 0);
    el.orbitalMode.value = signed ? 'phase' : 'density'; setOrbitalModeAvailability(null, true);
    el.orbitalDataset.replaceChildren(); const importedOption = document.createElement('option'); importedOption.value = ''; importedOption.textContent = 'Local imported field'; el.orbitalDataset.append(importedOption);
    el.orbitalField.replaceChildren();
    const datasetCount = loaded.grid.datasetCount || 1;
    for (let index = 0; index < datasetCount; index++) { const option = document.createElement('option'); option.value = String(index); const orbitalId = loaded.grid.orbitalIds[index]; option.textContent = orbitalId == null ? `${loaded.format.toUpperCase()} field` : `Orbital dataset ${orbitalId}`; el.orbitalField.append(option); }
    el.orbitalDataset.disabled = true; el.orbitalField.disabled = datasetCount < 2; el.orbitalLoad.disabled = true;
    setOrbitalIsovalue(Math.max(0.001, Math.abs(Number.isFinite(first) ? first : 0.03) * 0.25), 'source units');
    el.orbitalOpacity.disabled = false; el.orbitalExport.disabled = false; el.orbitalClear.disabled = false;
    updateOrbitalProvenance(null, null, { imported: true });
    refreshActiveVolume();
    if (!activeRecord) { viewer.zoomTo(); viewer.render(); setState('rendered', 'Standalone scalar volume displayed without a structure.'); }
    el.orbitalMessage.textContent = `Imported ${loaded.format.toUpperCase()} scalar field (${loaded.grid.dimensions.join(' × ')}; ${loaded.grid.voxelCount.toLocaleString()} voxels). ${datasetCount > 1 ? 'Select a dataset ID.' : geometry ? 'Structure atoms came from this CUBE.' : 'No structure geometry was supplied; volume displayed alone.'}`;
  } catch (error) { el.orbitalMessage.textContent = messageOf(error); el.orbitalMessage.classList.add('is-error'); }
}

function clearActiveVolume() {
  orbitalLoadGeneration++;
  const hadVolume = Boolean(activeVolume);
  if (activeVolumeShapes.length && viewer && typeof viewer.removeShape === 'function') for (const shape of activeVolumeShapes) viewer.removeShape(shape);
  else if (activeVolumeShapes.length && viewer && typeof viewer.removeAllShapes === 'function') viewer.removeAllShapes();
  activeVolumeShapes = []; volumeSurfaceCount = 0; activeVolume = null; activeOrbitalDataset = null; activeOrbitalField = null; importedVolume = false;
  el.orbitalExport.disabled = true; el.orbitalClear.disabled = true; el.orbitalLegend.hidden = true;
  el.orbitalMessage.textContent = 'Volume field cleared.'; el.orbitalMessage.classList.remove('is-error');
  const periodic = activeRecord ? periodicXYZInfo(activeRecord) : null;
  showSupercell = Boolean(periodic);
  periodicReplicaCount = periodic ? periodic.count * (showSupercell ? 8 : 1) : 1;
  el.supercellToggle.disabled = !periodic;
  el.supercellToggle.checked = showSupercell;
  if (activeRecord && hadVolume) { try { renderRecord(activeRecord, { fit: false }); } catch (error) { el.orbitalMessage.textContent = messageOf(error); } }
  else if (activeRecord) { if (showCell) drawCell(); viewer.render(); }
  updateTestingHook();
}

function exportOrbitalData() {
  if (!activeVolume) return;
  const mode = el.orbitalMode.value;
  const displayValues = fieldSlice(activeVolume, importedVolume ? importedDatasetIndex : 0, mode === 'probability');
  const bundle = { schema: 'crystal-developer.volume-field.v1', dataset: activeOrbitalDataset ? { id: activeOrbitalDataset.id, name: activeOrbitalDataset.name, formula: activeOrbitalDataset.formula, method: activeOrbitalDataset.method, basis: activeOrbitalDataset.basis, calculation: activeOrbitalDataset.calculation, geometry: activeOrbitalDataset.geometry, provenance: activeOrbitalDataset.provenance || null, geometryLicense: activeOrbitalDataset.geometryLicense || null, dataLicense: activeOrbitalDataset.dataLicense || orbitalManifest?.dataLicense || null, references: Array.isArray(activeOrbitalDataset.references) ? activeOrbitalDataset.references : [] } : null,
    field: activeOrbitalField || { quantity: 'user-imported scalar field', fileFormat: activeVolume.format }, grid: { dimensions: activeVolume.grid.dimensions, origin: activeVolume.grid.origin, axes: activeVolume.grid.axes, coordinateUnits: activeVolume.grid.units, valueUnits: volumeUnits() },
    originalText: activeVolume.text, displayedVolumeText: fieldVolumeText(displayValues, mode), displayedValuesExported: true,
    display: { mode, isovalue: Number(el.orbitalIsovalue.value), valueUnits: volumeUnits(), opacity: Number(el.orbitalOpacity.value) },
    sourceValueUnits: importedVolume ? null : activeOrbitalField?.units || null, notice: importedVolume ? 'User-supplied volume; source and rights were not assessed.' : 'Original calculation output; the field is paired with this calculation geometry and is not a measurement.' };
  const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json;charset=utf-8' }); const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = `${String(activeOrbitalDataset?.id || 'local-volume').replace(/[^a-zA-Z0-9._-]/g, '_')}-volume.json`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function initializeOrbitalLibrary() {
  try {
    orbitalManifest = await loadOrbitalLibrary();
    el.orbitalDataset.replaceChildren();
    for (const dataset of orbitalManifest.datasets) { const option = document.createElement('option'); option.value = dataset.id; option.textContent = `${dataset.name || dataset.id} · ${dataset.formula || 'formula not supplied'} · ${dataset.method || 'method not supplied'} / ${dataset.basis || 'basis not supplied'}`; el.orbitalDataset.append(option); }
    el.orbitalDataset.disabled = !orbitalManifest.datasets.length;
    populateOrbitalFields(selectedOrbitalDataset());
    el.orbitalStatus.textContent = orbitalManifest.datasets.length ? `${orbitalManifest.datasets.length} source-attributed calculations` : 'No calculation fields are available.';
    el.orbitalIsovalue.disabled = !orbitalManifest.datasets.length; el.orbitalOpacity.disabled = !orbitalManifest.datasets.length;
  } catch (error) {
    el.orbitalStatus.textContent = 'Reference calculations unavailable.';
    el.orbitalMessage.textContent = messageOf(error);
    el.orbitalMessage.classList.add('is-error');
  }
}

function updateTestingHook() {
  let minmax = null;
  if (activeVolume?.grid?.voxelCount) {
    const grid = activeVolume.grid; const datasetCount = grid.datasetCount || 1; const datasetIndex = importedVolume ? importedDatasetIndex : 0; const probability = el.orbitalMode.value === 'probability';
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < grid.voxelCount; i++) { const raw = grid.values[i * datasetCount + datasetIndex]; const value = probability ? raw * raw : raw; if (value < min) min = value; if (value > max) max = value; }
    if (Number.isFinite(min) && Number.isFinite(max)) minmax = { min, max };
  }
  const type = activeOrbitalField?.quantity || (importedVolume ? 'user-imported-scalar' : null);
  const provenanceSummary = activeOrbitalDataset ? `${activeOrbitalDataset.id}: ${activeOrbitalDataset.method || 'method unspecified'} / ${activeOrbitalDataset.basis || 'basis unspecified'}` : importedVolume ? 'User-provided local volume; provenance unassessed' : null;
  globalThis.__dataViewerState = Object.freeze({ status: state, selectedSource: activeSourceId(activeRecord), searchSource: selectedSource, format: activeRecord?.format || null, atomCount: currentAtomCount, sourceName: activeRecord ? displaySource(activeRecord) : null,
    periodicDisplay: Object.freeze({ repeated: showSupercell, cells: showSupercell ? [2, 2, 2] : [1, 1, 1], atomCount: currentAtomCount, replicaGeometryCount: periodicReplicaCount, unitCellOutline: showCell }),
    orbital: Object.freeze({ fieldType: type, min: minmax?.min ?? null, max: minmax?.max ?? null, isovalue: activeVolume ? Number(el.orbitalIsovalue.value) : null, surfaceCount: volumeSurfaceCount,
      gridDimensions: activeVolume ? [...activeVolume.grid.dimensions] : null, atomCount: currentAtomCount, provenanceSummary }) });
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
el.supercellToggle.addEventListener('change', () => { showSupercell = el.supercellToggle.checked; if (activeRecord) { try { renderRecord(activeRecord, { fit: true }); } catch (error) { setState('error', messageOf(error)); } } });
document.querySelectorAll('[data-representation]').forEach(button => button.addEventListener('click', () => {
  representation = button.dataset.representation;
  document.querySelectorAll('[data-representation]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  if (activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch (error) { setState('error', messageOf(error)); } }
}));
el.orbitalDataset.addEventListener('change', () => { orbitalLoadGeneration++; if (activeVolume && !importedVolume) clearActiveVolume(); populateOrbitalFields(selectedOrbitalDataset()); });
el.orbitalField.addEventListener('change', () => {
  orbitalLoadGeneration++;
  if (activeVolume && !importedVolume && (activeOrbitalDataset?.id !== selectedOrbitalDataset()?.id || activeOrbitalField?.id !== el.orbitalField.value)) clearActiveVolume();
  if (importedVolume) { importedDatasetIndex = Number(el.orbitalField.value) || 0; refreshActiveVolume(); }
  else { const field = selectedOrbitalField(); el.orbitalLoad.disabled = !field; setOrbitalModeAvailability(field); if (field?.defaultIsovalue > 0) setOrbitalIsovalue(field.defaultIsovalue, field.units); }
});
el.orbitalMode.addEventListener('change', () => {
  if (!importedVolume && activeOrbitalField?.quantity === 'orbital' && activeOrbitalField.defaultIsovalue > 0) {
    if (el.orbitalMode.value === 'probability') setOrbitalIsovalue(activeOrbitalField.defaultIsovalue ** 2, volumeUnits());
    else setOrbitalIsovalue(activeOrbitalField.defaultIsovalue, volumeUnits());
  }
  el.orbitalCloudNote.hidden = el.orbitalMode.value !== 'cloud';
  if (activeVolume) refreshActiveVolume(); updateOrbitalProvenance(activeOrbitalDataset, activeOrbitalField, { imported: importedVolume });
});
el.orbitalIsovalue.addEventListener('input', () => { el.orbitalIsovalueReadout.textContent = `${Number(el.orbitalIsovalue.value).toPrecision(4)} ${volumeUnits()}`; refreshActiveVolume(); });
el.orbitalOpacity.addEventListener('input', () => { el.orbitalOpacityReadout.textContent = Number(el.orbitalOpacity.value).toFixed(2); refreshActiveVolume(); });
el.orbitalShowAtoms.addEventListener('change', () => { if (activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch (error) { setState('error', messageOf(error)); } } });
el.orbitalLoad.addEventListener('click', () => void loadSelectedOrbital());
el.orbitalImport.addEventListener('click', () => el.orbitalFileInput.click());
el.orbitalFileInput.addEventListener('change', event => { const file = event.currentTarget.files?.[0]; void importVolumeFile(file); event.currentTarget.value = ''; });
el.orbitalExport.addEventListener('click', exportOrbitalData);
el.orbitalClear.addEventListener('click', clearActiveVolume);

globalThis.__dataViewer = Object.freeze({
  getState: () => globalThis.__dataViewerState,
  search: query => runSearch(query),
  loadResult: index => { const card = el.resultList.querySelector(`[data-result-index="${Number(index)}"]`); return card?.click(); },
  loadRecord: record => {
    const safe = normalizeRecord(record);
    clearActiveVolume();
    showCell = false; el.cellToggle.checked = false;
    setState('rendering'); commitRecord(safe); return globalThis.__dataViewerState;
  },
  selectSource: id => { selectedSource = id || null; renderSources(); },
  cancelSearch: () => { searchController?.abort(); searchController = null; el.cancelSearch.hidden = true; el.searchStatus.textContent = 'Search cancelled.'; setState(activeRecord ? 'rendered' : 'ready'); },
  loadLocalFixture: () => loadLocalExample(),
  loadOrbital: (datasetId, fieldId) => {
    const dataset = orbitalManifest?.datasets?.find(item => item.id === String(datasetId));
    if (!dataset || !dataset.fields.some(field => field.id === String(fieldId))) throw new Error('Unknown calculation or field ID.');
    el.orbitalDataset.value = dataset.id; populateOrbitalFields(dataset); el.orbitalField.value = String(fieldId); return loadSelectedOrbital();
  },
  clearOrbital: () => clearActiveVolume(),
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
void initializeOrbitalLibrary();
globalThis.addEventListener('pagehide', () => { searchController?.abort(); loadController?.abort(); resizeObserver?.disconnect(); viewer?.clear(); }, { once: true });
