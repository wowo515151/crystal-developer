let syntaxErrorObserved = false;
let moduleErrorObserved = false;
let resourceErrorObserved = false;
let rejectionObserved = false;
let referenceErrorObserved = false;
let typeErrorObserved = false;
let tdzObserved = false;
let moduleGroup = 'other';
let moduleProfileIndex = -1;

const profilePathIndex = value => {
  if (typeof value !== 'string') return -1;
  try {
    const url = new URL(value, location.href);
    if (url.origin !== location.origin) return -1;
    const index = globalThis.__cdProfileModuleIndexes?.[url.pathname];
    return Number.isInteger(index) && index >= 0 ? index : -1;
  } catch { return -1; }
};

const classifyModulePath = value => {
  if (typeof value !== 'string') return 'other';
  try {
    const url = new URL(value, location.href);
    if (url.origin !== location.origin) return 'other';
    const path = url.pathname;
    if (path === '/apps/web/owned-workbench/entry.mjs') return 'entry';
    if (path === '/apps/web/owned-workbench/silicon-cubic-view.mjs' ||
        path === '/packages/chains/src/silicon-cubic-service.js' ||
        path === '/packages/ceramics/src/silicon-cubic-reference.js' ||
        path === '/packages/ceramics/src/cubic-directional.js') return 'silicon';
    if (path === '/apps/web/owned-workbench/silicon-transport-reproduction-view.mjs' ||
        path === '/packages/sdk/src/silicon-transport-agent.mjs' ||
        path === '/packages/data/src/silicon-transport-reproduction.js' ||
        path === '/packages/data/src/pack.js' || path === '/packages/contracts/src/json.js' ||
        path === '/packages/chains/src/sha256.js') return 'transport';
    if (path === '/dataviewer/solvers/adapters/openchemlib-worker.mjs' ||
        path === '/dataviewer/solvers/adapters/gpujs-matmul-worker.js') return 'worker';
    return 'other';
  } catch { return 'other'; }
};

const recordError = error => {
  if (error?.name === 'SyntaxError') syntaxErrorObserved = true;
  if (error?.name === 'ReferenceError') {
    referenceErrorObserved = true;
    if (typeof error.message === 'string' && /^Cannot access '[A-Za-z_$][A-Za-z0-9_$]*' before initialization$/.test(error.message)) tdzObserved = true;
  }
  if (error?.name === 'TypeError') typeErrorObserved = true;
};

window.addEventListener('error', event => {
  recordError(event?.error);
  if (typeof event?.filename === 'string' && event.filename) {
    const index = profilePathIndex(event.filename);
    if (index >= 0) moduleProfileIndex = index;
  }
  if (event?.target instanceof HTMLScriptElement) {
    moduleErrorObserved = true;
    moduleGroup = classifyModulePath(event.filename || event.target.src);
  } else if (typeof event?.filename === 'string' && event.filename) {
    moduleErrorObserved = true;
    moduleGroup = classifyModulePath(event.filename);
  } else if (event?.target && event.target !== window) resourceErrorObserved = true;
}, true);
window.addEventListener('unhandledrejection', event => {
  recordError(event?.reason);
  rejectionObserved = true;
});
Object.defineProperty(globalThis, '__cdSiliconBootSignals', {
  configurable: false,
  enumerable: false,
  get: () => Object.freeze({ syntaxErrorObserved, moduleErrorObserved, resourceErrorObserved, rejectionObserved,
    referenceErrorObserved, typeErrorObserved, tdzObserved, moduleGroup, moduleProfileIndex })
});
