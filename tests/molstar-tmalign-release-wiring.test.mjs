import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const pinBytes = read('scripts/molstar-tmalign-module-pins.json');
const pins = JSON.parse(pinBytes.toString('utf8'));
const stager = read('scripts/stage-molstar-tmalign-runtime.py').toString('utf8');
const stageCoordinator = read('scripts/stage-public-solver-runtimes.mjs').toString('utf8');
const copier = read('scripts/copy-public-solver-runtimes.mjs').toString('utf8');
const builder = read('scripts/build-dataviewer-site.mjs').toString('utf8');
const browserChecker = read('scripts/check-browser-solvers.mjs').toString('utf8');
const registry = read('dataviewer/solvers/registry.mjs').toString('utf8');
const app = read('dataviewer/solvers/app.mjs').toString('utf8');

test('hosted Molstar path keeps exact module pins and original license in same-origin staging', () => {
  assert.equal(pinBytes.length, 3131);
  assert.equal(sha256(pinBytes), '10fcf34a06dcd77d2a8c7dbc24924b5d88310d21c83682c1aee13e5d9d3068ed');
  assert.equal(pins.package.name, 'molstar');
  assert.equal(pins.package.version, '5.13.0');
  assert.equal(pins.modules.length, 12);
  assert.equal(pins.modules.reduce((sum, row) => sum + row.bytes, 0), 151043);
  assert.equal(pins.license.path, 'LICENSE');
  assert.equal(pins.license.bytes, 1088);
  assert.match(stager, /github-hosted/);
  assert.match(stager, /GITHUB_WORKFLOW_REF/);
  assert.match(stager, /HOSTED_EXECUTION_AUTHORIZED/);
  assert.match(stager, /fetch_pinned_archive/);
  assert.match(stager, /sri_matches/);
  assert.match(stager, /write_new\(destination \/ safe_package_path\(name\), data\)/);
  assert.match(stageCoordinator, /execFileSync\('\/usr\/bin\/python3',\s*\[\s*'-I',\s*'-B',\s*'scripts\/stage-molstar-tmalign-runtime\.py'/u);
  assert.match(stageCoordinator, /stage-molstar-tmalign-runtime\.py/u);
  assert.match(stageCoordinator, /engines\.molstar|molstar,/u);
  assert.match(copier, /molstar-5\.13\.0/u);
  assert.match(copier, /crystaldeveloper\.molstar-tmalign-public-runtime\.v1/u);
  assert.match(copier, /verifyStageFileAllowlist/u);
});

test('proposed registry, copy, build, and browser paths include one route and preserve bounds', () => {
  assert.match(registry, /id:\s*'molstar-tmalign'/u);
  assert.match(registry, /id:\s*'first-party-proper-superposition'/u);
  assert.match(app, /chain:\s*'A'/u);
  assert.match(app, /chain:\s*'B'/u);
  assert.match(app, /molstar-ca-overlay/u);
  assert.match(app, /molstar-tmalign/u);
  assert.match(builder, /candidates\?\.length,\s*30/u);
  assert.match(builder, /'molstar-tmalign'/u);
  assert.match(browserChecker, /molstar-tmalign-ca-overlay\.png/u);
  assert.match(browserChecker, /molstar-tmalign/u);
  assert.match(browserChecker, /const routeCount = publicProfile \? 19 : 21/u);
  assert.match(browserChecker, /adapterRouteCount:\s*routeCount/u);
  assert.match(browserChecker, /externalRequestCount/u);
});
