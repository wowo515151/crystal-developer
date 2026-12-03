import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('../scripts/probe-nomad-browser-context.mjs', import.meta.url), 'utf8');

test('candidate module overlays and dependency checks bind to the exact Pages viewer paths', () => {
  const pages = new URL('https://wowo515151.github.io/crystal-developer/');
  const viewer = new URL('dataviewer/', pages);
  assert.equal(viewer.pathname, '/crystal-developer/dataviewer/');
  assert.equal(new URL('dataviewer/clients/nomad-electronic.mjs', pages).pathname,
    '/crystal-developer/dataviewer/clients/nomad-electronic.mjs');
  assert.equal(new URL('clients/http.mjs', viewer).pathname, '/crystal-developer/dataviewer/clients/http.mjs');
  assert.equal(new URL('clients/query.mjs', viewer).pathname, '/crystal-developer/dataviewer/clients/query.mjs');
  assert.match(script, /https:\/\/nomad-lab\.eu\/prod\/v1\/api\/v1\/graph\/query/u);
  assert.match(script, /new URL\(`dataviewer\/clients\/\$\{name\}`, pages\)/u);
  assert.match(script, /parsed\.origin === pages\.origin && parsed\.pathname === target\.pathname/u);
  assert.match(script, /new URL\(`clients\/\$\{name\}`, location\.href\)/u);
});

test('candidate diagnostic overlays only the first-party NOMAD client and keeps real TLS/CORS', () => {
  assert.match(script, /nomad-electronic\.mjs/u);
  assert.doesNotMatch(script, /nomad-retry/u);
  assert.match(script, /first-party client modules only; public NOMAD responses remain real/u);
  assert.match(script, /browserCors: 'normal page origin; no CORS bypass, request interception, or response mocking'/u);
  assert.doesNotMatch(script, /Network\.setCacheDisabled|Network\.setBypassServiceWorker/u);
  assert.doesNotMatch(script, /page\.route\([^\n]*(?:nomad-lab\.eu|archive\/query)/u);
});

test('candidate graph evidence binds all three Graph phases and visible band and DOS plots before success assertions', () => {
  const bandCapture = script.indexOf("page.locator('#electronic-plot').screenshot()");
  const bandAssertion = script.indexOf("assert.notEqual(evidence.ui.canvasPngSha256", bandCapture);
  const dosCapture = script.indexOf("page.locator('#dos-plot').screenshot()", bandCapture);
  const candidateAssertion = script.indexOf("assert.equal(evidence.candidateOverlay.uiOutcome, 'loaded-bands-and-dos-rendered'", dosCapture);
  assert.ok(bandCapture >= 0 && bandAssertion > bandCapture);
  assert.ok(dosCapture > bandCapture && candidateAssertion > dosCapture);
  assert.match(script, /graphPointerQueryCount/u);
  assert.match(script, /graphAndArchiveRequests/u);
  assert.match(script, /graphPhases = graphPostRequests.map/u);
  assert.match(script, /graphPostRequests.length, 3/u);
  assert.match(script, /graphPostResponses.length, 3/u);
  assert.match(script, /assert\.equal\(evidence\.ui\.graphPointerQueryCount, 1/u);
});
