const statusNode = document.getElementById('status');
const outputNode = document.getElementById('result');
const viewerNode = document.getElementById('viewer');
const cspViolations = window.__jsmolTrialCspViolations ?? [];
const initializationStartedAt = performance.now();
const initializationDiagnostics = {
  mode: 'deferred-create-then-insert',
  initializationPhase: 'pending',
  errorCode: null,
  typeofApplet: null,
  typeofMarkup: null,
  markupLength: null,
  markup: null,
  readyFunctionCalls: 0,
  readyFunctionElapsedMs: null,
  fixedCaseStarted: false,
  fixedCaseElapsedMs: null,
  fixedCaseScriptStarted: false,
  fixedCaseScriptElapsedMs: null,
};

function elapsedMs() {
  return Math.max(0, Math.min(60_000, Math.round(performance.now() - initializationStartedAt)));
}

function report(value) {
  const encoded = JSON.stringify(value);
  if (encoded.length > 48_000) throw new Error('bounded trial result exceeded its size limit');
  window.__jsmolTrialResult = value;
  outputNode.textContent = JSON.stringify(value, null, 2);
}

function safeErrorCode(error) {
  const name = error?.name;
  return ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'TimeoutError'].includes(name) ? name.toUpperCase() : 'TRIAL_ERROR';
}

const SAFE_FAILURE_CODES = new Set([
  'ERROR', 'TYPEERROR', 'RANGEERROR', 'SYNTAXERROR', 'TRIAL_ERROR', 'JSMOL_BOOTSTRAP_MISSING',
  'REQUIRED_API_MISSING', 'TYPED_NUMERIC_RESULT_MISSING', 'INITIAL_TYPED_COORDINATES_MISSING',
  'ENERGY_VALUE_MISSING', 'ENERGY_UNITS_INVALID', 'ENERGY_INCREASED', 'WATER_REFERENCE_GEOMETRY_INVALID',
  'WATER_ATOM_COUNT_INVALID', 'WATER_ELEMENT_SET_INVALID', 'WATER_COORDINATE_INVALID', 'TRIAL_TIMEOUT_45S',
]);

function finiteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function collectAtomRows(value, depth = 0, rows = []) {
  if (depth > 8 || rows.length >= 64 || value == null) return rows;
  if (Array.isArray(value)) {
    if (value.length && value.length <= 64 && value.every(item => item && typeof item === 'object' && !Array.isArray(item))) {
      const mapped = value.map(item => {
        const keys = Object.fromEntries(Object.entries(item).map(([key, field]) => [key.toLowerCase(), field]));
        const coord = keys.coord && typeof keys.coord === 'object' ? keys.coord : {};
        const x = finiteNumber(keys.x ?? coord.x), y = finiteNumber(keys.y ?? coord.y), z = finiteNumber(keys.z ?? coord.z);
        let element = keys.element ?? keys.symbol ?? keys.atomname ?? keys.name;
        if (typeof element !== 'string' && Number.isFinite(Number(keys.elemno))) element = ({ 1: 'H', 8: 'O' })[Number(keys.elemno)] ?? '';
        return typeof element === 'string' && /^[A-Z][a-z]?$/u.test(element) && x !== null && y !== null && z !== null
          ? { element, xyzAngstrom: [x, y, z] } : null;
      });
      if (mapped.length && mapped.every(Boolean)) rows.push(...mapped.slice(0, 64 - rows.length));
    }
    for (const item of value.slice(0, 128)) collectAtomRows(item, depth + 1, rows);
  } else if (typeof value === 'object') {
    for (const key of Object.keys(value).slice(0, 64)) collectAtomRows(value[key], depth + 1, rows);
  }
  return rows;
}

function resultError(code) {
  initializationDiagnostics.errorCode = SAFE_FAILURE_CODES.has(code) ? code : 'TRIAL_ERROR';
  report({ schema: 'crystaldeveloper.jsmol-runtime-trial.v1', status: 'failed', errorCode: code,
    initializationDiagnostics, cspViolations: cspViolations.slice(0, 24), noUserScriptAccepted: true });
  statusNode.dataset.kind = 'failed'; statusNode.textContent = `Trial failed (${code}).`;
}

async function runFixedCase(applet) {
  try {
    initializationDiagnostics.fixedCaseStarted = true;
    initializationDiagnostics.fixedCaseElapsedMs ??= elapsedMs();
    if (!window.Jmol || typeof Jmol.scriptWait !== 'function' || typeof Jmol.getPropertyAsArray !== 'function' || typeof Jmol.evaluateVar !== 'function') {
      resultError('REQUIRED_API_MISSING'); return;
    }
    const model = [
      'load DATA "model water_trial"',
      '3',
      'fixed gas-phase water reference geometry',
      'O 0.000000 0.000000 0.000000',
      'H 0.957000 0.000000 0.000000',
      'H -0.239018 0.926603 0.000000',
      'END "model water_trial"',
    ].join('\n');
    const setup = `set forcefield "MMFF"; set energyUnits kcal; set useMinimizationThread false; set minimizationRefresh false; set minimizationSteps 250; ${model}; minimize energy;`;
    initializationDiagnostics.fixedCaseScriptStarted = true;
    initializationDiagnostics.fixedCaseScriptElapsedMs ??= elapsedMs();
    const setupReply = await Jmol.scriptWait(applet, setup);
    if (typeof setupReply === 'string' && /\b(?:ERROR|failed)\b/iu.test(setupReply)) throw new Error('script setup failed');
    const initialEnergy = finiteNumber(Jmol.evaluateVar(applet, '_minimizationEnergy'));
    const initialAtoms = Jmol.getPropertyAsArray(applet, 'atomInfo', '({*})');
    const minimizeReply = await Jmol.scriptWait(applet, 'minimize steps 250;');
    if (typeof minimizeReply === 'string' && /\b(?:ERROR|failed)\b/iu.test(minimizeReply)) throw new Error('minimization failed');
    const minimizedEnergy = finiteNumber(Jmol.evaluateVar(applet, '_minimizationEnergy'));
    const minimizationInfo = Jmol.getPropertyAsArray(applet, 'minimizationInfo');
    const atoms = Jmol.getPropertyAsArray(applet, 'atomInfo', '({*})');
    const initialCoordinates = collectAtomRows(initialAtoms);
    const minimizedCoordinates = collectAtomRows(atoms);
    if (initialEnergy === null || minimizedEnergy === null || minimizedCoordinates.length !== 3) {
      resultError('TYPED_NUMERIC_RESULT_MISSING'); return;
    }
    if (!Array.isArray(initialCoordinates) || initialCoordinates.length !== 3) {
      resultError('INITIAL_TYPED_COORDINATES_MISSING'); return;
    }
    const infoKeys = minimizationInfo && typeof minimizationInfo === 'object'
      ? Object.keys(minimizationInfo).slice(0, 32) : [];
    report({
      schema: 'crystaldeveloper.jsmol-runtime-trial.v1', status: 'passed',
      engine: { name: 'JSmol', version: '16.5.7', method: 'MMFF94 force-field minimization', execution: 'local browser JavaScript' },
      input: { kind: 'fixed embedded XYZ', atoms: 3, userScriptAccepted: false },
      numeric: { initialMMFF94Energy: initialEnergy, minimizedMMFF94Energy: minimizedEnergy, energyUnits: 'kcal/mol', maxSteps: 250 },
      geometry: { atomCount: minimizedCoordinates.length, units: 'angstrom', initialCoordinates, minimizedCoordinates },
      minimizationInfoKeys: infoKeys,
      initializationDiagnostics,
      cspViolations: cspViolations.slice(0, 24),
      noExternalNetworkRequested: true,
    });
    statusNode.dataset.kind = 'passed'; statusNode.textContent = 'Fixed water energy and geometry were returned.';
  } catch (error) {
    resultError(safeErrorCode(error));
  }
}

function inspectAppletMarkup(markup) {
  if (typeof markup !== 'string' || markup.length > 128_000) throw new Error('JSmol bootstrap markup exceeded the diagnostic limit.');
  const template = document.createElement('template');
  template.innerHTML = markup;
  const elements = [...template.content.querySelectorAll('*')];
  const inspected = elements.slice(0, 512);
  const eventNames = new Map();
  for (const element of inspected) {
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase();
      if (!name.startsWith('on')) continue;
      const boundedName = /^on[a-z]{1,16}$/u.test(name) ? name : 'other';
      eventNames.set(boundedName, Math.min(512, (eventNames.get(boundedName) ?? 0) + 1));
    }
  }
  return {
    markupLength: markup.length,
    elementsInspected: inspected.length,
    elementListTruncated: elements.length > inspected.length,
    eventAttributeCount: [...eventNames.values()].reduce((sum, count) => sum + count, 0),
    eventAttributeNames: [...eventNames.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).slice(0, 16).map(([name, count]) => ({ name, count })),
    scriptElementCount: template.content.querySelectorAll('script').length,
    inlineScriptElementCount: [...template.content.querySelectorAll('script')].filter(script => !script.hasAttribute('src')).length,
  };
}

function onJSmolReady(applet) {
  initializationDiagnostics.readyFunctionCalls = Math.min(8, initializationDiagnostics.readyFunctionCalls + 1);
  initializationDiagnostics.readyFunctionElapsedMs ??= elapsedMs();
  if (initializationDiagnostics.fixedCaseStarted) return;
  void runFixedCase(applet);
}
window.onJSmolReady = onJSmolReady;

function start() {
  try {
    initializationDiagnostics.initializationPhase = 'validate-bootstrap';
    if (!window.Jmol || typeof Jmol.getAppletHtml !== 'function') { resultError('JSMOL_BOOTSTRAP_MISSING'); return; }
    const info = {
      width: '100%', height: '440px', color: '#f7f9fc', j2sPath: './runtime/j2s', use: 'HTML5',
      serverURL: '', isSigned: false, debug: false, allowJavaScript: false,
      disableJ2SLoadMonitor: false, disableInitialConsole: true, addSelectionOptions: false,
      appletLoadingImage: 'none',
      readyFunction: window.onJSmolReady,
    };
    initializationDiagnostics.initializationPhase = 'set-document';
    Jmol.setDocument(0);
    initializationDiagnostics.initializationPhase = 'create-applet';
    const applet = Jmol.getApplet('jsmolTrialApplet', info);
    initializationDiagnostics.typeofApplet = typeof applet;
    initializationDiagnostics.initializationPhase = 'get-applet-html';
    const markup = Jmol.getAppletHtml(applet);
    initializationDiagnostics.typeofMarkup = typeof markup;
    initializationDiagnostics.markupLength = typeof markup === 'string' ? Math.min(markup.length, 128_001) : null;
    initializationDiagnostics.initializationPhase = 'inspect-markup';
    initializationDiagnostics.markup = inspectAppletMarkup(markup);
    initializationDiagnostics.initializationPhase = 'insert-markup';
    viewerNode.innerHTML = markup;
    initializationDiagnostics.initializationPhase = 'inserted';
  } catch (error) {
    const code = safeErrorCode(error);
    initializationDiagnostics.errorCode = SAFE_FAILURE_CODES.has(code) ? code : 'TRIAL_ERROR';
    resultError(code);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();

window.setTimeout(() => {
  if (!window.__jsmolTrialResult) resultError('TRIAL_TIMEOUT_45S');
}, 45_000);
