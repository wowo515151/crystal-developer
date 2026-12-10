'use strict';

const PACKAGE_VERSION = '2026.9.3';
const MAX_ERROR_CHARS = 320;
const queuedRequests = [];
let requestHandler = null;
let loadFailed = false;
let errorSent = false;
let requestAccepted = false;
let duplicateErrorSent = false;

function boundedMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, MAX_ERROR_CHARS) || 'RDKit worker bootstrap failed.';
}

function failBootstrap(error) {
  if (errorSent) return;
  errorSent = true;
  loadFailed = true;
  queuedRequests.length = 0;
  self.postMessage({ ok: false, error: boundedMessage(error) });
}

// The adapter posts immediately after Worker construction. Keep one bounded
// request until the pinned classic wrapper and owned module handler are ready.
self.addEventListener('message', event => {
  if (loadFailed) return;
  if (requestAccepted) {
    if (!duplicateErrorSent) {
      duplicateErrorSent = true;
      if (!requestHandler) {
        failBootstrap(new Error('RDKit worker accepts one request only.'));
        return;
      }
      self.postMessage({ ok: false, error: 'RDKit worker accepts one request only.' });
    }
    return;
  }
  requestAccepted = true;
  if (requestHandler) { void requestHandler(event); return; }
  queuedRequests.push(event);
});

async function initializeRDKitWorker() {
  const workerUrl = new URL(self.location.href);
  const sourceVersion = workerUrl.searchParams.get('v');
  if (!/^[0-9a-f]{40}$/u.test(sourceVersion || '')
    || workerUrl.searchParams.get('engine') !== PACKAGE_VERSION) {
    throw new Error('RDKit worker source or package version token is invalid.');
  }

  const origin = workerUrl.origin;
  const wrapperUrl = new URL('../../../assets/solvers/rdkit-2026.9.3-minimal.js', workerUrl);
  wrapperUrl.searchParams.set('v', sourceVersion);
  wrapperUrl.searchParams.set('engine', PACKAGE_VERSION);
  if (wrapperUrl.origin !== origin) throw new Error('RDKit wrapper must be same-origin with its worker.');

  // RDKit.js documents this Emscripten wrapper as a classic script exposing
  // initRDKitModule. importScripts keeps it in its intended worker context.
  importScripts(wrapperUrl.href);
  if (typeof globalThis.initRDKitModule !== 'function') {
    throw new Error('Pinned RDKit classic wrapper did not define initRDKitModule.');
  }

  const handlerUrl = new URL('./rdkit-descriptors-worker-handler.mjs', workerUrl);
  handlerUrl.searchParams.set('v', sourceVersion);
  handlerUrl.searchParams.set('engine', PACKAGE_VERSION);
  if (handlerUrl.origin !== origin) throw new Error('RDKit handler must be same-origin with its worker.');
  const handlerModule = await import(handlerUrl.href);
  if (loadFailed) return;
  if (typeof handlerModule.createRDKitWorkerHandler !== 'function') {
    throw new Error('Owned RDKit handler module is missing its worker factory.');
  }
  requestHandler = handlerModule.createRDKitWorkerHandler({
    postMessage: message => self.postMessage(message),
  });
  const firstRequest = queuedRequests.shift();
  if (firstRequest) void requestHandler(firstRequest);
}

void initializeRDKitWorker().catch(failBootstrap);
