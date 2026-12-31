import { solverRegistry, getSolver as lookupSolver, getCuratedExample, publicSolverList } from './registry.mjs';
import { WITHHELD_PUBLIC_SOLVERS } from './public-runtime-availability.mjs';

// The optional LP route requires an explicit selection and provisioned assets.
// Ordinary directory/catalogue discovery continues to use the default registry.
function selectedLP(id) {
  const params = new URL(location.href).searchParams;
  return id === 'highs-js-bounded-lp' && params.getAll('solver').length === 1
    && params.get('solver') === id && params.getAll('optIn').length === 1
    && params.get('optIn') === 'highs-lp';
}
function selectedWebgpuMd(id) {
  const params = new URL(location.href).searchParams;
  return id === 'webgpu-md-lj-shifted' && params.getAll('solver').length === 1
    && params.get('solver') === id && params.getAll('optIn').length === 1
    && params.get('optIn') === 'webgpu-md';
}
function selectedGpuJs(id) {
  const params = new URL(location.href).searchParams;
  return id === 'gpujs-webgpu-matmul' && params.getAll('solver').length === 1
    && params.get('solver') === id && params.getAll('optIn').length === 1
    && params.get('optIn') === 'gpujs-webgpu';
}
function selectedCafesGpuOrbital(id) {
  const params = new URL(location.href).searchParams;
  return id === 'cafes-qh9-rhf-mo-gpujs' && params.getAll('solver').length === 1
    && params.get('solver') === id && params.getAll('optIn').length === 1
    && params.get('optIn') === 'cafes-qh9-gpujs';
}
function getSolver(id) {
  return lookupSolver(id, { enableHighsLP: selectedLP(id), enableWebgpuMdLJ: selectedWebgpuMd(id),
    enableGpuJsMatmul: selectedGpuJs(id), enableCafesGpuOrbital: selectedCafesGpuOrbital(id) });
}
import { parseJsonInput, selectOpenChemLibConformerView, validateAdapter, validateSolverResult } from './adapter-contract.mjs';
import { cloneSolverResult } from './solver-result-copy.mjs';
import { collectSphereProjectionDiagnostic } from './adapters/sphere-viewer-projection-diagnostic.mjs';
import { firstPartyDebyeDecompositionRows } from './adapters/first-party-debye-point-scattering-adapter.mjs';
import { createOpenMMForceOverlayState, drawOpenMMForceArrows, hasOpenMMForceVectors } from './adapters/openmm-force-view.mjs';
import { selectMolstarTraceView } from './adapters/molstar-view-contract.mjs';
import { downloadSolverResultJson } from './solver-export.mjs';
import { cafesComparisonSummary } from './adapters/cafes-qh9-benchmark-evidence.mjs';

const $ = id => document.getElementById(id);
const el = {
  directory: $('directory'), catalogStatus: $('catalog-status'), researchCatalogue: $('research-catalogue'),
  researchList: $('research-catalogue-list'), researchSummary: $('research-catalogue-title'), archivedResearchList: $('archived-research-candidate-list'), workbench: $('solver-workbench'), title: $('solver-title'),
  description: $('solver-description'), state: $('solver-state'), input: $('input-json'), sample: $('sample-button'),
  curatedExamplePicker: $('curated-example-picker'), curatedExample: $('curated-example'),
  gnmCorrelationControl: $('gnm-correlation-control'), gnmCorrelationReference: $('gnm-correlation-reference'),
  gnmCorrelationHelp: $('gnm-correlation-help'),
  nmaModeControl: $('nmajs-mode-control'), nmaModeChoice: $('nmajs-mode-choice'),
  nmaModeHelp: $('nmajs-mode-help'),
  openMMForceControl: $('openmm-force-control'), openMMForceChoice: $('openmm-force-choice'),
  cafesGpuBenchmarkControl: $('cafes-gpu-benchmark-control'), cafesGpuTwoSample: $('cafes-gpu-two-sample'),
  cafesCaptureTrace: $('cafes-capture-trace'), cafesDownloadTrace: $('cafes-download-trace'),
  cafesTraceStatus: $('cafes-trace-status'),
  cafesSummaryControl: $('cafes-summary-control'), cafesSummary: $('cafes-summary-button'),
  molstarViewControl: $('molstar-trace-view-control'), molstarViewChoice: $('molstar-trace-view-choice'),
  oclViewControl: $('openchemlib-view-control'), oclViewChoice: $('openchemlib-view-choice'),
  run: $('run-button'), cancel: $('cancel-button'), clear: $('clear-button'), status: $('run-status'),
  summary: $('result-summary'), metrics: $('metric-body'), raw: $('raw-output'), rawDetails: $('raw-output-details'),
  debyeOutput: $('debye-decomposition-output'), debyeBody: $('debye-decomposition-body'),
  rotorOutput: $('rotor-output'), rotorLevels: $('rotor-level-body'), rotorGaps: $('rotor-gap-body'),
  export: $('export-button'), evidence: $('evidence-content'), viewerHost: $('viewer-host'), viewerOverlay: $('viewer-overlay'),
  viewerStatus: $('viewer-status'), camera: $('reset-camera'), geometryNote: $('geometry-note'),
};

let activeController = null;
let runGeneration = 0;
let activeResult = null;
let privateCafesTrace = null;
let activeViewKey = null;
let activeMolstarViewKey = null;
let viewer = null;
let resizeObserver = null;
let viewerZoomFactor = 1;
const openMMForceOverlay = createOpenMMForceOverlayState();

function setStatus(message, kind = 'info') {
  el.status.textContent = message;
  el.status.dataset.kind = kind;
}

function cardFor(entry) {
  const article = document.createElement('article');
  article.className = 'solver-card';
  const name = document.createElement('h2'); name.textContent = entry.name;
  const description = document.createElement('p'); description.textContent = entry.description;
  const badges = document.createElement('div'); badges.className = 'solver-meta';
  for (const text of [entry.status, 'JSON input', 'numeric output', '3D view']) {
    const badge = document.createElement('span'); badge.className = 'badge'; badge.textContent = text; badges.append(badge);
  }
  const link = document.createElement('a'); link.href = `?solver=${encodeURIComponent(entry.id)}`; link.textContent = 'Open solver page';
  article.append(name, description, badges, link);
  return article;
}

function showDirectory() {
  const entries = publicSolverList();
  if (!entries.length) {
    el.catalogStatus.textContent = 'No solver is enabled yet. The survey candidates are being checked for direct browser execution, numeric output, 3D output, and source terms before any solver page is activated.';
    el.directory.innerHTML = '<article class="empty-card"><p class="eyebrow">EVIDENCE REVIEW IN PROGRESS</p><h2>No active adapters</h2><p>This directory contains the reusable page shell only. It does not run or claim to implement a molecular solver. A candidate becomes available after its browser path and output behavior are verified and documented.</p></article>';
    return;
  }
  el.catalogStatus.textContent = `${entries.length} solver adapter${entries.length === 1 ? '' : 's'} available.`;
  el.directory.replaceChildren(...entries.map(cardFor));
}

function catalogueCard(candidate, { archived = false } = {}) {
  const article = document.createElement('article'); article.className = 'research-candidate';
  const heading = document.createElement('h3'); heading.textContent = candidate.name;
  const domain = document.createElement('p'); domain.className = 'research-domain'; domain.textContent = candidate.domain;
  const badges = document.createElement('div'); badges.className = 'solver-meta';
  const statuses = { implemented: 'Implemented · runnable here', 'research-only': 'Research only · not integrated', skipped: 'Skipped for this release' };
  const status = document.createElement('span');
  status.className = 'badge research-state ' + (archived ? 'archived' : candidate.implementationStatus);
  status.textContent = archived ? 'Archived history · not a current route' : statuses[candidate.implementationStatus];
  const execution = document.createElement('span'); execution.className = 'badge'; execution.textContent = candidate.execution.replaceAll('-', ' ');
  badges.append(status, execution);
  const reason = document.createElement('p'); reason.className = 'research-reason'; reason.textContent = candidate.reason;
  const proof = document.createElement('p'); proof.className = 'research-proof'; proof.textContent = candidate.proofStatus;
  const links = document.createElement('ul'); links.className = 'research-links';
  for (const item of candidate.primaryLinks) {
    const url = new URL(item.url);
    if (url.protocol !== 'https:') throw new Error('Research catalogue accepts HTTPS links only.');
    const row = document.createElement('li'), link = document.createElement('a');
    link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = item.label; row.append(link); links.append(row);
  }
  article.append(heading, domain, badges, reason, proof, links);
  return article;
}

async function loadResearchCatalogue() {
  try {
    const response = await fetch(new URL('./catalogue.json', import.meta.url), { credentials: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const reader = response.body.getReader(), chunks = []; let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 128_000) { await reader.cancel(); throw new Error('Catalogue exceeds the 128 KB display limit.'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const joined = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
    const raw = new TextDecoder().decode(joined);
    const catalogue = JSON.parse(raw);
    if (catalogue.schema !== 1 || !Array.isArray(catalogue.candidates) || catalogue.candidates.length < 10 || catalogue.candidates.length > 64) {
      throw new Error('Catalogue schema or candidate count is invalid.');
    }
    const ids = new Set();
    for (const candidate of catalogue.candidates) {
      if (!candidate.id || ids.has(candidate.id) || !candidate.name || !candidate.domain || !candidate.reason || !candidate.proofStatus
        || !Array.isArray(candidate.primaryLinks) || !candidate.primaryLinks.length
        || !['implemented', 'research-only', 'skipped'].includes(candidate.implementationStatus)) {
        throw new Error('Catalogue contains an invalid candidate record.');
      }
      ids.add(candidate.id);
    }
    const activeIds = new Set(publicSolverList().map(entry => entry.id));
    const declaredActive = new Set(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented').map(candidate => candidate.id));
    if (activeIds.size !== declaredActive.size || [...activeIds].some(id => !declaredActive.has(id))) {
      throw new Error('Runnable catalogue entries do not match the evidence-backed solver registry.');
    }
    if (!Array.isArray(catalogue.archivedCandidates)) throw new Error('Archived history is invalid.');
    const archivedIds = new Set();
    for (const candidate of catalogue.archivedCandidates) {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error('Archived history contains an invalid record.');
      const timestampValid = typeof candidate.archivedAtUTC === 'string'
        && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(candidate.archivedAtUTC)
        && Number.isFinite(Date.parse(candidate.archivedAtUTC));
      if (typeof candidate.id !== 'string' || !candidate.id || archivedIds.has(candidate.id) || ids.has(candidate.id)
        || typeof candidate.name !== 'string' || !candidate.name
        || typeof candidate.domain !== 'string' || !candidate.domain
        || typeof candidate.execution !== 'string' || !candidate.execution
        || !['implemented', 'research-only', 'skipped'].includes(candidate.implementationStatus)
        || typeof candidate.proofStatus !== 'string' || !candidate.proofStatus
        || typeof candidate.reason !== 'string' || !candidate.reason
        || typeof candidate.archivedReason !== 'string' || !candidate.archivedReason
        || !timestampValid
        || !Array.isArray(candidate.primaryLinks) || candidate.primaryLinks.length < 1
        || candidate.primaryLinks.some(link => !link || typeof link.label !== 'string' || !link.label || typeof link.url !== 'string' || !link.url)) {
        throw new Error('Archived history contains an invalid record.');
      }
      archivedIds.add(candidate.id);
    }
    el.researchSummary.textContent = `Research catalogue · ${catalogue.candidates.length} candidates · ${activeIds.size} runnable here`;
    el.researchList.replaceChildren(...catalogue.candidates.map(catalogueCard));
    el.archivedResearchList.replaceChildren(...catalogue.archivedCandidates.map(candidate => {
      const card = catalogueCard(candidate, { archived: true });
      card.classList.add('archived-research-candidate');
      const archived = document.createElement('p'); archived.className = 'research-proof';
      archived.textContent = `Archived ${candidate.archivedAtUTC.slice(0, 10)}: ${candidate.archivedReason}`;
      card.append(archived); return card;
    }));
  } catch (error) {
    el.researchSummary.textContent = 'Research catalogue unavailable';
    const message = document.createElement('p'); message.className = 'research-error';
    message.textContent = `The source-linked survey could not be loaded: ${error instanceof Error ? error.message : String(error)}`;
    el.researchList.replaceChildren(message);
    el.archivedResearchList.replaceChildren();
  }
}

function renderEvidence(entry) {
  const paragraph = text => { const node = document.createElement('p'); node.textContent = text; return node; };
  const list = document.createElement('ul');
  for (const item of entry.evidence) {
    const row = document.createElement('li');
    const link = document.createElement('a');
    try {
      const url = new URL(item.url);
      if (url.protocol !== 'https:') throw new Error('Only HTTPS evidence links are shown.');
      link.href = url.href;
    } catch { link.href = '#'; }
    link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = item.title;
    row.append(link);
    if (item.checkedAt) { const checked = document.createElement('span'); checked.textContent = ` · checked ${item.checkedAt}`; row.append(checked); }
    list.append(row);
  }
  const children = [paragraph(`Browser execution: ${entry.browserExecution}`), paragraph(`Output evidence: ${entry.outputEvidence}`), list];
  if (entry.licenseNotice) {
    const license = paragraph(entry.licenseNotice);
    if (typeof entry.licenseUrl === 'string' && (entry.licenseUrl.startsWith('../../assets/solvers/') || entry.licenseUrl === '../../LICENSE')) {
      const link = document.createElement('a'); link.href = entry.licenseUrl; link.textContent = ' View bundled license.'; license.append(link);
    }
    children.push(license);
  }
  if (entry.limits?.length) {
    children.push(paragraph('Known limits'));
    const limits = document.createElement('ul');
    for (const item of entry.limits) { const row = document.createElement('li'); row.textContent = item; limits.append(row); }
    children.push(limits);
  }
  el.evidence.replaceChildren(...children);
}

function setupViewer() {
  const lib = globalThis.$3Dmol;
  if (!lib || typeof lib.createViewer !== 'function') throw new Error('The pinned 3Dmol viewer did not load. Numeric adapter output remains available.');
  viewer = lib.createViewer(el.viewerHost, { backgroundColor: '#101a27', antialias: true });
  if (!viewer) throw new Error('The browser could not create a WebGL viewer.');
  resizeObserver = new ResizeObserver(() => { if (viewer) { viewer.resize(); viewer.render(); } });
  resizeObserver.observe(el.viewerHost);
}

function renderStructure(structure, solverId) {
  if (!structure) {
    viewer?.clear();
    el.viewerOverlay.hidden = false;
    el.viewerOverlay.textContent = 'This adapter returned no molecular geometry.';
    el.viewerStatus.textContent = 'NO GEOMETRY';
    el.camera.disabled = true;
    el.geometryNote.textContent = 'No geometry was returned. The numeric result remains available.';
    delete el.viewerHost.dataset.geometryKind;
    return;
  }
  if (!viewer) setupViewer();
  viewer.clear();
  viewer.addModel(structure.data, structure.format);
  const molstarOverlay = solverId === 'molstar-tmalign' && structure.format === 'pdb';
  if (molstarOverlay) {
    const viewKey = activeMolstarViewKey || 'aligned-overlay';
    const refOnly = viewKey === 'reference';
    const movingOnly = viewKey === 'original-moving';
    const refColor = '#45c6e8', movingColor = '#ffad5c';
    viewer.setStyle({}, { sphere: { scale: 0.42, color: refOnly ? refColor : movingOnly ? movingColor : refColor } });
    if (!refOnly && !movingOnly) {
      viewer.setStyle({ chain: 'A' }, { sphere: { scale: 0.42, color: refColor } });
      viewer.setStyle({ chain: 'B' }, { sphere: { scale: 0.42, color: movingColor } });
    }
    el.viewerHost.dataset.geometryKind = viewKey === 'aligned-overlay' ? 'molstar-ca-overlay' : `molstar-ca-${viewKey}`;
  } else {
    viewer.setStyle({}, { stick: { radius: 0.16, colorscheme: 'Jmol' }, sphere: { scale: 0.22, colorscheme: 'Jmol' } });
    delete el.viewerHost.dataset.geometryKind;
  }
  viewer.zoomTo();
  const atomCount = Number(String(structure.data).trim().split(/\s+/u, 1)[0]);
  viewerZoomFactor = Number.isSafeInteger(atomCount) && atomCount > 0
    ? atomCount <= 5 ? 1.9 : atomCount <= 12 ? 1.45 : atomCount <= 40 ? 1.18 : 1
    : 1;
  if (viewerZoomFactor > 1) viewer.zoom(viewerZoomFactor, 0);
  viewer.render();
  el.viewerOverlay.hidden = true;
  el.viewerStatus.textContent = `${structure.format.toUpperCase()} · INTERACTIVE 3D`;
  el.camera.disabled = false;
  el.geometryNote.textContent = molstarOverlay
    ? activeMolstarViewKey === 'reference'
      ? 'Reference C-alpha trace only · cyan · generic CA-only points in the caller input Å convention; no sequence, full-atom structure, or bonds are inferred.'
      : activeMolstarViewKey === 'original-moving'
        ? 'Original moving C-alpha trace only · orange · before the returned rigid transform; generic CA-only points in the caller input Å convention; no sequence, full-atom structure, or bonds are inferred.'
        : activeMolstarViewKey === 'aligned-pairs'
          ? 'Aligned C-alpha pairs only · cyan = source-indexed reference points · orange = transformed moving points; generic CA-only points in the caller input Å convention; no sequence, full-atom structure, or bonds are inferred.'
          : 'CA-only coordinate overlay · cyan = reference · orange = transformed moving · no full-atom structure or bonds are inferred.'
    : `${structure.label || 'Adapter-returned structure'}${structure.units ? ` · Coordinates in ${structure.units}` : ''} · Geometry rendering is for inspection and does not validate the calculation.`;
}

function renderNetwork(network, pairMeasurement = null, forceVectors = null, showForces = false) {
  if (!viewer) setupViewer();
  viewer.clear();
  delete el.viewerHost.dataset.geometryKind;
  network.edges.forEach(([a, b]) => {
    const start = network.nodeCoordinatesAngstrom[a], end = network.nodeCoordinatesAngstrom[b];
    viewer.addLine({ start: { x: start[0], y: start[1], z: start[2] }, end: { x: end[0], y: end[1], z: end[2] }, color: '#8fa7bd', linewidth: 3 });
  });
  const maximum = network.nodeValues ? Math.max(...network.nodeValues, 1e-12) : 1;
  network.nodeCoordinatesAngstrom.forEach((point, index) => {
    const value = network.nodeValues ? network.nodeValues[index] / maximum : 1;
    const color = network.nodeValues ? `#${Math.round(52 + 175 * value).toString(16).padStart(2, '0')}75df` : '#56a9e8';
    viewer.addSphere({ center: { x: point[0], y: point[1], z: point[2] }, radius: 0.22 + 0.24 * Math.sqrt(value), color, opacity: 0.96 });
    viewer.addLabel(network.nodeLabels[index], { position: { x: point[0], y: point[1], z: point[2] }, backgroundColor: '#172b4d', fontColor: '#ffffff', fontSize: 12 });
  });
  if (pairMeasurement && pairMeasurement.distanceAngstrom > 0) {
    const first = network.nodeCoordinatesAngstrom[pairMeasurement.firstIndex];
    const second = network.nodeCoordinatesAngstrom[pairMeasurement.secondIndex];
    viewer.addLine({ start: { x: first[0], y: first[1], z: first[2] },
      end: { x: second[0], y: second[1], z: second[2] }, color: '#ffd166', linewidth: 5 });
  }
  if (showForces && forceVectors) drawOpenMMForceArrows(viewer, network, forceVectors);
  viewer.zoomTo();
  if (network.nodeCoordinatesAngstrom.length <= 5) viewer.zoom(1.35, 0);
  if (showForces) viewer.zoom(0.92, 0);
  viewer.render();
  el.viewerOverlay.hidden = true;
  el.viewerStatus.textContent = pairMeasurement ? 'PAIR MEASUREMENT · INTERACTIVE 3D' : 'GRAPH · INTERACTIVE 3D';
  el.camera.disabled = false;
  const coordinateMeaning = network.coordinatesMeaning || 'Caller-provided coordinates are shown as supplied; graph edges follow the method-specific input.';
  const nodeValueScaleNote = network.nodeValues ? 'Node colors and sphere sizes use a separate visual scale for each result; compare exact node values in Full result JSON.' : '';
  const measurementNote = pairMeasurement
    ? ` Maximum point-pair measurement · ${pairMeasurement.firstLabel}–${pairMeasurement.secondLabel} · ${pairMeasurement.distanceAngstrom} Å · geometric measurement, not a bond.${pairMeasurement.distanceAngstrom === 0 ? ' The selected caller points coincide; no line is shown.' : ' The highlighted line joins the actual centered endpoints.'}`
    : '';
  const forceNote = showForces ? ' Native force components are in kJ/(mol nm), with exact values in the numeric results. Arrow lengths are display glyphs in the angstrom-coordinate view (0.55–1.2 angstrom display units by relative magnitude), not physical displacement or dynamics. Very small nonzero forces still get a visible glyph; zero vectors draw no arrow.' : '';
  el.geometryNote.textContent = `${network.label} · ${network.edgeMeaning} ${network.nodeValueMeaning ? `Node size/color: ${network.nodeValueMeaning}` : ''} ${nodeValueScaleNote} ${coordinateMeaning} This visualization does not imply chemical bonds or unique motion directions.${measurementNote}${forceNote}`;
}

function renderSphereGeometry(geometry) {
  if (!viewer) setupViewer();
  viewer.clear();
  delete el.viewerHost.dataset.geometryKind;
  viewerZoomFactor = 1;
  const colors = ['#56a9e8', '#e07a69', '#75bd83', '#bf91df', '#e1b65b', '#55bcb5'];
  geometry.centersAngstrom.forEach((point, index) => {
    const center = { x: point[0], y: point[1], z: point[2] };
    viewer.addSphere({ center, radius: geometry.expandedRadiiAngstrom[index], color: colors[index % colors.length], opacity: 0.24 });
    viewer.addLabel(geometry.siteLabels[index], { position: center, backgroundColor: '#172b4d', fontColor: '#ffffff', fontSize: 12 });
  });
  viewer.zoomTo();
  viewer.render();
  el.viewerOverlay.hidden = true;
  el.viewerStatus.textContent = 'SPHERES · INTERACTIVE 3D';
  el.camera.disabled = false;
  el.geometryNote.textContent = 'Transparent full-radius caller-defined spheres; the six-color palette repeats after six colors, and labels identify sites. This is not an exposed union-surface mesh or a physical solvent-accessibility result. Count-derived area estimates are in the metrics and Full result JSON.';
}

function clearRotorTables() {
  el.rotorOutput.hidden = true;
  el.rotorLevels.replaceChildren();
  el.rotorGaps.replaceChildren();
}

function renderRotorTables(rotor) {
  clearRotorTables();
  if (!rotor) return;
  const levelRows = rotor.levels.map(({ J, energyCmInverse }) => {
    const row = document.createElement('tr');
    for (const value of [String(J), String(energyCmInverse)]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    return row;
  });
  const gapRows = rotor.adjacentLevelGaps.map(({ lowerJ, upperJ, gapCmInverse }) => {
    const row = document.createElement('tr');
    for (const value of [`${lowerJ} → ${upperJ}`, String(gapCmInverse)]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    return row;
  });
  el.rotorLevels.replaceChildren(...levelRows);
  el.rotorGaps.replaceChildren(...gapRows);
  el.rotorOutput.hidden = false;
}

function clearDebyeTable() {
  el.debyeOutput.hidden = true;
  el.debyeBody.replaceChildren();
}

function renderDebyeTable(result, solverId) {
  clearDebyeTable();
  if (solverId !== 'first-party-debye-point-scattering') return;
  const rows = firstPartyDebyeDecompositionRows(result.metrics);
  const rendered = rows.map(item => {
    const row = document.createElement('tr');
    for (const value of [item.qText, String(item.self), String(item.pairInterference), String(item.intensity)]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    return row;
  });
  el.debyeBody.replaceChildren(...rendered);
  el.debyeOutput.hidden = false;
}

function showResult(result, solverId) {
  activeResult = cloneSolverResult(result);
  openMMForceOverlay.setResult(activeResult);
  activeViewKey = Array.isArray(result.conformerViews) ? result.selectedConformerKey : null;
  activeMolstarViewKey = solverId === 'molstar-tmalign' && result.molstarTraceViews ? result.molstarTraceViews.selectedViewKey : null;
  try { renderDisplayedResult(solverId); }
  catch (error) { clearOutput('Result rendering failed; cached views cleared.'); throw error; }
}

function displayedResult() {
  if (!activeResult) return null;
  if (activeMolstarViewKey !== null) return selectMolstarTraceView(activeResult, activeMolstarViewKey);
  return activeViewKey === null ? activeResult : selectOpenChemLibConformerView(activeResult, activeViewKey);
}

function renderMolstarTraceViewControl(result, solverId) {
  const views = result?.molstarTraceViews?.views;
  const show = solverId === 'molstar-tmalign' && Array.isArray(views) && views.length === 4;
  el.molstarViewControl.hidden = !show;
  if (!show) { el.molstarViewChoice.replaceChildren(); el.molstarViewChoice.value = ''; return; }
  const options = views.map(view => {
    const option = document.createElement('option'); option.value = view.key; option.textContent = view.label; return option;
  });
  el.molstarViewChoice.replaceChildren(...options);
  el.molstarViewChoice.value = activeMolstarViewKey;
}

function renderConformerViewControl(result, solverId) {
  const views = result?.conformerViews;
  const show = solverId === 'openchemlib-mmff94' && Array.isArray(views) && views.length > 1;
  el.oclViewControl.hidden = !show;
  if (!show) { el.oclViewChoice.replaceChildren(); el.oclViewChoice.value = ''; return; }
  const options = views.map(view => {
    const option = document.createElement('option');
    option.value = view.key;
    option.textContent = `Seed ${view.seed} · ${view.minimizedEnergy} kcal/mol`;
    return option;
  });
  el.oclViewChoice.replaceChildren(...options);
  el.oclViewChoice.value = activeViewKey;
}

function renderDisplayedResult(solverId) {
  const result = displayedResult();
  if (!result) return;
  openMMForceOverlay.setResult(result);
  const forceView = openMMForceOverlay.getState();
  el.openMMForceControl.hidden = !forceView.eligible || typeof viewer?.addArrow !== 'function';
  el.openMMForceChoice.checked = forceView.enabled;
  renderConformerViewControl(activeResult, solverId);
  renderMolstarTraceViewControl(activeResult, solverId);
  renderRotorTables(result.rotor ?? null);
  renderDebyeTable(result, solverId);
  el.summary.textContent = result.summary || 'Calculation completed; see reported values below.';
  if (result.metrics.length) {
    const rows = result.metrics.map(metric => {
      const row = document.createElement('tr');
      for (const value of [metric.label, String(metric.value), metric.units]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
      return row;
    });
    el.metrics.replaceChildren(...rows);
  } else {
    const row = document.createElement('tr'); row.innerHTML = '<td colspan="3" class="empty-cell">No numeric metrics were returned.</td>'; el.metrics.replaceChildren(row);
  }
  el.raw.textContent = JSON.stringify(result, null, 2);
  el.rawDetails.open = false;
  const paired = solverId === 'cafes-qh9-rhf-mo-gpujs';
  el.cafesSummaryControl.hidden = !paired;
  el.cafesSummary.disabled = !paired;
  el.export.textContent = paired ? 'Download private JSON' : 'Download JSON';
  el.export.disabled = false;
  if (result.sphereGeometry) renderSphereGeometry(result.sphereGeometry);
  else if (result.network) renderNetwork(result.network, result.pairMeasurement ?? null, result.forceVectors ?? null, forceView.enabled);
  else renderStructure(result.structure, solverId);
}

function selectResultView(key) {
  const solverId = new URL(location.href).searchParams.get('solver');
  try {
    let selected;
    if (solverId === 'molstar-tmalign' && activeResult?.molstarTraceViews) {
      selected = selectMolstarTraceView(activeResult, key);
      activeMolstarViewKey = selected.molstarTraceViews.selectedViewKey;
    } else if (solverId === 'openchemlib-mmff94' && activeResult?.conformerViews) {
      selected = selectOpenChemLibConformerView(activeResult, key);
      activeViewKey = selected.selectedConformerKey;
    } else throw new RangeError('No cached result views are active.');
    renderDisplayedResult(solverId);
    if (solverId === 'molstar-tmalign') {
      const label = selected.molstarTraceViews.views.find(view => view.key === selected.molstarTraceViews.selectedViewKey)?.label || 'cached trace';
      setStatus(`Displayed cached Molstar ${label.toLowerCase()} view; no new calculation was run.`, 'success');
    } else {
      setStatus(`Displayed successful sampled candidate seed ${selected.provenance.selectedSeed}; no new calculation was run.`, 'success');
    }
    return JSON.parse(JSON.stringify(selected));
  } catch (error) {
    clearOutput('Invalid conformer selection cleared the previous result.');
    showFailure(error);
    throw error;
  }
}

function setOpenMMForceOverlay(enabled) {
  const result = displayedResult();
  if (enabled && (!hasOpenMMForceVectors(result) || typeof viewer?.addArrow !== 'function')) {
    throw new RangeError('Computed OpenMM force directions are unavailable for the displayed result.');
  }
  try {
    const state = openMMForceOverlay.setEnabled(enabled);
    if (result) renderDisplayedResult(new URL(location.href).searchParams.get('solver'));
    el.openMMForceChoice.checked = state.enabled;
    return state;
  } catch (error) {
    openMMForceOverlay.setEnabled(false);
    el.openMMForceChoice.checked = false;
    try {
      if (result) renderDisplayedResult(new URL(location.href).searchParams.get('solver'));
      else viewer?.clear();
    } catch {
      viewer?.clear();
      el.openMMForceControl.hidden = true;
    }
    throw error;
  }
}

function showFailure(error) {
  openMMForceOverlay.clear(); el.openMMForceControl.hidden = true; el.openMMForceChoice.checked = false;
  const message = error instanceof Error ? error.message : String(error);
  setStatus(`Run failed: ${message}`, 'error');
}

function clearOutput(statusMessage = 'Output cleared.') {
  privateCafesTrace = null;
  el.cafesDownloadTrace.hidden = true;
  el.cafesDownloadTrace.disabled = true;
  el.cafesTraceStatus.hidden = true;
  el.cafesTraceStatus.textContent = '';
  el.cafesSummaryControl.hidden = true;
  el.cafesSummary.disabled = true;
  el.export.textContent = 'Download JSON';
  runGeneration++;
  activeController?.abort(); activeController = null;
  el.run.disabled = !getSolver(new URL(location.href).searchParams.get('solver'));
  el.cancel.disabled = true;
  activeResult = null; activeViewKey = null; activeMolstarViewKey = null; el.oclViewControl.hidden = true; el.oclViewChoice.replaceChildren(); el.oclViewChoice.value = ''; el.molstarViewControl.hidden = true; el.molstarViewChoice.replaceChildren(); el.molstarViewChoice.value = ''; el.summary.textContent = 'Results will appear when a supported adapter runs.';
  openMMForceOverlay.clear(); el.openMMForceControl.hidden = true; el.openMMForceChoice.checked = false;
  el.metrics.innerHTML = '<tr><td colspan="3" class="empty-cell">No numeric results yet.</td></tr>';
  clearRotorTables(); clearDebyeTable();
  el.raw.textContent = '{}'; el.rawDetails.open = false; el.export.disabled = true; viewer?.clear(); delete el.viewerHost.dataset.geometryKind;
  el.viewerOverlay.hidden = false; el.viewerOverlay.textContent = 'Waiting for a solver result.';
  el.viewerStatus.textContent = 'NO MODEL'; el.camera.disabled = true;
  el.geometryNote.textContent = 'A structure appears only when the selected adapter returns geometry. Render style is for inspection and does not validate a calculation.';
  setStatus(statusMessage);
}

const INVALID_GNM_REFERENCE_OPTION = '__invalid-current-reference__';
function isBoundedGnmCoordinateArray(points) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 64
    || !points.every((point, index) => Object.hasOwn(points, index) && Array.isArray(point) && point.length === 3
      && [0, 1, 2].every(axis => Object.hasOwn(point, axis) && typeof point[axis] === 'number'
        && Number.isFinite(point[axis]) && Math.abs(point[axis]) <= 1000))) return false;
  for (let left = 0; left < points.length; left++) {
    for (let right = 0; right < left; right++) {
      if (Math.hypot(...points[left].map((value, axis) => value - points[right][axis])) < 0.001) return false;
    }
  }
  return true;
}

function updateGnmCorrelationControl(candidate = el.input.value) {
  const solverId = new URL(location.href).searchParams.get('solver');
  el.gnmCorrelationControl.hidden = solverId !== 'first-party-gnm';
  if (el.gnmCorrelationControl.hidden) return;
  let input;
  try { input = typeof candidate === 'string' ? JSON.parse(candidate) : candidate; }
  catch {
    el.gnmCorrelationReference.disabled = true;
    el.gnmCorrelationReference.replaceChildren();
    const option = document.createElement('option'); option.value = ''; option.textContent = 'No correlation row'; el.gnmCorrelationReference.append(option);
    el.gnmCorrelationHelp.textContent = 'Selector unavailable: enter valid JSON with 2–64 finite, bounded coordinate triples. The raw input is left unchanged. Signed correlations are numeric output only; 3D colors remain relative fluctuations.';
    return;
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) || !isBoundedGnmCoordinateArray(input.coordinatesAngstrom)) {
    el.gnmCorrelationReference.disabled = true;
    el.gnmCorrelationReference.replaceChildren();
    const option = document.createElement('option'); option.value = ''; option.textContent = 'No correlation row'; el.gnmCorrelationReference.append(option);
    el.gnmCorrelationHelp.textContent = 'Selector unavailable: provide 2–64 finite, bounded coordinate triples. The raw input is left unchanged. Signed correlations are numeric output only; 3D colors remain relative fluctuations.';
    return;
  }
  const siteCount = input.coordinatesAngstrom.length;
  const hasReference = Object.hasOwn(input, 'correlationReferenceSite');
  const currentReference = input.correlationReferenceSite;
  const referenceValid = Number.isSafeInteger(currentReference) && currentReference >= 1 && currentReference <= siteCount;
  const options = [];
  const noRow = document.createElement('option'); noRow.value = ''; noRow.textContent = 'No correlation row'; options.push(noRow);
  for (let site = 1; site <= siteCount; site++) {
    const option = document.createElement('option'); option.value = String(site); option.textContent = `S${site}`; options.push(option);
  }
  if (hasReference && !referenceValid) {
    const option = document.createElement('option'); option.value = INVALID_GNM_REFERENCE_OPTION;
    option.textContent = `Invalid JSON reference: ${String(currentReference).slice(0, 40)}`;
    options.push(option);
  }
  el.gnmCorrelationReference.replaceChildren(...options);
  el.gnmCorrelationReference.value = hasReference ? referenceValid ? String(currentReference) : INVALID_GNM_REFERENCE_OPTION : '';
  el.gnmCorrelationReference.disabled = false;
  el.gnmCorrelationHelp.textContent = hasReference && !referenceValid
    ? 'The JSON has an invalid correlationReferenceSite. Choose a valid site or “No correlation row” to correct it; it is not changed automatically. Signed correlations are numeric output only; 3D colors remain relative fluctuations.'
    : 'Signed selected-mode correlations appear in numeric results only; the 3D view continues to show relative fluctuations. Optional: choose a one-based site; changing it clears the previous result, then run again.';
}

const INVALID_NMA_MODE_OPTION = '__invalid-current-mode__';
function updateNmaModeControl(candidate = el.input.value) {
  const solverId = new URL(location.href).searchParams.get('solver');
  el.nmaModeControl.hidden = solverId !== 'nmajs-gnm';
  if (el.nmaModeControl.hidden) return;
  let input;
  try { input = typeof candidate === 'string' ? JSON.parse(candidate) : candidate; }
  catch {
    el.nmaModeChoice.disabled = true;
    el.nmaModeChoice.replaceChildren();
    const option = document.createElement('option'); option.value = ''; option.textContent = 'Enter valid JSON to choose a view'; el.nmaModeChoice.append(option);
    el.nmaModeHelp.textContent = 'The input JSON is unchanged. Add valid coordinates and modeCount before selecting a returned mode.';
    return;
  }
  const points = input?.coordinatesAngstrom;
  const count = input?.modeCount;
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || !Array.isArray(points) || points.length < 2 || points.length > 64
    || !points.every(point => Array.isArray(point) && point.length === 3 && point.every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1000))
    || !Number.isSafeInteger(count) || count < 1 || count >= points.length) {
    el.nmaModeChoice.disabled = true;
    el.nmaModeChoice.replaceChildren();
    const option = document.createElement('option'); option.value = ''; option.textContent = 'Enter valid coordinates and modeCount'; el.nmaModeChoice.append(option);
    el.nmaModeHelp.textContent = 'The input JSON is unchanged. The selector needs valid coordinate triples and a modeCount from 1 to site count minus one.';
    return;
  }
  const hasMode = Object.hasOwn(input, 'selectedPositiveModeIndex');
  const current = input.selectedPositiveModeIndex;
  const valid = Number.isSafeInteger(current) && current >= 1 && current <= count;
  const options = [];
  const aggregate = document.createElement('option'); aggregate.value = ''; aggregate.textContent = 'Aggregate relative fluctuations'; options.push(aggregate);
  for (let mode = 1; mode <= count; mode++) {
    const option = document.createElement('option'); option.value = String(mode); option.textContent = `Returned positive mode ${mode}`; options.push(option);
  }
  if (hasMode && !valid) {
    const option = document.createElement('option'); option.value = INVALID_NMA_MODE_OPTION;
    option.textContent = `Invalid JSON mode: ${String(current).slice(0, 32)}`; options.push(option);
  }
  el.nmaModeChoice.replaceChildren(...options);
  el.nmaModeChoice.value = hasMode ? valid ? String(current) : INVALID_NMA_MODE_OPTION : '';
  el.nmaModeChoice.disabled = false;
  el.nmaModeHelp.textContent = hasMode && !valid
    ? 'The JSON selectedPositiveModeIndex is invalid. Choose a valid returned positive mode or aggregate fluctuations to correct it; the JSON is not changed automatically.'
    : 'Optional. The displayed values are absolute components of the returned basis vector, not movements. Signs and bases can vary when eigenvalues repeat or are close.';
}

function setNmaModeChoice(value) {
  if (value === INVALID_NMA_MODE_OPTION) return;
  let input;
  try { input = JSON.parse(el.input.value); }
  catch { updateNmaModeControl(); return; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) { updateNmaModeControl(); return; }
  const next = { ...input };
  if (value === '') delete next.selectedPositiveModeIndex;
  else next.selectedPositiveModeIndex = Number(value);
  el.input.value = JSON.stringify(next, null, 2);
  updateNmaModeControl(next);
  clearOutput('Displayed node values changed. Review the input, then run the solver.');
}

function setGnmCorrelationReference(value) {
  if (value === INVALID_GNM_REFERENCE_OPTION) return;
  let input;
  try { input = JSON.parse(el.input.value); }
  catch { updateGnmCorrelationControl(); return; }
  if (!input || typeof input !== 'object' || Array.isArray(input) || !isBoundedGnmCoordinateArray(input.coordinatesAngstrom)) {
    updateGnmCorrelationControl(); return;
  }
  const next = { ...input };
  if (value === '') delete next.correlationReferenceSite;
  else next.correlationReferenceSite = Number(value);
  el.input.value = JSON.stringify(next, null, 2);
  updateGnmCorrelationControl(next);
  clearOutput('Correlation reference changed. Review the input, then run the solver.');
}

function loadSelectedExample() {
  const id = new URL(location.href).searchParams.get('solver');
  const entry = id && getSolver(id);
  const curated = id && getCuratedExample(id, el.curatedExample.value);
  const input = curated?.input ?? entry?.inputExample;
  if (!input) { setStatus('No example is available for this solver.', 'error'); return; }
  clearOutput(curated ? 'Curated example loaded. Review the input, then run the solver.' : 'Default example loaded. Review the input, then run the solver.');
  el.input.value = JSON.stringify(input, null, 2);
  updateGnmCorrelationControl(input);
  updateNmaModeControl(input);
}

async function runSolver(solverId, rawInput) {
  if (solverId === 'cafes-qh9-rhf-mo-gpujs' && activeController) {
    const error = Object.assign(Error('A CAFES field comparison is still running or completing cancellation cleanup.'), { code: 'RUN_ALREADY_ACTIVE' });
    setStatus(error.message, 'error');
    throw error;
  }
  clearOutput('Starting a new calculation.');
  let entry, input;
  try {
    entry = getSolver(solverId);
    if (!entry) throw new Error(`No verified browser adapter is available for "${solverId}".`);
    validateAdapter(entry);
    input = typeof rawInput === 'string' ? parseJsonInput(rawInput) : rawInput;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Solver input must be a JSON object.');
    if (solverId === 'first-party-gnm') updateGnmCorrelationControl(input);
    if (solverId === 'nmajs-gnm') updateNmaModeControl(input);
  } catch (error) {
    el.run.disabled = !getSolver(new URL(location.href).searchParams.get('solver'));
    el.cancel.disabled = true;
    showFailure(error);
    throw error;
  }
  activeController?.abort();
  const generation = ++runGeneration;
  const controller = new AbortController();
  activeController = controller;
  el.run.disabled = true; el.cancel.disabled = false;
  setStatus('Running in the browser…');
  try {
    const options = { signal: controller.signal };
    let captured = null;
    if (selectedCafesGpuOrbital(solverId) && el.cafesCaptureTrace.checked) {
      el.cafesCaptureTrace.checked = false;
      options.onPrivateTrace = trace => { captured = trace; };
    }
    const result = validateSolverResult(await entry.run(input, options), {
      allowCafesGpuPairedQualification: solverId === 'cafes-qh9-rhf-mo-gpujs'
    });
    if (controller.signal.aborted) throw new DOMException('Run cancelled.', 'AbortError');
    if (generation !== runGeneration) return cloneSolverResult(result);
    showResult(result, solverId);
    if (options.onPrivateTrace) {
      privateCafesTrace = captured;
      el.cafesDownloadTrace.hidden = !captured;
      el.cafesDownloadTrace.disabled = !captured;
      el.cafesTraceStatus.hidden = false;
      el.cafesTraceStatus.textContent = captured
        ? 'Private trace recorded. Save both private files from this run for offline review.'
        : 'Trace unavailable. Use a fresh tab and run both samples on WebGPU. Check the private result for fallback.';
    }
    setStatus('Run completed.', 'success');
    return cloneSolverResult(displayedResult());
  } catch (error) {
    if (generation === runGeneration) {
      if (controller.signal.aborted) setStatus('Run cancelled.');
      else showFailure(error);
    }
    throw error;
  } finally {
    if (generation === runGeneration) {
      activeController = null; el.run.disabled = false; el.cancel.disabled = true;
    }
  }
}

function openSolver(entry) {
  clearOutput('Ready. Review the input, then run the browser adapter.');
  el.workbench.hidden = false;
  el.directory.hidden = true;
  el.catalogStatus.hidden = true;
  el.title.textContent = entry.name;
  el.description.textContent = entry.description;
  el.state.textContent = 'EVIDENCE-BACKED ADAPTER';
  el.input.value = JSON.stringify(entry.inputExample ?? {}, null, 2);
  el.gnmCorrelationControl.hidden = entry.id !== 'first-party-gnm';
  el.nmaModeControl.hidden = entry.id !== 'nmajs-gnm';
  el.cafesGpuBenchmarkControl.hidden = entry.id !== 'cafes-qh9-rhf-mo-gpujs';
  if (entry.id === 'first-party-gnm') updateGnmCorrelationControl(entry.inputExample ?? {});
  if (entry.id === 'nmajs-gnm') updateNmaModeControl(entry.inputExample ?? {});
  const examples = publicSolverList({ enableHighsLP: selectedLP(entry.id), enableWebgpuMdLJ: selectedWebgpuMd(entry.id),
    enableGpuJsMatmul: selectedGpuJs(entry.id), enableCafesGpuOrbital: selectedCafesGpuOrbital(entry.id) }).find(item => item.id === entry.id)?.examples ?? [];
  const options = [];
  if (entry.inputExample && examples.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Route default';
    option.selected = true;
    options.push(option);
  }
  options.push(...examples.map(example => {
    const option = document.createElement('option'); option.value = example.id; option.textContent = example.label; return option;
  }));
  el.curatedExample.replaceChildren(...options);
  el.curatedExamplePicker.hidden = examples.length === 0;
  el.sample.textContent = examples.length ? 'Load selected example' : 'Load example';
  el.sample.disabled = false; el.run.disabled = false;
  renderEvidence(entry);
  try { setupViewer(); }
  catch (error) { el.viewerOverlay.textContent = error.message; }
  setStatus('Ready. Review the input, then run the browser adapter.');
}

el.sample.addEventListener('click', () => {
  loadSelectedExample();
});
el.cafesGpuTwoSample.addEventListener('click', () => {
  if (new URL(location.href).searchParams.get('solver') !== 'cafes-qh9-rhf-mo-gpujs') return;
  clearOutput('Two retained sample selections loaded. Review them, then explicitly run the paired field comparison.');
  el.input.value = JSON.stringify({ samples: [
    { sampleId: 'qm9_000001:frame-000217', sourceIndex: 1, indices: [0, 1] },
    { sampleId: 'qm9_000002:frame-000226', sourceIndex: 1, indices: [0, 1] }
  ] }, null, 2);
});
el.input.addEventListener('input', () => {
  updateGnmCorrelationControl(); updateNmaModeControl();
  const solverId = new URL(location.href).searchParams.get('solver');
  if (!(activeResult || activeController)) return;
  if (solverId === 'molstar-tmalign') {
    clearOutput('Input changed. Cached Molstar views were cleared; run again to align the new traces.');
  } else if (solverId === 'openchemlib-mmff94') {
    clearOutput('Input changed. Review it, then run the solver to create a new conformer sample.');
  } else {
    clearOutput('Input changed. The previous result was cleared; run the solver for the edited input.');
  }
});
el.gnmCorrelationReference.addEventListener('change', () => setGnmCorrelationReference(el.gnmCorrelationReference.value));
el.nmaModeChoice.addEventListener('change', () => setNmaModeChoice(el.nmaModeChoice.value));
el.openMMForceChoice.addEventListener('change', () => {
  try { setOpenMMForceOverlay(el.openMMForceChoice.checked); }
  catch (error) { el.openMMForceChoice.checked = false; setStatus(error.message, 'error'); }
});
el.oclViewChoice.addEventListener('change', () => { try { selectResultView(el.oclViewChoice.value); } catch { /* The prior result is already cleared and the error is visible. */ } });
el.molstarViewChoice.addEventListener('change', () => { try { selectResultView(el.molstarViewChoice.value); } catch { /* The prior result is already cleared and the error is visible. */ } });
el.run.addEventListener('click', async () => {
  const id = new URL(location.href).searchParams.get('solver');
  try { await runSolver(id, el.input.value); } catch { /* Visible error is rendered in the status region. */ }
});
el.cancel.addEventListener('click', () => { activeController?.abort(); setStatus('Cancellation requested.'); });
el.clear.addEventListener('click', () => clearOutput());
el.camera.addEventListener('click', () => { viewer?.zoomTo(); if (viewerZoomFactor > 1) viewer?.zoom(viewerZoomFactor, 0); viewer?.render(); });
el.export.addEventListener('click', () => {
  if (!activeResult) return;
  downloadSolverResultJson(displayedResult());
});

el.cafesDownloadTrace.addEventListener('click', () => {
  if (!activeResult || !privateCafesTrace || el.cafesDownloadTrace.disabled) return;
  downloadSolverResultJson(privateCafesTrace, { privateWorkerTrace: true });
});

el.cafesSummary.addEventListener('click', () => {
  if (!activeResult || el.cafesSummary.disabled) return;
  try { downloadSolverResultJson(cafesComparisonSummary(displayedResult())); }
  catch (error) { setStatus(error.message, 'error'); }
});

window.CrystalSolvers = Object.freeze({
  version: 1,
  list: () => publicSolverList(),
  getExample: getCuratedExample,
  run: runSolver,
  selectResultView,
  setForceOverlay: setOpenMMForceOverlay,
  getState: () => {
    const result = displayedResult();
    return Object.freeze({ activeSolverId: new URL(location.href).searchParams.get('solver'), hasResult: Boolean(activeResult),
      forceOverlayEnabled: openMMForceOverlay.getState().enabled,
      result: cloneSolverResult(result) });
  },
  getViewerProjectionDiagnostic: () => collectSphereProjectionDiagnostic(viewer, activeResult?.sphereGeometry || null,
    { x: globalThis.scrollX, y: globalThis.scrollY }),
});

showDirectory();
void loadResearchCatalogue();
const requestedId = new URL(location.href).searchParams.get('solver');
if (requestedId) {
  const requested = getSolver(requestedId);
  if (requested) { el.researchCatalogue.hidden = true; openSolver(requested); }
  else {
    el.researchCatalogue.hidden = true;
    el.workbench.hidden = false; el.directory.hidden = true;
    el.title.textContent = `Solver unavailable: ${requestedId}`;
    const withheld = WITHHELD_PUBLIC_SOLVERS.includes(requestedId);
    el.description.textContent = withheld
      ? 'This public profile omits the required runtime because its exact bundled source rights remain unreviewed. No replacement is provided.'
      : 'This ID is not in the evidence-backed browser adapter registry.';
    el.state.textContent = 'NOT AVAILABLE';
    el.run.disabled = true; el.sample.disabled = true;
    setStatus(withheld ? 'The required runtime is withheld from this public profile.' : 'No solver adapter is registered for this page.', 'error');
  }
}

window.addEventListener('pagehide', () => { clearOutput('Solver page closed.'); resizeObserver?.disconnect(); viewer?.clear(); });
