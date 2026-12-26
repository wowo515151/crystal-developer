const MAX_QUERY = 180;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ATOMS = 25_000;
import { loadOrbitalField, loadOrbitalLibrary } from './orbitals/library.mjs';
import { renderPublicAvailability } from './orbitals/public-availability.mjs';
import { decodeVolumeFile, singleFieldCube, VOLUME_LIMITS } from './orbitals/volume.mjs';
import { atomVolumeBounds, fitVolumeCameraView, fullGridVolumeBounds, mergeVolumeBounds, visibleVolumeBounds, volumeBoundsRadius } from './orbitals/volume-fit.mjs';
import { formatSourceFailures, formatSourceFailure, searchableSources, sourceAvailabilityLabel, sourceQueryHint } from './source-status.mjs';
import { parseCIF, parseXYZ, expandPeriodicStructure, toXYZ, validateCell } from './crystal/lattice.mjs';
import { inspectOptimadeGeometry } from './crystal/record-geometry.mjs';
import { drawBandPlot, drawDosPlot, drawMolecularLevelPlot, molecularLevelRows, molecularLevelWindow } from './electronic/plot.mjs';
import { inheritBoundSearchFormula, recordFormula } from './metadata.mjs';
const $ = (id) => document.getElementById(id);
const el = {
  query: $('query'), searchForm: $('search-form'), searchHint: $('search-hint'), sourceList: $('source-list'), sourceCount: $('source-count'),
  searchTab: $('search-tab'), resultsTab: $('results-tab'), searchPane: $('search-pane'), resultsPane: $('results-pane'), resultsHeading: $('results-heading'), editSearch: $('edit-search'), tabResultCount: $('tab-result-count'),
  resultList: $('result-list'), resultCount: $('result-count'), searchStatus: $('search-status'), cancelSearch: $('cancel-search'),
  title: $('model-title'), summary: $('model-summary'), origin: $('record-origin'), format: $('record-format'),
  host: $('viewer-host'), overlay: $('viewer-overlay'), renderState: $('render-state'), caption: $('viewer-caption-text'), electronicPlot: $('electronic-plot'), dosPlot: $('dos-plot'), molecularLevelPlot: $('molecular-level-plot'), molecularWindowControls: $('molecular-level-window-controls'), levelWindowMin: $('level-window-min'), levelWindowMax: $('level-window-max'), levelWindowReset: $('level-window-reset'), electronicActions: $('electronic-actions'), electronicCaption: $('electronic-caption'),
  dataKind: $('data-kind'), repeatX: $('repeat-x'), repeatY: $('repeat-y'), repeatZ: $('repeat-z'), repeatApply: $('repeat-apply'), repeatReset: $('repeat-reset'), orbitalPanel: $('orbital-panel'),
  atomCount: $('atom-count'), formatReadout: $('format-readout'), importButton: $('import-button'), fileInput: $('file-input'),
  exportButton: $('export-button'), exportOriginalButton: $('export-original-button'), resetButton: $('reset-button'), cellToggle: $('cell-toggle'), cellNote: $('cell-note'),
  detailTitle: $('detail-title'), detailFormat: $('detail-format'), detailAtoms: $('detail-atoms'), detailIdRow: $('detail-id-row'),
  detailId: $('detail-id'), detailFormulaRow: $('detail-formula-row'), detailFormula: $('detail-formula'),
  sourceAvatar: $('source-avatar'), detailSource: $('detail-source'), detailLicense: $('detail-license'),
  detailDescription: $('detail-description'), sourceLink: $('source-link'), geometrySourceLink: $('geometry-source-link'), docsLine: $('docs-line'), announcement: $('announcement'),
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
let recordIntentGeneration = 0;
let activeRecord = null;
let viewer = null;
let initialCameraView = null;
let baseStructureCameraView = null;
let baseStructureCameraDistance = null;
let standaloneVolumeCameraView = null;
let standaloneVolumeCameraDistance = null;
let standaloneVolumeReferenceBounds = null;
let cameraManuallyAdjusted = false;
let resizeObserver = null;
let representation = 'stick';
let showCell = false;
let showSupercell = false;
let appliedRepeat = [1, 1, 1];
let viewerMode = 'structure';
let activeElectronic = null;
const DEFAULT_BAND_ROTATION = Object.freeze({ x: -0.35, y: 0.55 });
let bandRotation = { ...DEFAULT_BAND_ROTATION };
let molecularLevelPlotMetrics = null;
let periodicReplicaCount = 1;
let recordCaption = '';
let recordSummary = '';
let state = 'starting';
let currentAtomCount = 0;
let loadedSourceId = 'local-demo';
let orbitalManifest = null;
let orbitalLibraryReady = Promise.resolve();
const periodicStructureCache = new WeakMap();
let activeOrbitalDataset = null;
let activeOrbitalField = null;
let activeVolume = null;
let activeVolumeShapes = [];
let activeVolumeRendererGeometry = null;
let activeVolumeCameraSpec = null;
let volumeSurfaceCount = 0;
let importedDatasetIndex = 0;
let importedVolume = false;
let orbitalLoadGeneration = 0;
let orbitalLoadController = null;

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

function capabilitiesFor(source) {
  if (Array.isArray(source?.capabilities)) return source.capabilities;
  const family = String(source?.family || '').toLowerCase();
  return /crystal|materials/.test(family) ? ['structure', 'crystal'] : ['structure'];
}
function sourceChoices() {
  const wanted = el.dataKind.value === 'structures' ? ['structure'] : el.dataKind.value === 'crystals' ? ['crystal'] : el.dataKind.value === 'volumes' ? ['volume'] : ['electronic'];
  return searchableSources(sources).filter(source => wanted.some(tag => capabilitiesFor(source).includes(tag)));
}

function drawElectronicMode() {
  const electronic = activeElectronic;
  document.querySelector('.viewer-frame')?.classList.toggle('is-molecular-level-view', viewerMode === 'molecular-levels');
  el.host.hidden = viewerMode !== 'structure';
  el.electronicPlot.hidden = viewerMode !== 'bands';
  el.dosPlot.hidden = viewerMode !== 'dos';
  el.molecularLevelPlot.hidden = viewerMode !== 'molecular-levels';
  el.molecularWindowControls.hidden = viewerMode !== 'molecular-levels' || electronic?.kind !== 'molecular-levels';
  if (viewerMode === 'bands' && electronic) drawBandPlot(el.electronicPlot, electronic, bandRotation);
  if (viewerMode === 'dos' && electronic) drawDosPlot(el.dosPlot, electronic.dos, electronic.fermiEVAbsolute, electronic.energyUnits || 'eV', electronic.energyReference || 'absolute');
  if (viewerMode === 'molecular-levels' && electronic) molecularLevelPlotMetrics = drawMolecularLevelPlot(el.molecularLevelPlot, electronic, currentMolecularLevelWindow());
  document.querySelectorAll('[data-view-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.viewMode === viewerMode)));
}

function setViewerMode(mode) {
  if (mode !== 'structure' && !activeElectronic) return;
  if (mode === 'bands' && !Array.isArray(activeElectronic?.bands)) return;
  if (mode === 'dos' && !Array.isArray(activeElectronic?.dos)) return;
  if (mode === 'molecular-levels' && activeElectronic?.kind !== 'molecular-levels') return;
  viewerMode = mode;
  drawElectronicMode();
}

function currentMolecularLevelWindow() {
  const min = el.levelWindowMin.value === '' ? null : Number(el.levelWindowMin.value);
  const max = el.levelWindowMax.value === '' ? null : Number(el.levelWindowMax.value);
  return { min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null };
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
  resizeObserver = new ResizeObserver(() => {
    if (viewer) { viewer.resize(); fitVolumeCameraToCanvas(); viewer.render(); }
    if (viewerMode !== 'structure') drawElectronicMode();
  });
  resizeObserver.observe(el.host);
  resizeObserver.observe(el.electronicPlot);
  resizeObserver.observe(el.dosPlot); resizeObserver.observe(el.molecularLevelPlot);
}

function detachModels() {
  if (!viewer) return;
  viewer.clear();
  activeVolumeShapes = [];
  activeVolumeRendererGeometry = null;
  activeVolumeCameraSpec = null;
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
  const sourceUnits = activeOrbitalField?.unitsUnknown ? 'units not reported' : text(activeOrbitalField?.units, 'units not supplied');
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
  const isOrbital = activeOrbitalField?.quantity === 'orbital' || Boolean(activeOrbitalField?.orbitalKind);
  if (mode === 'probability' && !isOrbital) throw new Error('Probability mode is defined only for orbital amplitude fields.');
  if (mode === 'density' && isOrbital && !importedVolume) throw new Error('An orbital amplitude cannot be displayed as occupied electron density.');
  const values = fieldSlice(activeVolume, importedVolume ? importedDatasetIndex : 0, mode === 'probability');
  const range = volumeRange(values);
  const volumeData = new globalThis.$3Dmol.VolumeData(fieldVolumeText(values, mode), activeVolume.format);
  activeVolumeRendererGeometry = null;
  const axes = activeVolume.grid.axes;
  if (!Array.isArray(axes) || axes.length !== 3 || !Array.isArray(activeVolume.grid.origin) || activeVolume.grid.origin.length !== 3) {
    throw new Error('The source volume grid is missing its affine origin or axes.');
  }
  if (typeof volumeData.getCoordinates !== 'function' || typeof volumeData.getIndex !== 'function') {
    throw new Error('The pinned renderer does not expose volume coordinate mapping.');
  }
  const hasMatrix = Boolean(volumeData.matrix?.elements?.length === 16);
  if (!hasMatrix) {
    const orthogonal = axes.every((vector, index) => vector.every((value, component) => component === index || Math.abs(value) <= 2e-5));
    const simpleTransform = volumeData.origin && volumeData.unit
      && ['x', 'y', 'z'].every(key => Number.isFinite(volumeData.origin[key]) && Number.isFinite(volumeData.unit[key]));
    if (!orthogonal || !simpleTransform) throw new Error('The pinned renderer does not expose the full affine volume transform.');
  }
  const dimensions = volumeData.size;
  const coordinateAt = (x, y, z) => volumeData.getCoordinates(x * dimensions.y * dimensions.z + y * dimensions.z + z);
  const originPoint = coordinateAt(0, 0, 0);
  const origin = [originPoint.x, originPoint.y, originPoint.z];
  const basis = [coordinateAt(1, 0, 0), coordinateAt(0, 1, 0), coordinateAt(0, 0, 1)]
    .map(point => [point.x - originPoint.x, point.y - originPoint.y, point.z - originPoint.z]);
  const tolerance = 2e-5;
  if (origin.some((value, component) => Math.abs(value - activeVolume.grid.origin[component]) > tolerance)
    || basis.some((vector, index) => vector.some((value, component) => Math.abs(value - axes[index][component]) > tolerance))) {
    throw new Error('The renderer affine volume transform does not match the source grid origin and axes.');
  }
  const corners = [];
  for (let mask = 0; mask < 8; mask++) {
    const point = coordinateAt((mask & 1) ? dimensions.x - 1 : 0, (mask & 2) ? dimensions.y - 1 : 0, (mask & 4) ? dimensions.z - 1 : 0);
    corners.push([point.x, point.y, point.z]);
  }
  const atoms = viewer.selectedAtoms({});
  const mappedAtomCount = atoms.filter(atom => volumeData.getIndex(atom.x, atom.y, atom.z) >= 0).length;
  activeVolumeRendererGeometry = { transformKind: hasMatrix ? 'matrix' : 'origin-unit', matrix: hasMatrix ? Array.from(volumeData.matrix.elements).slice(0, 16) : null, origin, basis, corners, mappedAtomCount, unmappedAtomCount: atoms.length - mappedAtomCount, atomCount: atoms.length };
  const opacity = Number(el.orbitalOpacity.value);
  const threshold = Number(el.orbitalIsovalue.value);
  const signedField = isOrbital || (importedVolume && range.min < 0 && range.max > 0);
  activeVolumeShapes = [];
  volumeSurfaceCount = 0;
  if (mode === 'cloud') {
    if (typeof viewer.addVolumetricRender !== 'function') throw new Error('Volumetric cloud rendering is unavailable in the pinned 3Dmol build; use a surface mode.');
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
  activeVolumeCameraSpec = { grid: activeVolume.grid, values, mode, isovalue: threshold, signed: signedField };
  fitVolumeCameraToCanvas();
  viewer.render();
  updateTestingHook();
}

function fitVolumeCameraToCanvas() {
  if (!viewer || !activeVolume || !activeVolumeCameraSpec || cameraManuallyAdjusted
    || typeof viewer.getView !== 'function' || typeof viewer.setView !== 'function'
    || typeof viewer.getPerceivedDistance !== 'function' || typeof viewer.setPerceivedDistance !== 'function') return;
  const width = Math.max(0, el.host.clientWidth);
  const height = Math.max(0, el.host.clientHeight);
  if (!width || !height) return;
  const { grid, values, mode, isovalue, signed } = activeVolumeCameraSpec;
  const fieldBounds = visibleVolumeBounds(grid, values, { mode, isovalue, signed, cellPadding: 1 });
  const minimumZoomToDistance = Number(viewer.getConfig?.()?.minimumZoomToDistance) || 5;
  const structureBounds = atomVolumeBounds(viewer.selectedAtoms({}), minimumZoomToDistance);
  const targetBounds = mergeVolumeBounds(structureBounds, fieldBounds);
  if (!targetBounds) return;
  if (!activeRecord && (!standaloneVolumeCameraView || !(standaloneVolumeCameraDistance > 0) || !standaloneVolumeReferenceBounds)) return;
  const baseView = activeRecord ? (baseStructureCameraView || viewer.getView()) : standaloneVolumeCameraView;
  const referenceBounds = activeRecord ? (structureBounds || targetBounds) : standaloneVolumeReferenceBounds;
  const referenceRadius = activeRecord ? structureBounds?.fitRadius
    : Math.max(minimumZoomToDistance, volumeBoundsRadius(standaloneVolumeReferenceBounds) || minimumZoomToDistance);
  const baseDistance = activeRecord ? (baseStructureCameraDistance > 0 ? baseStructureCameraDistance : viewer.getPerceivedDistance()) : standaloneVolumeCameraDistance;
  const aspect = width / height;
  const fit = fitVolumeCameraView({ baseView, baseDistance, referenceBounds, referenceRadius, targetBounds, currentAspect: aspect });
  viewer.setView([...fit.view]);
  viewer.setPerceivedDistance(fit.distance);
  if (typeof viewer.setSlab === 'function') viewer.setSlab(-fit.radius, fit.radius);
  initialCameraView = [...viewer.getView()];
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

function periodicStructureInfo(record) {
  if (!record || typeof record !== 'object') return null;
  if (periodicStructureCache.has(record)) return periodicStructureCache.get(record);
  const meta = metadataOf(record), format = String(record?.format || '').toLowerCase();
  let result = null;
  try {
    result = inspectOptimadeGeometry(record);
    if (!result && format === 'xyz' && Array.isArray(meta.latticeVectors) && /angstrom/i.test(String(meta.coordinateUnits || meta.geometryUnits || ''))) {
      const structure = parseXYZ(record.data, { latticeVectors: meta.latticeVectors });
      result = { structure, count: structure.sites.length, warnings: structure.warnings || [], kind: 'XYZ lattice' };
    }
    if (!result && ['cif', 'mmcif'].includes(format)) {
      const macromolecule = sourceIdOf(record) === 'rcsb-pdb' || /protein|macromolecule/i.test(String(meta.geometryType || '')) || /_entity_poly\.|_struct_asym\.|_atom_site\.group_pdb/iu.test(record.data);
      if (macromolecule) result = { error: 'This CIF is treated as a macromolecular structure; periodic expansion is disabled even when cell metadata is present.', warnings: [], count: countFromText(record.data, format) || 0 };
      else { const structure = parseCIF(record.data); result = { structure, count: structure.sites.length, warnings: structure.warnings || [], kind: 'CIF crystal' }; }
    }
  } catch (error) { result = { error: messageOf(error), warnings: [], count: countFromText(record.data, format) || 0 }; }
  periodicStructureCache.set(record, result);
  return result;
}

function expandPeriodicRecord(record) {
  const info = periodicStructureInfo(record);
  if (!info?.structure) throw new Error(info?.error || 'This structure has no supported periodic cell.');
  const explicitP1 = /_space_group_IT_number\s+1\b|_space_group_name_H-M_alt\s+['"]?P\s*1\b|_symmetry_space_group_name_H-M\s+['"]?P\s*1\b/iu.test(record.data);
  if (info.warnings.some(warning => /no explicit cif symmetry/i.test(warning)) && !explicitP1) throw new Error('CIF symmetry operations are missing; listed sites cannot be asserted as a complete unit cell for repetition.');
  const expanded = expandPeriodicStructure(info.structure, { nx: appliedRepeat[0], ny: appliedRepeat[1], nz: appliedRepeat[2] });
  periodicReplicaCount = expanded.renderedAtomCount;
  return { text: toXYZ(expanded, { comment: `Displayed ${appliedRepeat.join('×')} periodic repeat from the unchanged source record.` }), info, expanded };
}

function canRenderCanonicalPeriodic(record, info) {
  if (!info?.structure) return false;
  const format = String(record?.format || '').toLowerCase();
  if (format === 'xyz') return true;
  if (!['cif', 'mmcif'].includes(format)) return false;
  const explicitP1 = /_space_group_IT_number\s+1\b|_space_group_name_H-M_alt\s+['"]?P\s*1\b|_symmetry_space_group_name_H-M\s+['"]?P\s*1\b/iu.test(record.data);
  return !info.warnings.some(warning => /no explicit cif symmetry/i.test(warning)) || explicitP1;
}

function cellMetricText(cell, repeat = [1, 1, 1]) {
  if (!cell?.lengths || !Number.isFinite(cell.volume)) return '';
  const lengths = cell.lengths.map((value, index) => (value * repeat[index]).toFixed(2)).join(' × ');
  const volume = (cell.volume * repeat.reduce((product, value) => product * value, 1)).toFixed(2);
  return `${lengths} Å · ${volume} Å³`;
}

function addCellOutline(vectors, color) {
  if (!viewer || !vectors || typeof viewer.addLine !== 'function') return;
  const corners = [];
  for (let mask = 0; mask < 8; mask++) corners.push([0, 1, 2].map(axis => [0, 1, 2].reduce((sum, vector) => sum + ((mask >> vector) & 1) * vectors[vector][axis], 0)));
  const point = value => ({ x: value[0], y: value[1], z: value[2] });
  for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) if (!(corner & (1 << axis))) viewer.addLine({ start: point(corners[corner]), end: point(corners[corner | (1 << axis)]), color, linewidth: 1.4 });
}

function drawCell() {
  if (!viewer || !activeRecord || !showCell) return;
  const info = periodicStructureInfo(activeRecord);
  const vectors = info?.structure?.cell?.vectors || metadataOf(activeRecord).latticeVectors;
  if (vectors) {
    if (showSupercell) addCellOutline(vectors, '#e9ad5b');
    addCellOutline(vectors.map((vector, axis) => vector.map(value => value * appliedRepeat[axis])), '#7c9caa');
  } else if (typeof viewer.addUnitCell === 'function') viewer.addUnitCell(viewer.getModel(), { box: { color: '#7c9caa', linewidth: 1.3 }, alabel: 'a', blabel: 'b', clabel: 'c' });
}

function renderRecord(record, { fit = true } = {}) {
  if (!viewer) makeViewer();
  const format = String(record.format || '').toLowerCase();
  if (!['cif', 'mmcif', 'sdf', 'mol', 'pdb', 'ent', 'xyz'].includes(format)) throw new Error(`Unsupported structure format: ${format || 'unknown'}`);
  const normalizedFormat = format === 'mmcif' ? 'cif' : format === 'mol' ? 'sdf' : format === 'ent' ? 'pdb' : format;
  detachModels();
  const info = periodicStructureInfo(record);
  const expandedView = showSupercell ? expandPeriodicRecord(record) : !activeVolume && canRenderCanonicalPeriodic(record, info) ? expandPeriodicRecord(record) : null;
  const modelText = expandedView?.text || record.data;
  const renderFormat = expandedView ? 'xyz' : normalizedFormat;
  periodicReplicaCount = showSupercell ? periodicReplicaCount : periodicStructureInfo(record)?.count || 1;
  viewer.addModel(modelText, renderFormat, renderFormat === 'cif' ? { doAssembly: false } : {});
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
  if (fit) {
    cameraManuallyAdjusted = false;
    viewer.zoomTo();
    baseStructureCameraView = typeof viewer.getView === 'function' ? [...viewer.getView()] : null;
    baseStructureCameraDistance = typeof viewer.getPerceivedDistance === 'function' ? viewer.getPerceivedDistance() : null;
    standaloneVolumeCameraView = null;
    standaloneVolumeCameraDistance = null;
    standaloneVolumeReferenceBounds = null;
    initialCameraView = baseStructureCameraView ? [...baseStructureCameraView] : null;
  }
  if (activeVolume) renderActiveVolume();
  viewer.render();
  el.overlay.classList.remove('retained-model-error');
  el.overlay.hidden = true;
  el.atomCount.textContent = atoms.length.toLocaleString();
  el.detailAtoms.textContent = atoms.length.toLocaleString();
  el.formatReadout.textContent = `${formatLabel(normalizedFormat)} format`;
  if (showSupercell) {
    const sourceSites = expandedView?.info.count || 0;
    el.summary.textContent = `${sourceSites} source-cell sites · source ${cellMetricText(expandedView?.info.structure.cell)} · display ${cellMetricText(expandedView?.info.structure.cell, appliedRepeat)}`;
    const warnings = expandedView?.info.warnings || [];
    el.caption.textContent = `${recordCaption} Display cell: ${appliedRepeat.join('×')} repeat (${atoms.length} rendered atoms). ${appliedRepeat.some(value => value > 1) ? 'Amber outline marks the source cell; blue-gray outline marks the display cell.' : ''} ${warnings.join(' ')}`.trim();
  } else {
    const metrics = cellMetricText(info?.structure?.cell);
    el.summary.textContent = metrics ? `${recordSummary} · source/display cell ${metrics}` : recordSummary;
    el.caption.textContent = recordCaption;
  }
  setState('rendered', `${atoms.length} atoms rendered from ${displaySource(record)}.`);
  updateTestingHook();
}

function commitRecord(record) {
  const previous = activeRecord;
  const previousSourceId = activeSourceId(previous) || loadedSourceId;
  const previousState = {
    showSupercell, appliedRepeat: [...appliedRepeat], showCell, periodicReplicaCount,
    activeElectronic, viewerMode, electronicCaption: el.electronicCaption.textContent,
    molecularLevelPlotMetrics,
    initialCameraView: initialCameraView ? [...initialCameraView] : null,
    baseStructureCameraView: baseStructureCameraView ? [...baseStructureCameraView] : null,
    baseStructureCameraDistance,
    electronicActionsHidden: el.electronicActions.hidden,
    bandButtonDisabled: document.querySelector('[data-view-mode="bands"]').disabled,
    dosButtonDisabled: document.querySelector('[data-view-mode="dos"]').disabled,
    molecularLevelsButtonDisabled: document.querySelector('[data-view-mode="molecular-levels"]').disabled,
    levelWindowMin: el.levelWindowMin.value, levelWindowMax: el.levelWindowMax.value,
    orbitalPanelOpen: el.orbitalPanel.open,
    repeatValues: [el.repeatX.value, el.repeatY.value, el.repeatZ.value],
    cellToggleChecked: el.cellToggle.checked, cellToggleDisabled: el.cellToggle.disabled,
    repeatApplyDisabled: el.repeatApply.disabled, repeatResetDisabled: el.repeatReset.disabled,
  };
  activeRecord = record;
  activeElectronic = record?.electronic && typeof record.electronic === 'object' ? record.electronic : null;
  molecularLevelPlotMetrics = null;
  viewerMode = 'structure';
  el.electronicActions.hidden = !activeElectronic;
  document.querySelector('[data-view-mode="bands"]').disabled = !Array.isArray(activeElectronic?.bands) || !activeElectronic.bands.length;
  document.querySelector('[data-view-mode="dos"]').disabled = !Array.isArray(activeElectronic?.dos) || !activeElectronic.dos.length;
  document.querySelector('[data-view-mode="molecular-levels"]').disabled = activeElectronic?.kind !== 'molecular-levels' || !molecularLevelRows(activeElectronic).length;
  if (activeElectronic) {
    el.levelWindowMin.value = ''; el.levelWindowMax.value = '';
    const energyUnits = activeElectronic.energyUnits || 'source energy units';
    if (activeElectronic.kind === 'molecular-levels') {
      el.electronicCaption.textContent = `${activeElectronic.sourceCalculationPath}; ${activeElectronic.sourceSystemType}. Source energy reference not supplied. Values are converted from ${activeElectronic.sourceEnergyUnits} to ${energyUnits} without shifting; source occupations and spin labels are shown only when supplied. This is a discrete level display, not a spatial orbital.`;
      el.molecularLevelPlot.setAttribute('aria-label', `Source molecular energy levels from ${activeElectronic.sourceCalculationPath}, in ${energyUnits}. Source level indices are shown without HOMO or spin inference.`);
    } else {
      el.electronicCaption.textContent = `${activeElectronic.energyReference || 'Energy reference not supplied'} · bands in ${energyUnits}. The 3D band axes show k-path distance, band ordinal and energy, not a reciprocal-space energy surface. K-path distance uses fractional reciprocal coordinates with segment gaps; display axes are scaled independently.`;
      el.electronicPlot.setAttribute('aria-label', `Three-dimensional bands plot. K-path distance uses fractional reciprocal coordinates with segment gaps; band ordinal and energy axes are independently scaled for display. Energy is in ${energyUnits}; ticks show the displayed ranges. Drag or use arrow keys to rotate.`);
    }
  }
  el.orbitalPanel.open = Boolean(record?.volume || activeVolume);
  drawElectronicMode();
  loadedSourceId = activeSourceId(record) || loadedSourceId;
  const periodic = periodicStructureInfo(record);
  showSupercell = false; appliedRepeat = [1, 1, 1];
  [el.repeatX, el.repeatY, el.repeatZ].forEach(input => { input.value = '1'; });
  showCell = Boolean(periodic?.structure || metadataOf(record).latticeVectors);
  el.cellToggle.checked = showCell;
  el.cellToggle.disabled = !periodic?.structure && !metadataOf(record).latticeVectors;
  periodicReplicaCount = periodic?.count || 1;
  [el.repeatApply, el.repeatReset].forEach(button => { button.disabled = !periodic?.structure || Boolean(activeVolume); });
  updateProvenance(record);
  try {
    renderRecord(record);
  } catch (error) {
    activeRecord = previous;
    loadedSourceId = previousSourceId;
    showSupercell = previousState.showSupercell;
    appliedRepeat = previousState.appliedRepeat;
    showCell = previousState.showCell;
    periodicReplicaCount = previousState.periodicReplicaCount;
    activeElectronic = previousState.activeElectronic;
    molecularLevelPlotMetrics = previousState.molecularLevelPlotMetrics;
    viewerMode = previousState.viewerMode;
    initialCameraView = previousState.initialCameraView;
    baseStructureCameraView = previousState.baseStructureCameraView;
    baseStructureCameraDistance = previousState.baseStructureCameraDistance;
    el.electronicCaption.textContent = previousState.electronicCaption;
    el.electronicActions.hidden = previousState.electronicActionsHidden;
    document.querySelector('[data-view-mode="bands"]').disabled = previousState.bandButtonDisabled;
    document.querySelector('[data-view-mode="dos"]').disabled = previousState.dosButtonDisabled;
    document.querySelector('[data-view-mode="molecular-levels"]').disabled = previousState.molecularLevelsButtonDisabled;
    el.levelWindowMin.value = previousState.levelWindowMin; el.levelWindowMax.value = previousState.levelWindowMax;
    el.orbitalPanel.open = previousState.orbitalPanelOpen;
    [el.repeatX, el.repeatY, el.repeatZ].forEach((input, index) => { input.value = previousState.repeatValues[index]; });
    el.cellToggle.checked = previousState.cellToggleChecked;
    el.cellToggle.disabled = previousState.cellToggleDisabled;
    el.repeatApply.disabled = previousState.repeatApplyDisabled;
    el.repeatReset.disabled = previousState.repeatResetDisabled;
    drawElectronicMode();
    if (previous) {
      updateProvenance(previous);
      try { renderRecord(previous); drawElectronicMode(); }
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
  const normalized = { ...record, format, metadata: { ...(record.metadata || {}) } };
  if (normalized.electronic != null) {
    try { validateElectronicPayload(normalized.electronic, normalized); }
    catch (error) { delete normalized.electronic; normalized.metadata.viewerWarning = `Electronic graph data unavailable: ${messageOf(error)}`; }
  }
  if (normalized.volume != null && (typeof normalized.volume !== 'object' || typeof normalized.volume.datasetId !== 'string' || typeof normalized.volume.fieldId !== 'string')) {
    delete normalized.volume; normalized.metadata.viewerWarning = 'The source volume reference is incomplete; structure data remain available.';
  }
  return normalized;
}

function validateElectronicPayload(electronic, record = null) {
  if (!electronic || typeof electronic !== 'object') throw new Error('Electronic data must be an object.');
  if (electronic.kind === 'molecular-levels') {
    if (electronic.energyUnits !== 'eV' || electronic.sourceEnergyUnits !== 'J' || !Array.isArray(electronic.levels) || !electronic.levels.length || electronic.levels.length > 4) throw new Error('Source molecular level data are missing or exceed the supported channel count.');
    const metadata = record?.metadata || {};
    const sameEntrySystemRef = /^#\/run\/\d+\/system\/\d+$/u.test(String(electronic.sourceSystemRef || ''))
      && electronic.sourceSystemEntryId === record?.id;
    const sameUploadEntrySystemRef = /^\.\.\/upload\/archive\/([A-Za-z0-9_-]{20,40})#\/run\/\d+\/system\/\d+$/u.exec(String(electronic.sourceSystemRef || ''));
    const relativeSystemRefMatches = sameUploadEntrySystemRef
      && sameUploadEntrySystemRef[1] === electronic.sourceSystemEntryId;
    if (typeof electronic.sourceCalculationPath !== 'string' || !/^run\[\d+\]\/calculation\[\d+\]\/eigenvalues\[\d+\]$/u.test(electronic.sourceCalculationPath)
      || !(sameEntrySystemRef || relativeSystemRefMatches)
      || record?.source !== 'nomad-molecular-levels'
      || metadata.entryId !== record.id || metadata.sourceEnergyEntryId !== record.id
      || electronic.sourceSystemEntryId !== metadata.sourceGeometryEntryId
      || metadata.sourceEnergyUploadId !== metadata.sourceGeometryUploadId
      || metadata.uploadId !== metadata.sourceEnergyUploadId
      || metadata.sourceGeometryUrl !== `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${encodeURIComponent(metadata.sourceGeometryEntryId || '')}`
      || !/^(?:molecule\s*\/\s*cluster|molecule|cluster)$/iu.test(String(electronic.sourceSystemType || ''))) throw new Error('Molecular levels must remain bound to an indexed source calculation and its molecule/cluster system_ref.');
    let count = 0;
    for (const channel of electronic.levels) {
      if (!Number.isSafeInteger(channel?.sourceChannelIndex) || !Array.isArray(channel.kpoints) || channel.kpoints.length !== 1) throw new Error('Molecular level view supports exactly one source k-point per channel.');
      for (const point of channel.kpoints) {
        if (!Array.isArray(point?.kpoint) || point.kpoint.length !== 3 || point.kpoint.some(value => !Number.isFinite(value))
          || !Array.isArray(point.energiesEV) || !point.energiesEV.length || point.energiesEV.length > 2048
          || point.energiesEV.some(value => !Number.isFinite(value))) throw new Error('Molecular level values or source k-points are malformed.');
        if (point.sourceOccupations != null && (!Array.isArray(point.sourceOccupations) || point.sourceOccupations.length !== point.energiesEV.length || point.sourceOccupations.some(value => !Number.isFinite(value)))) throw new Error('Source occupations do not align with molecular levels.');
        count += point.energiesEV.length;
        if (count > 100_000) throw new Error('Molecular energy levels exceed 100,000 source values.');
      }
    }
    if (electronic.sourceLevelCount !== count) throw new Error('Molecular energy level count does not match its source arrays.');
    return;
  }
  if (electronic.energyUnits !== 'eV') throw new Error('Electronic energy units must be supplied as eV.');
  if (!['Fermi level', 'absolute'].includes(electronic.energyReference)) throw new Error('Energy reference must be Fermi level or absolute.');
  if (electronic.fermiEVAbsolute != null && !Number.isFinite(electronic.fermiEVAbsolute)) throw new Error('The absolute Fermi energy must be finite or null.');
  let values = 0;
  if (!Array.isArray(electronic.bands) || electronic.bands.length > 16) throw new Error('Band data is missing or exceeds 16 spin channels.');
  for (const channel of electronic.bands) {
    if (!Array.isArray(channel?.segments) || channel.segments.length > 64) throw new Error('Band segments are malformed or exceed 64 per channel.');
    for (const segment of channel.segments) {
      const n = segment?.kpoints?.length;
      if (!Array.isArray(segment.kpoints) || !Array.isArray(segment.energies) || n < 2 || n > 20_000 || segment.energies.length !== n) throw new Error('A band segment has mismatched or oversized k-point and energy arrays.');
      for (const point of segment.kpoints) if (!Array.isArray(point) || point.length !== 3 || point.some(value => !Number.isFinite(value))) throw new Error('Band k-points must be finite triples.');
      for (const row of segment.energies) { if (!Array.isArray(row) || !row.length || row.length > 1024 || row.some(value => !Number.isFinite(value))) throw new Error('Band energies must be bounded finite arrays in eV.'); values += row.length; }
    }
  }
  if (values > 500_000) throw new Error('Band data exceeds 500,000 energy values.');
  if (!Array.isArray(electronic.dos) || electronic.dos.length > 16) throw new Error('DOS data is malformed or exceeds 16 spin channels.');
  let dosValues = 0;
  for (const channel of electronic.dos) {
    if (!Array.isArray(channel?.energies) || !Array.isArray(channel?.values) || channel.energies.length < 2 || channel.energies.length > 200_000 || channel.values.length !== channel.energies.length || channel.energies.some(value => !Number.isFinite(value)) || channel.values.some(value => !Number.isFinite(value))) throw new Error('DOS arrays must be equal-length bounded finite arrays.');
    dosValues += channel.energies.length;
  }
  if (dosValues > 500_000) throw new Error('DOS data exceeds 500,000 energy values.');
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
  const formula = recordFormula(meta);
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
  const geometryUrl = safeHttps(meta.sourceGeometryUrl);
  if (geometryUrl && typeof meta.sourceGeometryEntryId === 'string') {
    el.geometrySourceLink.href = geometryUrl;
    el.geometrySourceLink.textContent = `Open referenced geometry entry ${meta.sourceGeometryEntryId} ↗`;
    el.geometrySourceLink.hidden = false;
  } else { el.geometrySourceLink.removeAttribute('href'); el.geometrySourceLink.textContent = ''; el.geometrySourceLink.hidden = true; }
  const docs = safeHttps(typeof source?.docs === 'string' ? source.docs.split(';', 1)[0].trim() : source?.docs);
  if (docs) { el.docsLine.textContent = `Provider documentation: ${docs}`; el.docsLine.hidden = false; }
  else { el.docsLine.textContent = ''; el.docsLine.hidden = true; }
  const vectors = meta.latticeVectors;
  const periodicInfo = periodicStructureInfo(record);
  const hasLattice = Boolean(periodicInfo?.structure?.cell);
  const recordFormat = String(record.format).toLowerCase();
  const hasNativeCell = (['cif', 'mmcif'].includes(recordFormat) && /_cell_length_[abc]\s+/i.test(record.data || '')) ||
    (['pdb', 'ent'].includes(recordFormat) && /^CRYST1/m.test(record.data || ''));
  const hasCell = hasLattice || hasNativeCell;
  el.cellToggle.disabled = !hasCell;
  if (!hasCell) { el.cellToggle.checked = false; showCell = false; el.cellNote.textContent = vectors ? 'unavailable' : 'CIF / PDB'; }
  else { el.cellNote.textContent = hasLattice ? `lattice · ${text(meta.coordinateUnits, 'Å')}` : 'available'; }
  el.exportButton.disabled = false;
  el.exportButton.title = `Download ${format} data with source and license provenance as JSON`;
  el.exportOriginalButton.disabled = false;
  const baseCaption = local
    ? 'The local water example is for interaction testing only. Coordinates are illustrative, in angstroms, and are not a measured structure.'
    : `Structure text from ${displaySource(record)}. ${text(meta.geometryType, periodicInfo?.kind === 'OPTIMADE XYZ' ? 'source Cartesian geometry; periodicity as declared' : meta.latticeVectors ? 'periodic crystal structure' : 'geometry type not specified')}${meta.geometryUnits || meta.coordinateUnits ? ` · ${meta.geometryUnits || meta.coordinateUnits}` : ''}. Renderer bonds and atom appearance are a visual aid; bond inference and display styling are not evidence.${meta.geometryDimension === 2 ? ' This is a source 2D depiction, not physical 3D geometry or a periodic crystal.' : ''}`;
  const periodicNote = periodicInfo?.error ? ` Periodic parsing unavailable; displaying the original structure. ${periodicInfo.error}` : periodicInfo?.warnings?.length ? ` Periodic note: ${periodicInfo.warnings.join(' ')}` : '';
  el.caption.textContent = `${baseCaption}${periodicNote}${meta.viewerWarning ? ` ${meta.viewerWarning}` : ''}`;
  recordCaption = el.caption.textContent;
  const siteCount = Number(meta.atomCount ?? meta.siteCount);
  $('detail-atoms').textContent = siteCount > 0 ? siteCount.toLocaleString() : 'Count from rendered model';
  $('model-summary').textContent = local ? el.summary.textContent : el.summary.textContent;
  const retrieval = text(record.retrievedAt, text(meta.retrievedAt, ''));
  const extra = [meta.sourceFormat ? `Source format: ${String(meta.sourceFormat)}` : '', retrieval ? `Retrieved: ${retrieval}` : '',
    meta.latticeVectors ? `Lattice vectors: ${JSON.stringify(meta.latticeVectors)} ${text(meta.coordinateUnits, 'units not specified')}` : '',
    Object.hasOwn(meta, 'sourceLatticeVectors') ? `Source lattice vectors (unavailable for cell display): ${JSON.stringify(meta.sourceLatticeVectors)}` : '',
    meta.sourceLatticeVectorsPresence === 'not-supplied' ? 'Source lattice vectors not supplied' : '',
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
  const choices = sourceChoices();
  if (selectedSource && !choices.some(source => source.id === selectedSource)) selectedSource = null;
  if (!choices.length) {
    const empty = document.createElement('div'); empty.className = 'no-results';
    empty.textContent = 'No sources are currently searchable for this data type. The local example remains ready.';
    el.sourceList.append(empty); el.sourceCount.textContent = '0'; updateSearchHint(); return;
  }
  el.sourceCount.textContent = String(choices.length).padStart(2, '0');
  const all = document.createElement('button'); all.type = 'button'; all.className = 'source-row';
  all.setAttribute('aria-pressed', selectedSource === null ? 'true' : 'false');
  const allAvatar = document.createElement('span'); allAvatar.className = 'source-avatar'; allAvatar.textContent = '✧';
  const allCopy = document.createElement('span'); allCopy.className = 'source-copy';
  const allName = document.createElement('span'); allName.className = 'source-name'; allName.textContent = 'All searchable sources';
  const allSub = document.createElement('span'); allSub.className = 'source-sub'; allSub.textContent = `${choices.length} source${choices.length === 1 ? '' : 's'} for this data type`;
  allCopy.append(allName, allSub); all.append(allAvatar, allCopy);
  all.addEventListener('click', () => { selectedSource = null; renderSources(); }); el.sourceList.append(all);
  for (const source of choices) {
    const row = document.createElement('button'); row.type = 'button'; row.className = 'source-row';
    row.setAttribute('aria-pressed', selectedSource === source.id ? 'true' : 'false'); row.dataset.sourceId = source.id;
    const avatar = document.createElement('span'); avatar.className = 'source-avatar'; avatar.textContent = text(source.name, '?').slice(0, 1).toUpperCase();
    const copy = document.createElement('span'); copy.className = 'source-copy';
    const name = document.createElement('span'); name.className = 'source-name'; name.textContent = text(source.name, source.id);
    const sub = document.createElement('span'); sub.className = 'source-sub'; sub.textContent = text(source.family, text(source.description, 'Public structure data'));
    const status = document.createElement('span'); status.className = 'source-status'; status.textContent = text(source.shortStatus, sourceAvailabilityLabel(source));
    copy.append(name, sub, status); row.append(avatar, copy, formatSourceAccess(source));
    row.title = [source.access, source.browser, source.limits, source.license, source.docs ? `Documentation: ${source.docs}` : ''].filter(Boolean).join(' · ');
    row.setAttribute('aria-label', `${text(source.name, source.id)}. ${source.noKey === false ? 'API key required.' : 'No API key required.'} ${text(source.status, '')}`);
    row.addEventListener('click', () => { selectedSource = selectedSource === source.id ? null : source.id; renderSources(); });
    el.sourceList.append(row);
  }
  updateSearchHint();
}

function updateSearchHint() {
  const source = selectedSource ? sourceById(selectedSource) : null;
  el.searchHint.textContent = sourceQueryHint(source, el.searchMode.value === 'broad');
}

function resultLabel(result) {
  const meta = result?.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  return text(result.title, text(meta.title, text(result.id, 'Untitled structure')));
}

function renderResultCards(results, container, related = false) {
  container.replaceChildren();
  if (!Array.isArray(results) || !results.length) return;
  results.forEach((result, index) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'result-card';
    button.setAttribute('aria-pressed', 'false'); button.dataset.resultIndex = String(index);
    const recordId = typeof result?.id === 'string' ? result.id : '';
    const sourceId = sourceIdOf(result);
    const providerRecordId = typeof result?.metadata?.itemId === 'string' ? result.metadata.itemId : '';
    if (recordId) button.dataset.recordId = recordId;
    if (providerRecordId) button.dataset.sourceRecordId = providerRecordId;
    if (sourceId) button.dataset.sourceId = sourceId;
    if (typeof result?.volume?.datasetId === 'string') button.dataset.volumeDatasetId = result.volume.datasetId;
    if (typeof result?.volume?.fieldId === 'string') button.dataset.volumeFieldId = result.volume.fieldId;
    const title = document.createElement('span'); title.className = 'result-title'; title.textContent = resultLabel(result);
    const meta = document.createElement('span'); meta.className = 'result-meta';
    const source = sourceById(sourceIdOf(result)); const formula = recordFormula(result?.metadata) || result?.formula;
    meta.textContent = [formula, source?.name || (typeof result?.source === 'string' ? result.source : ''), typeof result.format === 'string' ? result.format.toUpperCase() : ''].filter(Boolean).join(' · ');
    button.append(title, meta);
    if (recordId) {
      const sourceItem = sourceId === 'iochem-bd-molecular-electronics' && providerRecordId;
      const nomadEntry = sourceId === 'nomad-electronic' || sourceId === 'nomad-molecular-levels';
      const visibleId = sourceItem ? `Item ${providerRecordId}` : `${nomadEntry ? 'Entry' : 'Record'} ${recordId}`;
      const record = document.createElement('span'); record.className = 'result-id'; record.textContent = visibleId;
      button.append(record); button.title = `${sourceItem ? `ioChem-BD item ${providerRecordId}` : nomadEntry ? 'NOMAD entry' : 'Provider record'} ${recordId}`;
    }
    if (related) { button.title = 'Related full-text mention; not verified as an exact chemical identity match.'; button.dataset.matchType = 'related'; }
    button.addEventListener('click', () => void selectResult(result, button));
    container.append(button);
  });
}

function renderResults(results) {
  const related = Array.isArray(results.relatedResults) ? results.relatedResults : [];
  renderResultCards(results, el.resultList);
  el.resultCount.textContent = String(results.length).padStart(2, '0');
  el.tabResultCount.textContent = String(results.length);
  el.relatedSection.hidden = !(el.searchMode.value === 'broad' && related.length);
  renderResultCards(related, el.relatedResults, true);
  if (!results.length) {
    const empty = document.createElement('div'); empty.className = 'no-results'; empty.textContent = related.length && el.searchMode.value === 'broad' ? 'No exact identity matches. Related mentions appear separately below.' : 'No exact identity matches. Use Edit search to review the source query guidance and examples. For text mentions, opt in to full-text mode.'; el.resultList.append(empty); return;
  }
}

function setDiscoveryTab(tab) {
  const showResults = tab === 'results';
  el.searchTab.setAttribute('aria-selected', String(!showResults));
  el.resultsTab.setAttribute('aria-selected', String(showResults));
  el.searchTab.tabIndex = showResults ? -1 : 0;
  el.resultsTab.tabIndex = showResults ? 0 : -1;
  el.searchPane.hidden = showResults;
  el.resultsPane.hidden = !showResults;
  document.querySelector('.sidebar').classList.toggle('results-active', showResults);
}

function invalidateOrbitalLoad() {
  orbitalLoadGeneration++;
  orbitalLoadController?.abort();
  orbitalLoadController = null;
}

async function runSearch(query = el.query.value) {
  const clean = String(query || '').trim().slice(0, MAX_QUERY);
  if (!clean) { el.searchStatus.textContent = 'Enter a name, formula, or record ID to search.'; el.searchStatus.className = 'search-status is-error'; setDiscoveryTab('results'); el.resultsHeading.focus(); return; }
  if (!api || typeof api.searchDatabases !== 'function') { el.searchStatus.textContent = 'Live source clients are unavailable. Check the source catalog and try again.'; el.searchStatus.className = 'search-status is-error'; setDiscoveryTab('results'); el.resultsHeading.focus(); return; }
  // Starting a new search supersedes any result/import operation still waiting
  // to replace the scene. A record already committed remains visible, but an
  // older selection may not later rewrite this search's status or card state.
  recordIntentGeneration++;
  loadController?.abort(); loadController = null;
  const cancelledFieldLoad = el.orbitalMessage.textContent === 'Verifying and loading the source volume…';
  invalidateOrbitalLoad();
  if (cancelledFieldLoad) {
    el.orbitalLoad.disabled = !selectedOrbitalField();
    el.orbitalMessage.textContent = 'Field loading was cancelled because a new search started. The displayed structure remains unchanged.';
    el.orbitalMessage.classList.remove('is-error');
  }
  el.exportButton.disabled = !activeRecord;
  el.overlay.classList.remove('retained-model-error'); el.overlay.hidden = true; el.overlay.replaceChildren();
  searchController?.abort(); searchController = new AbortController(); const controller = searchController;
  setDiscoveryTab('results'); el.resultsTab.focus({ preventScroll: true });
  el.searchTab.disabled = true;
  setState('searching', `Searching ${selectedSource ? sourceById(selectedSource)?.name || 'selected source' : 'all available sources'}.`);
  el.searchStatus.textContent = 'Searching available sources…'; el.searchStatus.className = 'search-status';
  el.resultList.replaceChildren(); el.relatedResults.replaceChildren(); el.relatedSection.hidden = true;
  el.cancelSearch.hidden = false; el.resultCount.textContent = '…'; el.tabResultCount.textContent = '…';
  try {
    const broadText = el.searchMode.value === 'broad';
    const available = sourceChoices();
    const sourceIds = selectedSource && available.some(source => source.id === selectedSource)
      ? [selectedSource] : available.map(source => source.id);
    if (!sourceIds.length) { el.searchStatus.textContent = 'No sources are currently searchable for this data type. The local example remains ready.'; el.searchStatus.className = 'search-status is-error'; el.resultCount.textContent = '0'; el.tabResultCount.textContent = '0'; el.resultsHeading.focus(); setState(activeRecord ? 'rendered' : 'ready'); return; }
    const options = { signal: controller.signal, broadText, sourceIds };
    const results = await api.searchDatabases(clean, options);
    if (controller.signal.aborted) return;
    if (!Array.isArray(results)) throw new Error('The search client returned an invalid response.');
    renderResults(results);
    const partialErrors = Array.isArray(results.errors) ? results.errors : Array.isArray(results.errorspartial) ? results.errorspartial : [];
    const partialNote = partialErrors.length ? ` ${partialErrors.length} source${partialErrors.length === 1 ? '' : 's'} could not be searched: ${formatSourceFailures(partialErrors, sources, 3).text}` : '';
    const relatedCount = Array.isArray(results.relatedResults) ? results.relatedResults.length : 0;
    const sourcePageNote = (Array.isArray(results.sourceTotalHits) ? results.sourceTotalHits : []).flatMap(item => {
      const shown = results.filter(result => sourceIdOf(result) === item.source).length;
      if (!Number.isSafeInteger(item.count) || item.count <= shown || shown === 0) return [];
      const sourceName = sourceById(item.source)?.name || item.source;
      return [`Showing ${shown} of ${item.count} exact matches from ${sourceName}; these are the source's first-page results.`];
    }).join(' ');
    el.searchStatus.textContent = results.length
      ? `${sourcePageNote || `Found ${results.length} exact record${results.length === 1 ? '' : 's'}.`}${relatedCount ? ` Also found ${relatedCount} related full-text mention${relatedCount === 1 ? '' : 's'}, listed separately.` : ''}${partialNote}${partialErrors.length ? '' : ' Select an exact result to load its structure.'}`
      : partialErrors.length ? `No matches returned. ${partialNote}` : 'No exact identity matches. Use Edit search to review the source query guidance and examples. For text mentions, switch to full-text mode.';
    setState(activeRecord ? 'rendered' : 'ready');
    el.resultsHeading.focus();
  } catch (error) {
    if (controller.signal.aborted) return;
    el.resultList.replaceChildren(); el.resultCount.textContent = 'ERR'; el.tabResultCount.textContent = '—';
    const failures = Array.isArray(error?.errors) ? formatSourceFailures(error.errors, sources, 3).text : formatSourceFailure(error, sources);
    el.searchStatus.textContent = `Search failed. ${failures}`; el.searchStatus.className = 'search-status is-error';
    el.resultsHeading.focus();
    setState(activeRecord ? 'rendered' : 'error', 'Search failed. The displayed model, if any, is unchanged.');
  } finally { if (searchController === controller) { searchController = null; el.cancelSearch.hidden = true; el.searchTab.disabled = false; } }
}

async function selectResult(summary, selectedCard) {
  if (!api || typeof api.loadStructure !== 'function') return;
  loadController?.abort(); loadController = new AbortController(); const controller = loadController;
  const intentGeneration = ++recordIntentGeneration;
  const cancelledFieldLoad = el.orbitalMessage.textContent === 'Verifying and loading the source volume…';
  invalidateOrbitalLoad();
  if (cancelledFieldLoad) {
    el.orbitalLoad.disabled = !selectedOrbitalField();
    el.orbitalMessage.textContent = 'A previous field load was cancelled because a different result was selected.';
    el.orbitalMessage.classList.remove('is-error');
  }
  const id = summary.id; const sourceId = sourceIdOf(summary);
  if (!id || !sourceId) { el.searchStatus.textContent = 'This result is missing a source or record ID; it cannot be loaded safely.'; el.searchStatus.className = 'search-status is-error'; return; }
  el.overlay.classList.remove('retained-model-error'); el.overlay.hidden = false; el.overlay.replaceChildren(); const spinner = document.createElement('span'); spinner.className = 'spinner'; spinner.setAttribute('aria-hidden', 'true'); const status = document.createElement('span'); status.textContent = `Loading ${resultLabel(summary)}…`; el.overlay.append(spinner, status);
  el.searchStatus.textContent = `Loading ${resultLabel(summary)}…`; el.searchStatus.className = 'search-status';
  setState('loading', `Loading ${resultLabel(summary)}.`); el.exportButton.disabled = true;
  try {
    const loaded = await api.loadStructure(sourceId, id, { signal: controller.signal, summary });
    if (controller.signal.aborted || intentGeneration !== recordIntentGeneration) return;
    if (loaded.orbitalDataset) registerRuntimeOrbitalDataset(loaded.orbitalDataset);
    const record = inheritBoundSearchFormula(normalizeRecord(loaded), summary);
    if (record.source == null) record.source = sourceId;
    if (summary.matchType === 'exact' && String(record.id) === String(summary.id) && sourceIdOf(record) === sourceId) record.title = resultLabel(summary);
    setState('rendering'); commitRecordReplacingVolume(record);
    let loadedVolume = true;
    if (record.volume) {
      try { loadedVolume = await loadRecordVolume(record.volume); }
      catch (error) { loadedVolume = false; el.orbitalMessage.textContent = messageOf(error); el.orbitalMessage.classList.add('is-error'); }
    }
    if (controller.signal.aborted || loadController !== controller || intentGeneration !== recordIntentGeneration) return;
    for (const item of el.resultsPane.querySelectorAll('.result-card')) item.setAttribute('aria-pressed', String(item === selectedCard));
    const depictionNote = metadataOf(record).geometryDimension === 2 ? ' The source supplies a 2D depiction; its coordinates are not physical 3D distances.' : '';
    el.searchStatus.textContent = loadedVolume ? `Loaded ${record.title || record.id} from ${displaySource(record)}.${depictionNote}` : `Structure loaded; matching source volume could not be displayed. ${el.orbitalMessage.textContent}`;
    el.searchStatus.className = loadedVolume ? 'search-status' : 'search-status is-error';
  } catch (error) {
    if (controller.signal.aborted || intentGeneration !== recordIntentGeneration) return;
    const failureText = formatSourceFailure(error, sources);
    if (activeRecord || activeVolume) {
      const previousLabel = activeRecord
        ? `${text(activeRecord.title, text(activeRecord.id, 'the previously selected record'))} from ${displaySource(activeRecord)}${activeVolume ? ` with ${activeOrbitalField?.displayLabel || activeOrbitalField?.id || 'a scalar field'}` : ''}`
        : `${activeOrbitalField?.displayLabel || activeOrbitalField?.id || 'the retained scalar volume'}${activeOrbitalDataset ? ` from ${activeOrbitalDataset.source?.provider || activeOrbitalDataset.providerId || activeOrbitalDataset.id}` : ' imported locally'}`;
      const notice = document.createElement('span');
      notice.setAttribute('role', 'alert');
      notice.textContent = `Could not load ${resultLabel(summary)}. Still displaying ${previousLabel}; choose a result with usable data to replace it.`;
      el.overlay.replaceChildren(notice); el.overlay.hidden = false; el.overlay.classList.add('retained-model-error');
      setState('rendered', notice.textContent);
    }
    else { el.overlay.classList.remove('retained-model-error'); el.overlay.hidden = false; el.overlay.replaceChildren(); const label = document.createElement('span'); label.textContent = `Could not load this record. ${failureText}`; el.overlay.append(label); setState('load-error', `Could not load ${resultLabel(summary)}. ${failureText}`); }
    el.searchStatus.textContent = `Load failed. ${failureText}`; el.searchStatus.className = 'search-status is-error';
    el.exportButton.disabled = !activeRecord;
  } finally { if (loadController === controller) loadController = null; }
}

async function loadRecordVolume(volumeRef) {
  await orbitalLibraryReady;
  if (!volumeRef || typeof volumeRef.datasetId !== 'string' || typeof volumeRef.fieldId !== 'string') throw new Error('The source volume reference is incomplete.');
  const dataset = orbitalManifest?.datasets?.find(item => item.id === volumeRef.datasetId);
  if (!dataset || !dataset.fields.some(field => field.id === volumeRef.fieldId)) throw new Error('The matching retrieved volume is not in the verified same-origin manifest.');
  el.orbitalPanel.open = true; el.orbitalDataset.value = dataset.id; populateOrbitalFields(dataset); el.orbitalField.value = volumeRef.fieldId;
  const loaded = await loadSelectedOrbital();
  if (!loaded) throw new Error(el.orbitalMessage.textContent || 'Source volume could not be displayed.');
  return true;
}

function exportData() {
  if (!activeRecord || typeof activeRecord.data !== 'string') return;
  const meta = metadataOf(activeRecord);
  const bundle = {
    schema: 'crystal-developer.structure-record.v1', id: activeRecord.id ?? null,
    title: activeRecord.title ?? null,
    source: sourceIdOf(activeRecord) || (activeRecord === localRecord ? 'local-demo' : 'local-file'),
    sourceName: displaySource(activeRecord), format: activeRecord.format,
    data: activeRecord.data, metadata: meta, electronic: activeRecord.electronic ?? null, volume: activeRecord.volume ?? null,
    sourceUrl: safeHttps(activeRecord.sourceUrl), license: activeRecord.license ?? null,
    retrievedAt: activeRecord.retrievedAt ?? meta.retrievedAt ?? null,
    displayGeometry: { sourceSites: periodicStructureInfo(activeRecord)?.count ?? null, repeatedCells: [...appliedRepeat], renderedAtoms: currentAtomCount, sourceRecordPreserved: true, originalUnitCellOutlined: showCell },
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

async function importFile(file, intentGeneration) {
  if (!file) return;
  const extensions = { cif: 'cif', mmcif: 'mmcif', sdf: 'sdf', mol: 'mol', pdb: 'pdb', ent: 'ent', xyz: 'xyz' };
  const extension = file.name.split('.').at(-1)?.toLowerCase(); const format = extensions[extension];
  if (!format) { announce('Choose a .cif, .mmcif, .sdf, .mol, .pdb, .ent, or .xyz text file.'); el.searchStatus.textContent = 'Unsupported file type. Choose CIF, SDF, PDB, or XYZ text.'; el.searchStatus.className = 'search-status is-error'; return; }
  if (file.size > MAX_FILE_BYTES) { announce('The selected file exceeds the 2 MiB limit.'); el.searchStatus.textContent = 'File exceeds the 2 MiB viewer limit.'; el.searchStatus.className = 'search-status is-error'; return; }
  const data = await file.text();
  if (intentGeneration !== recordIntentGeneration) return;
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
    setState('rendering'); commitRecordReplacingVolume(record); el.searchStatus.textContent = 'Imported local text. Source and license are not verified.';
    announce(`Imported ${file.name}, ${currentAtomCount} atoms.`);
  } catch (error) {
    const message = `File could not be rendered: ${messageOf(error)}`;
    el.searchStatus.textContent = message; el.searchStatus.className = 'search-status is-error'; announce(message);
    setState(activeRecord ? 'rendered' : 'load-error', message);
  }
}

function beginLocalImportIntent() {
  // A deliberate local import supersedes pending provider and field requests.
  // Invalid imports still leave the last successfully rendered scene intact.
  loadController?.abort(); loadController = null;
  const cancelledFieldLoad = el.orbitalMessage.textContent === 'Verifying and loading the source volume…';
  invalidateOrbitalLoad();
  if (!activeVolume) el.orbitalLoad.disabled = !selectedOrbitalField();
  if (cancelledFieldLoad) {
    el.orbitalMessage.textContent = 'Field loading was cancelled because a local import was chosen.';
    el.orbitalMessage.classList.remove('is-error');
  }
  el.exportButton.disabled = !activeRecord;
  el.exportOriginalButton.disabled = !activeRecord || typeof activeRecord.data !== 'string';
  el.overlay.classList.remove('retained-model-error'); el.overlay.hidden = true; el.overlay.replaceChildren();
  return ++recordIntentGeneration;
}

function selectedOrbitalDataset() {
  return orbitalManifest?.datasets?.find(dataset => dataset.id === el.orbitalDataset.value) || null;
}

function registerRuntimeOrbitalDataset(dataset) {
  if (!orbitalManifest || dataset?.providerId !== 'iochem-bd-molecular-electronics'
    || !/^iochem-[a-f0-9-]{36}$/iu.test(String(dataset.id || ''))
    || !/^[a-f0-9-]{36}$/iu.test(String(dataset.source?.entryUuid || ''))
    || dataset.id !== `iochem-${dataset.source.entryUuid}` || !Array.isArray(dataset.fields)
    || !dataset.fields.length || dataset.fields.length > 2049
    || !dataset.geometry || typeof dataset.geometry.data !== 'string' || dataset.geometry.units !== 'angstrom'
    || new TextEncoder().encode(dataset.geometry.data).byteLength > 2 * 1024 * 1024
    || !/^https:\/\/iochem-bd\.bsc\.es\//u.test(String(dataset.source?.url || ''))
    || !/^[a-f0-9]{64}$/iu.test(String(dataset.source?.sourceOutputSHA256 || ''))) {
    throw new Error('The on-demand ioChem-BD dataset failed its source and geometry binding checks.');
  }
  const payload = dataset.fields.find(field => field.evaluator?.type === 'stored-gaussian-sp-mo')?.runtimePayload;
  if (!payload || payload.source.itemId !== dataset.source.id
    || String(payload.source.outputSHA256).toLowerCase() !== String(dataset.source.sourceOutputSHA256).toLowerCase()
    || payload.atoms.length !== countFromText(dataset.geometry.data, 'xyz')) throw new Error('The source MO payload does not match its selected Gaussian geometry.');
  const moFields = dataset.fields.filter(field => field.quantity === 'orbital');
  if (!moFields.length || moFields.length !== payload.molecularOrbitals.length
    || moFields.some(field => field.runtimePayload !== payload || field.evaluator?.sourceItemId !== dataset.source.id
      || field.evaluator?.sourceOutputSHA256 !== dataset.source.sourceOutputSHA256
      || !payload.molecularOrbitals.some(orbital => orbital.sourceIndex === field.evaluator.sourceIndex))) {
    throw new Error('The source MO fields do not match the selected Gaussian coefficient table.');
  }
  for (const field of dataset.fields.filter(item => item.remoteSource)) {
    if (field.remoteSource.kind !== 'iochem-cube-gzip' || field.remoteSource.itemUuid !== dataset.source.entryUuid
      || field.quantity !== 'electron-density' || !Number.isSafeInteger(field.remoteSource.expectedBytes)
      || field.remoteSource.expectedBytes < 1 || field.remoteSource.expectedBytes > 12 * 1024 * 1024) {
      throw new Error('The selected source density field is not bound to the same ioChem-BD item.');
    }
  }
  const datasets = orbitalManifest.datasets;
  const keep = datasets.filter(item => item.providerId !== dataset.providerId && item.id !== dataset.id);
  datasets.splice(0, datasets.length, ...keep, dataset);
  for (const option of Array.from(el.orbitalDataset.options)) if (option.value.startsWith('iochem-')) option.remove();
  const option = document.createElement('option'); option.value = dataset.id;
  option.textContent = `${dataset.name} · ${dataset.formula || 'formula not supplied'} · ioChem-BD`;
  el.orbitalDataset.append(option); el.orbitalDataset.value = dataset.id; el.orbitalDataset.disabled = false;
  el.orbitalIsovalue.disabled = false; el.orbitalOpacity.disabled = false;
  el.orbitalStatus.textContent = `${datasets.length} source-attributed datasets · selected ioChem-BD item ${dataset.source.id}`;
}

function selectedOrbitalField(dataset = selectedOrbitalDataset()) {
  return dataset?.fields?.find(field => field.id === el.orbitalField.value) || null;
}

function setOrbitalModeAvailability(field, imported = false) {
  const isOrbital = field?.quantity === 'orbital' || Boolean(field?.orbitalKind);
  const sourceProjector = field?.orbitalKind === 'wannier-function-projector';
  const probabilityAllowed = isOrbital && field?.probabilityAllowed !== false;
  const isDensity = field?.quantity === 'electron-density' || field?.quantity === 'valence-electron-density';
  for (const option of el.orbitalMode.options) {
    if (option.value === 'phase') { option.disabled = !isOrbital && !imported; option.textContent = sourceProjector ? 'Signed Wannier/projector amplitude · sign colors' : imported ? 'Signed scalar · ± surface colors' : 'Signed orbital amplitude · phase colors'; }
    if (option.value === 'probability') { option.disabled = !probabilityAllowed; option.textContent = field?.unitsUnknown ? 'Squared amplitude |ψ|² unavailable · source units not reported' : field?.probabilityAllowed === false ? 'Squared amplitude |ψ|² unavailable for this field' : 'Orbital probability |ψ|²'; }
    if (option.value === 'density') { option.disabled = !isDensity && !imported; option.textContent = imported ? 'Positive imported scalar · no density claim' : 'Electron density · positive'; }
    if (option.value === 'cloud') option.disabled = !viewer || typeof viewer.addVolumetricRender !== 'function';
  }
  const valid = Array.from(el.orbitalMode.options).find(option => option.value === el.orbitalMode.value && !option.disabled);
  if (!valid) el.orbitalMode.value = isDensity ? 'density' : 'phase';
  el.orbitalCloudNote.hidden = el.orbitalMode.value !== 'cloud';
}

function isStoredGaussianOrbital(field) {
  return ['stored-gaussian-sp-mo', 'stored-qh9-rhf-mo'].includes(field?.evaluator?.type);
}

function isStoredCalculatedField(field) {
  return isStoredGaussianOrbital(field) || field?.evaluator?.type === 'stored-qh9-ccsd-density';
}

function populateOrbitalFields(dataset) {
  el.orbitalField.replaceChildren();
  if (!dataset) {
    const option = document.createElement('option'); option.value = ''; option.textContent = 'Choose a source field'; el.orbitalField.append(option); el.orbitalField.disabled = true; el.orbitalLoad.disabled = true; return;
  }
  for (const field of dataset.fields) {
    const option = document.createElement('option'); option.value = field.id;
    const identity = isStoredGaussianOrbital(field)
      ? `${field.evaluator.type === 'stored-qh9-rhf-mo' ? 'Source RHF MO' : 'Source MO'} ${field.evaluator.sourceIndex} · source occupation ${field.sourceOccupation ?? field.occupancyMarker ?? 'not supplied'} · ${field.sourceEigenvalue != null ? `source eigenvalue ${field.sourceEigenvalue} ${field.sourceEnergyUnits || '(source units)'}` : 'source eigenvalue not supplied'}`
      : field.orbitalKind ? `${field.displayLabel || field.label} · ${field.unitsUnknown ? 'units not reported' : field.units || 'units not supplied'}`
      : field.quantity === 'orbital' ? `${field.label} · ${field.occupation ?? 'occupation not supplied'} e⁻ · ${field.spin || 'spin not supplied'} spin · ${field.energyEV ?? 'energy not supplied'} eV`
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
  if (!Number.isSafeInteger(count) || count !== grid.atoms.length) throw new Error('Volume atom block does not match its source geometry atom count.');
  const symbols = ['','H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  for (let index = 0; index < count; index++) {
    const fields = lines[index + 2]?.trim().split(/\s+/) || [];
    const expected = grid.atoms[index];
    const coordinates = fields.slice(1, 4).map(Number);
    if (fields[0] !== symbols[expected.atomicNumber] || coordinates.length !== 3 || coordinates.some((value, axis) => !Number.isFinite(value) || Math.abs(value - expected.position[axis]) > 2e-5)) throw new Error(`Volume atom ${index + 1} does not match the source geometry.`);
  }
}

function updateOrbitalProvenance(dataset, field, { imported = false } = {}) {
  el.orbitalLegend.hidden = false;
  const orbital = field?.quantity === 'orbital' || Boolean(field?.orbitalKind);
  const sourceProjector = field?.orbitalKind === 'wannier-function-projector';
  el.orbitalLegendSwatches.hidden = !((orbital || imported) && el.orbitalMode.value === 'phase');
  if (el.orbitalMode.value === 'phase' && el.orbitalLegendSwatches.childNodes.length >= 4) {
    el.orbitalLegendSwatches.childNodes[1].textContent = imported ? ' positive scalar' : sourceProjector ? ' positive sign' : ' positive phase';
    el.orbitalLegendSwatches.childNodes[3].textContent = imported ? ' negative scalar' : sourceProjector ? ' negative sign' : ' negative phase';
  }
  const source = dataset?.source || dataset?.provenance || {};
  const references = Array.isArray(dataset?.references) ? dataset.references.filter(value => typeof value === 'string' && value.trim()) : [];
  const sourceText = dataset ? [source.provider, source.name, source.recordId, source.doi, source.license, dataset.geometryLicense, dataset.provenance?.description || dataset.provenance, references.join(', ')].filter(value => typeof value === 'string' && value.trim()).join(' · ')
    : imported ? 'User-supplied local volume · provenance not assessed' : 'Source volume';
  const quantityLabel = el.orbitalMode.value === 'probability' ? 'squared supplied amplitude |ψ|² (not a normalized probability)' : field?.orbitalKind ? `${field.orbitalKind} amplitude` : field?.quantity || (imported ? 'user-imported scalar field' : 'scalar field');
  const orbitalDetails = isStoredGaussianOrbital(field)
    ? `${field.evaluator.type === 'stored-qh9-rhf-mo' ? 'source RHF spatial MO' : 'source MO'} ${field.evaluator.sourceIndex}; ${field.evaluator.type === 'stored-qh9-rhf-mo' ? `source occupation ${field.sourceOccupation ?? 'not supplied'}` : `source occupancy marker ${field.occupancyMarker || 'not supplied'}`}; ${field.sourceEigenvalue != null ? `source eigenvalue ${field.sourceEigenvalue} ${field.sourceEnergyUnits || '(source units)'}` : 'source eigenvalue not supplied'}; ${field.sourceSpinInfo || 'per-orbital spin labels not supplied'}`
    : field?.orbitalKind ? text(field.displayLabel, text(field.label, 'Source field label not supplied'))
    : field?.quantity === 'orbital' ? [field.orbitalIndex != null && `MO ${field.orbitalIndex}`, field.energyEV != null && `${field.energyEV} eV`, field.occupation != null && `occupation ${field.occupation}`, field.spin && `${field.spin} spin`].filter(Boolean).join(' · ') : '';
  const unitsBasis = field?.unitsUnknown ? 'Source did not report scalar amplitude units; normalization is not assessed.'
    : typeof field?.unitsBasis === 'string' && field.unitsBasis.trim() ? `Units basis: ${field.unitsBasis.trim()}` : '';
  const spatialUnitsBasis = field?.spatialUnits ? `Grid spatial units: ${field.spatialUnits}${field.spatialUnitsBasis || field.spatialUnitsConfidence ? ` (${field.spatialUnitsBasis || field.spatialUnitsConfidence})` : ''}` : '';
  const geometryUnits = dataset?.geometry?.units ? `Paired geometry displayed in ${dataset.geometry.units}.` : '';
  const densityConvention = dataset?.providerId === 'iochem-bd-molecular-electronics'
    && field?.quantity === 'electron-density'
    ? [field.sourceDensityConvention, field.sourceHeader && `Source CUBE header: ${field.sourceHeader}.`, field.unitsBasis]
      .filter(value => typeof value === 'string' && value.trim()).join(' ')
    : dataset?.providerId === 'materials-cloud-electron-density'
    && (field?.quantity === 'electron-density' || field?.quantity === 'valence-electron-density')
    ? 'All-electron versus valence-electron convention remains unresolved in the source record.' : '';
  el.orbitalProvenance.textContent = `${imported ? 'Local import' : `${dataset?.name || dataset?.id}${dataset?.method ? ` · ${dataset.method}` : ''}`} · ${quantityLabel} · ${volumeUnits()}${unitsBasis ? ` · ${unitsBasis}` : ''}${spatialUnitsBasis ? ` · ${spatialUnitsBasis}` : ''}${geometryUnits ? ` · ${geometryUnits}` : ''}${densityConvention ? ` · ${densityConvention}` : ''}${orbitalDetails ? ` · ${orbitalDetails}` : ''}${sourceText ? ` · ${sourceText}` : ''}`;
}

async function loadSelectedOrbital() {
  const dataset = selectedOrbitalDataset(); const field = selectedOrbitalField(dataset);
  if (!dataset || !field) return false;
  invalidateOrbitalLoad();
  const generation = orbitalLoadGeneration;
  const controller = new AbortController();
  orbitalLoadController = controller;
  const previous = { dataset: activeOrbitalDataset, field: activeOrbitalField, volume: activeVolume, imported: importedVolume };
  let renderAttempted = false;
  el.orbitalLoad.disabled = true; el.orbitalMessage.textContent = 'Verifying and loading the source volume…'; el.orbitalMessage.classList.remove('is-error');
  try {
    if (dataset.geometry.sha256) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataset.geometry.data));
      const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (hash.toLowerCase() !== String(dataset.geometry.sha256).toLowerCase()) throw new Error('Source geometry integrity check failed.');
    }
    const loaded = await loadOrbitalField(dataset, field, { signal: controller.signal });
    if (generation !== orbitalLoadGeneration || selectedOrbitalDataset()?.id !== dataset.id || selectedOrbitalField()?.id !== field.id) throw new Error('Dataset or field selection changed while the volume was loading.');
    const fieldGeometry = loaded.sourceGeometry || dataset.geometry;
    const geometryText = fieldGeometry.data;
    if (loaded.grid.voxelCount > 300_000) throw new Error('This field exceeds the 300,000 voxel interactive surface limit.');
    assertFieldGeometryMatches(fieldGeometry, loaded.grid);
    const count = countFromText(geometryText, 'xyz');
    if (!count || count > MAX_ATOMS) throw new Error('Source geometry has an unsupported atom count.');
    const sourceInfo = dataset.source || {};
    const references = Array.isArray(dataset.references) ? dataset.references.filter(value => typeof value === 'string') : [];
    const provenance = dataset.provenance || {};
    const sourceName = text(sourceInfo.provider, text(sourceInfo.name, text(dataset.providerId, 'Electronic-data source')));
    const description = [provenance.description || dataset.description, `Source-acquired ${field.quantity} volume paired with its own source geometry frame.`, sourceInfo.recordId && `Source record ${sourceInfo.recordId}`, sourceInfo.doi && `DOI ${sourceInfo.doi}`].filter(Boolean).join(' ');
    const record = normalizeRecord({ id: sourceInfo.entryUuid || `${dataset.providerId || 'source'}-${dataset.id}`, source: dataset.providerId || 'Source-acquired electronic data', title: `${dataset.name || dataset.id} · source geometry`, format: 'xyz', data: geometryText,
      license: text(sourceInfo.license, text(dataset.license, text(dataset.geometryLicense, text(dataset.dataLicense, 'Source license not supplied')))), sourceUrl: safeHttps(sourceInfo.url || provenance.sourceUrl),
      metadata: { formula: dataset.formula, atomCount: count, geometryType: Array.isArray(fieldGeometry.latticeVectorsAngstrom) ? 'source periodic crystal geometry' : 'source geometry', geometryUnits: fieldGeometry.units,
        ...(Array.isArray(fieldGeometry.latticeVectorsAngstrom) ? { latticeVectors: fieldGeometry.latticeVectorsAngstrom, coordinateUnits: 'angstrom' } : {}),
        description, provenance: [provenance.kind, provenance.description, sourceName, sourceInfo.id, sourceInfo.doi, sourceInfo.license, sourceInfo.creators?.join?.(', '), provenance.changes, dataset.license, dataset.geometryLicense, dataset.dataLicense || orbitalManifest?.dataLicense, references.join(', '), dataset.method, dataset.basis].filter(Boolean).join(' · '),
        geometryLicense: dataset.geometryLicense || null, dataLicense: dataset.dataLicense || orbitalManifest?.dataLicense || null, references,
        quantity: field.quantity, fieldId: field.id, orbitalIndex: field.orbitalIndex ?? field.evaluator?.sourceIndex ?? null,
        sourceOccupancyMarker: field.occupancyMarker || null, sourceOccupation: field.sourceOccupation ?? null,
        sourceSpinInfo: field.sourceSpinInfo || null, sourceEigenvalue: field.sourceEigenvalue ?? null,
        sourceEnergyUnits: field.sourceEnergyUnits || null, occupation: field.occupation, spin: field.spin,
        energyEV: field.energyEV, fieldUnits: field.units, fieldUnitsBasis: field.unitsBasis || null,
        sourceGeometryFrame: fieldGeometry.frameDescription || fieldGeometry.sourceGeometryFrame || null,
        sourceDensityHeader: loaded.sourceSampling?.sourceHeader || null, sourceDensitySampling: loaded.sourceSampling || null,
        sourceDensityDownload: loaded.sourceDownload || null } });
    const displayedDataset = fieldGeometry === dataset.geometry ? dataset : { ...dataset, geometry: fieldGeometry };
    const displayedField = loaded.sourceDownload ? { ...field, sourceDownload: loaded.sourceDownload, sourceSampling: loaded.sourceSampling } : field;
    activeOrbitalDataset = displayedDataset; activeOrbitalField = displayedField; activeVolume = loaded; importedVolume = false; importedDatasetIndex = 0;
    showCell = Boolean(fieldGeometry.latticeVectorsAngstrom); el.cellToggle.checked = showCell;
    setOrbitalModeAvailability(displayedField);
    if (isStoredCalculatedField(field)) {
      const range = volumeRange(loaded.grid.values);
      const displayScale = Math.max(Math.abs(range.min), Math.abs(range.max));
      const defaultIsovalue = Number(field.defaultIsovalue);
      if (defaultIsovalue > 0) setOrbitalIsovalue(defaultIsovalue, volumeUnits());
      else if (displayScale > 0) setOrbitalIsovalue(displayScale * 0.05, volumeUnits());
    }
    if (field.unitsUnknown === true && !(field.defaultIsovalue > 0)
      && (field.quantity === 'orbital' || Boolean(field.orbitalKind))) {
      const range = volumeRange(loaded.grid.values);
      const displayScale = Math.max(Math.abs(range.min), Math.abs(range.max));
      if (range.min < 0 && range.max > 0 && displayScale > 0) setOrbitalIsovalue(displayScale * 0.05, volumeUnits());
    }
    updateOrbitalProvenance(displayedDataset, displayedField);
    el.orbitalIsovalue.disabled = false; el.orbitalOpacity.disabled = false;
    setState('rendering'); renderAttempted = true; commitRecord(record);
    el.orbitalExport.disabled = false; el.orbitalClear.disabled = false;
    el.orbitalMessage.textContent = `${field.label} loaded with its matching ${fieldGeometry.units} source geometry. Grid: ${loaded.grid.dimensions.join(' × ')} voxels.`;
    announce(`Loaded ${field.label} for ${dataset.name || dataset.id} with its matching source geometry.`);
    return true;
  } catch (error) {
    if (generation !== orbitalLoadGeneration) return false;
    activeVolume = previous.volume; activeOrbitalDataset = previous.dataset; activeOrbitalField = previous.field; importedVolume = previous.imported;
    if (renderAttempted && activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch { /* Keep the selected source model if field recovery fails. */ } }
    el.orbitalMessage.textContent = messageOf(error); el.orbitalMessage.classList.add('is-error');
    return false;
  } finally {
    if (generation === orbitalLoadGeneration) {
      if (orbitalLoadController === controller) orbitalLoadController = null;
      el.orbitalLoad.disabled = false;
    }
  }
}

function geometryFromCube(grid) {
  if (!grid.atoms.length) return null;
  const symbols = ['','H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  return `${grid.atoms.length}\nImported from CUBE volumetric atom block; coordinates converted to angstrom.\n${grid.atoms.map(atom => `${symbols[atom.atomicNumber] || `E${atom.atomicNumber}`} ${atom.position.map(value => value.toFixed(8)).join(' ')}`).join('\n')}\n`;
}

async function importVolumeFile(file, intentGeneration) {
  if (!file) return;
  el.orbitalMessage.textContent = 'Parsing local volume with byte, grid and value limits…'; el.orbitalMessage.classList.remove('is-error');
  try {
    if (file.size > VOLUME_LIMITS.maxTextBytes) throw new Error('Compressed volume exceeds the 32 MiB limit.');
    const loaded = await decodeVolumeFile(file);
    if (intentGeneration !== recordIntentGeneration) return;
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
      showSupercell = false; appliedRepeat = [1, 1, 1]; periodicReplicaCount = 1; [el.repeatX, el.repeatY, el.repeatZ].forEach(input => { input.value = '1'; }); el.repeatApply.disabled = true; el.repeatReset.disabled = true;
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
    if (!activeRecord) {
      cameraManuallyAdjusted = false;
      viewer.zoomTo();
      standaloneVolumeCameraView = typeof viewer.getView === 'function' ? [...viewer.getView()] : null;
      standaloneVolumeCameraDistance = typeof viewer.getPerceivedDistance === 'function' ? viewer.getPerceivedDistance() : null;
      standaloneVolumeReferenceBounds = fullGridVolumeBounds(activeVolume.grid);
      fitVolumeCameraToCanvas();
      viewer.render();
      setState('rendered', 'Standalone scalar volume displayed without a structure.');
    }
    el.orbitalMessage.textContent = `Imported ${loaded.format.toUpperCase()} scalar field (${loaded.grid.dimensions.join(' × ')}; ${loaded.grid.voxelCount.toLocaleString()} voxels). ${datasetCount > 1 ? 'Select a dataset ID.' : geometry ? 'Structure atoms came from this CUBE.' : 'No structure geometry was supplied; volume displayed alone.'}`;
  } catch (error) { el.orbitalMessage.textContent = messageOf(error); el.orbitalMessage.classList.add('is-error'); }
}

function clearActiveVolume({ preserveStructureState = false } = {}) {
  invalidateOrbitalLoad();
  const hadVolume = Boolean(activeVolume);
  if (activeVolumeShapes.length && viewer && typeof viewer.removeShape === 'function') for (const shape of activeVolumeShapes) viewer.removeShape(shape);
  else if (activeVolumeShapes.length && viewer && typeof viewer.removeAllShapes === 'function') viewer.removeAllShapes();
  activeVolumeShapes = []; activeVolumeRendererGeometry = null; activeVolumeCameraSpec = null; volumeSurfaceCount = 0; activeVolume = null; activeOrbitalDataset = null; activeOrbitalField = null; importedVolume = false;
  standaloneVolumeCameraView = null; standaloneVolumeCameraDistance = null; standaloneVolumeReferenceBounds = null;
  el.orbitalExport.disabled = true; el.orbitalClear.disabled = true; el.orbitalLegend.hidden = true;
  el.orbitalMessage.textContent = 'Volume field cleared.'; el.orbitalMessage.classList.remove('is-error');
  const periodic = activeRecord ? periodicStructureInfo(activeRecord) : null;
  if (!preserveStructureState) {
    showSupercell = false; appliedRepeat = [1, 1, 1];
    [el.repeatX, el.repeatY, el.repeatZ].forEach(input => { input.value = '1'; });
    periodicReplicaCount = periodic?.count || 1;
    el.repeatApply.disabled = !periodic?.structure; el.repeatReset.disabled = !periodic?.structure;
  }
  if (activeRecord && hadVolume) { try { renderRecord(activeRecord, { fit: !cameraManuallyAdjusted }); } catch (error) { el.orbitalMessage.textContent = messageOf(error); } }
  else if (activeRecord) { if (showCell) drawCell(); viewer.render(); }
  updateTestingHook();
}

function commitRecordReplacingVolume(record) {
  const previousVolume = {
    dataset: activeOrbitalDataset, field: activeOrbitalField, volume: activeVolume, imported: importedVolume,
    datasetIndex: importedDatasetIndex, mode: el.orbitalMode.value, isovalue: el.orbitalIsovalue.value,
    opacity: el.orbitalOpacity.value, showAtoms: el.orbitalShowAtoms.checked,
    cameraView: viewer && typeof viewer.getView === 'function' ? [...viewer.getView()] : null,
    resetCameraView: initialCameraView ? [...initialCameraView] : null,
    structureCameraView: baseStructureCameraView ? [...baseStructureCameraView] : null,
    structureCameraDistance: baseStructureCameraDistance,
    standaloneCameraView: standaloneVolumeCameraView ? [...standaloneVolumeCameraView] : null,
    standaloneCameraDistance: standaloneVolumeCameraDistance,
    standaloneReferenceBounds: standaloneVolumeReferenceBounds,
    panelOpen: el.orbitalPanel.open, loadDisabled: el.orbitalLoad.disabled,
    exportDisabled: el.orbitalExport.disabled, clearDisabled: el.orbitalClear.disabled,
    message: el.orbitalMessage.textContent, messageError: el.orbitalMessage.classList.contains('is-error'),
  };
  clearActiveVolume({ preserveStructureState: true });
  try { commitRecord(record); }
  catch (error) {
    activeOrbitalDataset = previousVolume.dataset; activeOrbitalField = previousVolume.field;
    activeVolume = previousVolume.volume; importedVolume = previousVolume.imported; importedDatasetIndex = previousVolume.datasetIndex;
    initialCameraView = previousVolume.resetCameraView;
    baseStructureCameraView = previousVolume.structureCameraView;
    baseStructureCameraDistance = previousVolume.structureCameraDistance;
    standaloneVolumeCameraView = previousVolume.standaloneCameraView;
    standaloneVolumeCameraDistance = previousVolume.standaloneCameraDistance;
    standaloneVolumeReferenceBounds = previousVolume.standaloneReferenceBounds;
    el.orbitalPanel.open = previousVolume.panelOpen;
    el.orbitalMode.value = previousVolume.mode; el.orbitalIsovalue.value = previousVolume.isovalue;
    el.orbitalOpacity.value = previousVolume.opacity; el.orbitalShowAtoms.checked = previousVolume.showAtoms;
    el.orbitalLoad.disabled = previousVolume.loadDisabled; el.orbitalExport.disabled = previousVolume.exportDisabled;
    el.orbitalClear.disabled = previousVolume.clearDisabled; el.orbitalMessage.textContent = previousVolume.message;
    el.orbitalMessage.classList.toggle('is-error', previousVolume.messageError);
    setOrbitalModeAvailability(previousVolume.field, previousVolume.imported);
    updateOrbitalProvenance(previousVolume.dataset, previousVolume.field, { imported: previousVolume.imported });
    try {
      if (activeRecord && activeVolume) renderRecord(activeRecord, { fit: false });
      else if (activeVolume) refreshActiveVolume();
    } catch { /* The original scene remains the recovery target. */ }
    if (previousVolume.cameraView && viewer && typeof viewer.setView === 'function') { viewer.setView([...previousVolume.cameraView]); viewer.render(); }
    el.orbitalPanel.open = previousVolume.panelOpen;
    el.orbitalMessage.textContent = previousVolume.message; el.orbitalMessage.classList.toggle('is-error', previousVolume.messageError);
    el.orbitalLoad.disabled = previousVolume.loadDisabled; el.orbitalExport.disabled = previousVolume.exportDisabled;
    el.orbitalClear.disabled = previousVolume.clearDisabled;
    updateTestingHook();
    throw error;
  }
}

function exportOrbitalData() {
  if (!activeVolume) return;
  const mode = el.orbitalMode.value;
  const displayValues = fieldSlice(activeVolume, importedVolume ? importedDatasetIndex : 0, mode === 'probability');
  const bundle = { schema: 'crystal-developer.volume-field.v1', dataset: activeOrbitalDataset ? { id: activeOrbitalDataset.id, providerId: activeOrbitalDataset.providerId || null, name: activeOrbitalDataset.name, formula: activeOrbitalDataset.formula, source: activeOrbitalDataset.source || null, geometry: activeOrbitalDataset.geometry, provenance: activeOrbitalDataset.provenance || null, license: activeOrbitalDataset.license || activeOrbitalDataset.source?.license || null, references: Array.isArray(activeOrbitalDataset.references) ? activeOrbitalDataset.references : [] } : null,
    field: activeOrbitalField || { quantity: 'user-imported scalar field', fileFormat: activeVolume.format }, grid: { dimensions: activeVolume.grid.dimensions, origin: activeVolume.grid.origin, axes: activeVolume.grid.axes, coordinateUnits: activeVolume.grid.units, valueUnits: volumeUnits() },
    originalText: activeVolume.text, displayedVolumeText: fieldVolumeText(displayValues, mode), displayedValuesExported: true,
    display: { mode, isovalue: Number(el.orbitalIsovalue.value), valueUnits: volumeUnits(), opacity: Number(el.orbitalOpacity.value) },
    sourceValueUnits: importedVolume ? null : activeOrbitalField?.units || null, notice: importedVolume ? 'User-supplied volume; source and rights were not assessed.' : `${activeOrbitalDataset?.provenance?.kind || 'Source-provided field'}; paired with the source geometry and shown with its recorded provenance.` };
  const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json;charset=utf-8' }); const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = `${String(activeOrbitalDataset?.id || 'local-volume').replace(/[^a-zA-Z0-9._-]/g, '_')}-volume.json`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function initializeOrbitalLibrary() {
  try {
    const manifest = await loadOrbitalLibrary();
    renderPublicAvailability(manifest, $('orbital-withheld-panel'), $('orbital-withheld-list'));
    orbitalManifest = manifest;
    el.orbitalDataset.replaceChildren();
    for (const dataset of orbitalManifest.datasets) { const option = document.createElement('option'); option.value = dataset.id; option.textContent = `${dataset.name || dataset.id} · ${dataset.formula || 'formula not supplied'} · ${dataset.source?.provider || dataset.providerId || 'source record'}`; el.orbitalDataset.append(option); }
    el.orbitalDataset.disabled = !orbitalManifest.datasets.length;
    populateOrbitalFields(selectedOrbitalDataset());
    el.orbitalStatus.textContent = orbitalManifest.datasets.length ? `${orbitalManifest.datasets.length} source-attributed datasets` : 'No source fields are available.';
    el.orbitalIsovalue.disabled = !orbitalManifest.datasets.length; el.orbitalOpacity.disabled = !orbitalManifest.datasets.length;
  } catch (error) {
    el.orbitalStatus.textContent = 'Source field library unavailable.';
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
  const periodic = activeRecord ? periodicStructureInfo(activeRecord) : null;
  const sourceCell = periodic?.structure?.cell || null;
  const displayVectors = sourceCell?.vectors?.map((vector, axis) => vector.map(value => value * appliedRepeat[axis])) || null;
  const displayCell = displayVectors ? validateCell(displayVectors) : null;
  const electronicSegments = activeElectronic?.bands?.flatMap(channel => channel.segments || []) || [];
  const bandLineCount = electronicSegments.reduce((total, segment) => total + Math.min(...(segment.energies || []).map(row => row.length)), 0);
  const bandPointCount = electronicSegments.reduce((total, segment) => total + (segment.kpoints?.length || 0) * Math.min(...(segment.energies || []).map(row => row.length)), 0);
  const dosPointCount = activeElectronic?.dos?.reduce((total, channel) => total + (channel.values?.length || 0), 0) || 0;
  const molecularLevelRowsCount = molecularLevelRows(activeElectronic).length;
  const molecularWindow = molecularLevelRowsCount ? molecularLevelWindow(molecularLevelRows(activeElectronic), currentMolecularLevelWindow()) : null;
  globalThis.__dataViewerState = Object.freeze({ status: state, selectedSource: activeSourceId(activeRecord), searchSource: selectedSource, viewerMode,
    recordId: activeRecord?.id ?? null, sourceUrl: activeRecord ? safeHttps(activeRecord.sourceUrl) : null,
    format: activeRecord?.format || null, atomCount: currentAtomCount, sourceName: activeRecord ? displaySource(activeRecord) : null,
    periodicDisplay: Object.freeze({ repeated: showSupercell, cells: [...appliedRepeat], sourceCellAtoms: periodicStructureInfo(activeRecord)?.count || 0, atomCount: currentAtomCount, replicaGeometryCount: periodicReplicaCount, unitCellOutline: showCell }),
    lattice: Object.freeze({ sourceSiteCount: periodic?.structure?.sites?.length ?? null, repeat: [...appliedRepeat], sourceCell, displayCell, warnings: periodic?.warnings || (periodic?.error ? [periodic.error] : []) }),
    electronic: Object.freeze({ hasBands: Boolean(electronicSegments.length), segmentCount: electronicSegments.length, bandLineCount, bandPointCount,
      kind: activeElectronic?.kind || null, hasMolecularLevels: molecularLevelRowsCount > 0, molecularLevelCount: molecularLevelRowsCount,
      sourceMolecularLevelCount: activeElectronic?.kind === 'molecular-levels' ? activeElectronic.sourceLevelCount : null,
      sourceChannelCount: activeElectronic?.kind === 'molecular-levels' ? activeElectronic.levels.length : null,
      sourceSpinLabels: activeElectronic?.kind === 'molecular-levels' ? activeElectronic.levels.map((channel) => channel.sourceSpinChannel ?? null) : null,
      molecularVisibleLevels: molecularWindow?.visible ?? 0, molecularClippedLevels: molecularWindow?.clipped ?? 0,
      molecularWindow: molecularWindow ? Object.freeze({ sourceRangeEV: [molecularWindow.min, molecularWindow.max], displayRangeEV: [molecularWindow.lower, molecularWindow.upper], invalid: molecularWindow.invalid }) : null,
      sourceCalculationPath: activeElectronic?.sourceCalculationPath || null, sourceSystemRef: activeElectronic?.sourceSystemRef || null,
      sourceSystemType: activeElectronic?.sourceSystemType || null, sourceEnergyUnits: activeElectronic?.sourceEnergyUnits || null,
      sourceEnergyReference: activeElectronic?.sourceEnergyReference ?? null,
      sourceSystemEntryId: activeElectronic?.sourceSystemEntryId || null,
      sourceProgram: activeRecord?.metadata?.programName || null,
      molecularProvenance: activeElectronic?.kind === 'molecular-levels' ? Object.freeze({ energyEntryId: activeRecord?.metadata?.sourceEnergyEntryId || null, energyUploadId: activeRecord?.metadata?.sourceEnergyUploadId || null,
        geometryEntryId: activeRecord?.metadata?.sourceGeometryEntryId || null, geometryUploadId: activeRecord?.metadata?.sourceGeometryUploadId || null,
        geometrySourceUrl: activeRecord?.metadata?.sourceGeometryUrl || null, geometryMainfile: activeRecord?.metadata?.sourceGeometryMainfile || null,
        energyMainfile: activeRecord?.metadata?.mainfile || null, energyLicense: activeRecord?.metadata?.sourceEnergyLicense || null,
        geometryLicense: activeRecord?.metadata?.sourceGeometryLicense || null, sourceStructuralDimensionality: activeRecord?.metadata?.sourceStructuralDimensionality || null }) : null,
      sourceMethodRef: activeRecord?.metadata?.sourceMethodRef || null,
      molecularPlot: molecularLevelPlotMetrics ? Object.freeze({ ...molecularLevelPlotMetrics }) : null,
      dosCurveCount: activeElectronic?.dos?.length || 0, dosPointCount, energyUnits: activeElectronic?.energyUnits || null, energyReference: activeElectronic?.energyReference || null,
      fermiEVAbsolute: activeElectronic?.fermiEVAbsolute ?? null }),
    orbital: Object.freeze({ fieldType: type, min: minmax?.min ?? null, max: minmax?.max ?? null, isovalue: activeVolume ? Number(el.orbitalIsovalue.value) : null, surfaceCount: volumeSurfaceCount,
      gridDimensions: activeVolume ? [...activeVolume.grid.dimensions] : null, atomCount: currentAtomCount, provenanceSummary,
      datasetId: activeOrbitalDataset?.id || null, providerId: activeOrbitalDataset?.providerId || null, sourceRecordId: activeOrbitalDataset?.source?.id || null,
      sourceDoi: activeOrbitalDataset?.source?.doi || null, sourceLicense: activeOrbitalDataset?.source?.license || activeOrbitalDataset?.license || null,
      provenanceKind: activeOrbitalDataset?.provenance?.kind || null, fieldId: activeOrbitalField?.id || null, fieldQuantity: activeOrbitalField?.quantity || type,
      fieldUnits: activeOrbitalField?.units || null, fieldUnitsBasis: activeOrbitalField?.unitsBasis || null,
      orbitalKind: activeOrbitalField?.orbitalKind || null, displayLabel: activeOrbitalField?.displayLabel || null,
      unitsUnknown: activeOrbitalField?.unitsUnknown === true, probabilityAllowed: activeOrbitalField?.probabilityAllowed !== false,
      spatialUnits: activeOrbitalField?.spatialUnits || null, spatialUnitsBasis: activeOrbitalField?.spatialUnitsBasis || activeOrbitalField?.spatialUnitsConfidence || null,
      rendererGeometry: activeVolumeRendererGeometry ? Object.freeze({ transformKind: activeVolumeRendererGeometry.transformKind, matrix: activeVolumeRendererGeometry.matrix ? [...activeVolumeRendererGeometry.matrix] : null, origin: [...activeVolumeRendererGeometry.origin], basis: activeVolumeRendererGeometry.basis.map(vector => [...vector]), corners: activeVolumeRendererGeometry.corners.map(point => [...point]), mappedAtomCount: activeVolumeRendererGeometry.mappedAtomCount, unmappedAtomCount: activeVolumeRendererGeometry.unmappedAtomCount, atomCount: activeVolumeRendererGeometry.atomCount }) : null }) });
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
    renderSources();
  } catch (error) {
    sources = []; renderSources(); el.searchStatus.textContent = `Source catalogue unavailable: ${messageOf(error)}`; el.searchStatus.className = 'search-status is-error'; setDiscoveryTab('results');
  }
}

el.searchForm.addEventListener('submit', event => { event.preventDefault(); void runSearch(); });
function activateDiscoveryTab(tab) {
  setDiscoveryTab(tab);
  (tab === 'results' ? el.resultsTab : el.searchTab).focus({ preventScroll: true });
}
el.searchTab.addEventListener('click', () => activateDiscoveryTab('search'));
el.resultsTab.addEventListener('click', () => activateDiscoveryTab('results'));
el.editSearch.addEventListener('click', () => { activateDiscoveryTab('search'); el.query.focus({ preventScroll: true }); });
document.querySelector('.discovery-tabs').addEventListener('keydown', event => {
  const tabs = [el.searchTab, el.resultsTab]; const current = tabs.indexOf(document.activeElement);
  if (current < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
  if (!tabs[next].disabled) activateDiscoveryTab(next ? 'results' : 'search');
});
el.searchMode.addEventListener('change', updateSearchHint);
for (const input of [el.levelWindowMin, el.levelWindowMax]) input.addEventListener('input', () => { if (viewerMode === 'molecular-levels') drawElectronicMode(); updateTestingHook(); });
function resetMolecularLevelWindow() {
  el.levelWindowMin.value = '';
  el.levelWindowMax.value = '';
  drawElectronicMode();
  updateTestingHook();
  announce('Showing the full source energy range.');
}
el.levelWindowReset.addEventListener('click', resetMolecularLevelWindow);
el.dataKind.addEventListener('change', () => { if (selectedSource && !sourceChoices().some(source => source.id === selectedSource)) selectedSource = null; renderSources(); el.resultList.replaceChildren(); el.relatedResults.replaceChildren(); el.relatedSection.hidden = true; el.resultCount.textContent = '—'; el.tabResultCount.textContent = '—'; el.searchStatus.textContent = 'Choose a source and search for this data type.'; });
el.cancelSearch.addEventListener('click', () => { searchController?.abort(); searchController = null; el.cancelSearch.hidden = true; el.searchTab.disabled = false; el.resultCount.textContent = '—'; el.tabResultCount.textContent = '—'; el.searchStatus.textContent = 'Search cancelled. No results from this search are shown.'; el.searchStatus.className = 'search-status'; el.resultsHeading.focus(); setState(activeRecord ? 'rendered' : 'ready'); });
el.importButton.addEventListener('click', () => el.fileInput.click());
el.fileInput.addEventListener('change', event => { const file = event.currentTarget.files?.[0]; const intent = file ? beginLocalImportIntent() : null; void importFile(file, intent); event.currentTarget.value = ''; });
el.exportButton.addEventListener('click', exportData);
el.exportOriginalButton.addEventListener('click', exportOriginal);
el.resetButton.addEventListener('click', () => {
  if (viewerMode === 'bands' && activeElectronic) {
    bandRotation = { ...DEFAULT_BAND_ROTATION }; drawElectronicMode(); announce('Band view orientation reset.'); return;
  }
  if (!viewer) return;
  cameraManuallyAdjusted = false;
  if (activeVolume && activeVolumeCameraSpec) fitVolumeCameraToCanvas();
  else if (activeRecord && baseStructureCameraView && typeof viewer.setView === 'function') {
    viewer.setView([...baseStructureCameraView]);
    if (baseStructureCameraDistance > 0 && typeof viewer.setPerceivedDistance === 'function') viewer.setPerceivedDistance(baseStructureCameraDistance);
    initialCameraView = [...baseStructureCameraView];
  } else if (initialCameraView && typeof viewer.setView === 'function') viewer.setView([...initialCameraView]);
  else viewer.zoomTo();
  viewer.render(); announce('Camera view reset.');
});
el.host.addEventListener('keydown', event => {
  if (!viewer) return;
  const axis = ({ ArrowLeft: 'y', ArrowRight: 'y', ArrowUp: 'x', ArrowDown: 'x' })[event.key];
  if (!axis) return;
  cameraManuallyAdjusted = true;
  event.preventDefault();
  viewer.rotate(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -10 : 10, axis);
  viewer.render();
});
for (const eventName of ['pointerdown', 'wheel']) el.host.addEventListener(eventName, () => { cameraManuallyAdjusted = true; }, { passive: true });
el.cellToggle.addEventListener('change', () => { showCell = el.cellToggle.checked; if (activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch (error) { setState('error', messageOf(error)); } } });
el.repeatApply.addEventListener('click', () => {
  try { if (activeVolume) throw new Error('Clear the active volume before repeating its source geometry.'); const requested = [el.repeatX, el.repeatY, el.repeatZ].map(input => Number(input.value)); if (requested.some(value => !Number.isInteger(value) || value < 1 || value > 8)) throw new Error('Cell repeats a, b, and c must each be whole numbers from 1 to 8.'); const previous = appliedRepeat; appliedRepeat = requested; try { expandPeriodicRecord(activeRecord); } catch (error) { appliedRepeat = previous; throw error; } showSupercell = appliedRepeat.some(value => value > 1); renderRecord(activeRecord, { fit: true }); }
  catch (error) { el.caption.textContent = messageOf(error); announce(messageOf(error)); }
});
el.repeatReset.addEventListener('click', () => { appliedRepeat = [1, 1, 1]; [el.repeatX, el.repeatY, el.repeatZ].forEach(input => { input.value = '1'; }); showSupercell = false; if (activeRecord) { try { renderRecord(activeRecord, { fit: true }); } catch (error) { el.caption.textContent = messageOf(error); } } });
document.querySelectorAll('[data-view-mode]').forEach(button => button.addEventListener('click', () => setViewerMode(button.dataset.viewMode)));
let bandDrag = null;
el.electronicPlot.addEventListener('pointerdown', event => { bandDrag = { x: event.clientX, y: event.clientY }; el.electronicPlot.setPointerCapture(event.pointerId); });
el.electronicPlot.addEventListener('pointermove', event => { if (!bandDrag) return; bandRotation = { x: Math.max(-1.4, Math.min(1.4, bandRotation.x + (event.clientY - bandDrag.y) * .008)), y: bandRotation.y + (event.clientX - bandDrag.x) * .008 }; bandDrag = { x: event.clientX, y: event.clientY }; drawElectronicMode(); });
el.electronicPlot.addEventListener('pointerup', () => { bandDrag = null; });
el.electronicPlot.addEventListener('keydown', event => { const amount = event.shiftKey ? .16 : .06; if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') bandRotation.y += event.key === 'ArrowLeft' ? -amount : amount; else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') bandRotation.x = Math.max(-1.4, Math.min(1.4, bandRotation.x + (event.key === 'ArrowUp' ? -amount : amount))); else return; event.preventDefault(); drawElectronicMode(); });
document.querySelectorAll('[data-representation]').forEach(button => button.addEventListener('click', () => {
  representation = button.dataset.representation;
  document.querySelectorAll('[data-representation]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  if (activeRecord) { try { renderRecord(activeRecord, { fit: false }); } catch (error) { setState('error', messageOf(error)); } }
}));
el.orbitalDataset.addEventListener('change', () => { invalidateOrbitalLoad(); if (activeVolume && !importedVolume) clearActiveVolume(); populateOrbitalFields(selectedOrbitalDataset()); });
el.orbitalField.addEventListener('change', () => {
  invalidateOrbitalLoad();
  if (activeVolume && !importedVolume && (activeOrbitalDataset?.id !== selectedOrbitalDataset()?.id || activeOrbitalField?.id !== el.orbitalField.value)) clearActiveVolume();
  if (importedVolume) { importedDatasetIndex = Number(el.orbitalField.value) || 0; refreshActiveVolume(); }
  else { const field = selectedOrbitalField(); el.orbitalLoad.disabled = !field; setOrbitalModeAvailability(field); if (field?.defaultIsovalue > 0) setOrbitalIsovalue(field.defaultIsovalue, field.units); }
});
el.orbitalMode.addEventListener('change', () => {
  if (!importedVolume && (activeOrbitalField?.quantity === 'orbital' || activeOrbitalField?.orbitalKind) && activeOrbitalField.defaultIsovalue > 0) {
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
el.orbitalFileInput.addEventListener('change', event => { const file = event.currentTarget.files?.[0]; const intent = file ? beginLocalImportIntent() : null; void importVolumeFile(file, intent); event.currentTarget.value = ''; });
el.orbitalExport.addEventListener('click', exportOrbitalData);
el.orbitalClear.addEventListener('click', clearActiveVolume);

globalThis.__dataViewer = Object.freeze({
  getState: () => globalThis.__dataViewerState,
  getRendererView: () => viewer && typeof viewer.getView === 'function' ? [...viewer.getView()] : null,
  search: query => runSearch(query),
  loadResult: index => { const card = el.resultList.querySelector(`[data-result-index="${Number(index)}"]`); return card?.click(); },
  loadRecord: async record => {
    const safe = normalizeRecord(record);
    clearActiveVolume({ preserveStructureState: true });
    setState('rendering'); commitRecord(safe);
    if (safe.volume) await loadRecordVolume(safe.volume);
    return globalThis.__dataViewerState;
  },
  selectSource: id => { selectedSource = id || null; renderSources(); },
  cancelSearch: () => { searchController?.abort(); searchController = null; el.cancelSearch.hidden = true; el.searchTab.disabled = false; el.resultCount.textContent = '—'; el.tabResultCount.textContent = '—'; el.searchStatus.textContent = 'Search cancelled. No results from this search are shown.'; setState(activeRecord ? 'rendered' : 'ready'); },
  loadLocalFixture: () => loadLocalExample(),
  loadOrbital: (datasetId, fieldId) => {
    const dataset = orbitalManifest?.datasets?.find(item => item.id === String(datasetId));
    if (!dataset || !dataset.fields.some(field => field.id === String(fieldId))) throw new Error('Unknown dataset or field ID.');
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
orbitalLibraryReady = initializeOrbitalLibrary();
globalThis.addEventListener('pagehide', () => { searchController?.abort(); loadController?.abort(); resizeObserver?.disconnect(); viewer?.clear(); }, { once: true });
