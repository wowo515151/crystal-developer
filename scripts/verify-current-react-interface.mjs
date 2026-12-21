import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions, validateLock, validateManifest } from './bootstrap-policy.mjs';

// A bounded hosted fixture. No screenshots, downloads, deployment or browser provisioning.
const sha = value => createHash('sha256').update(value).digest('hex');
const source = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {\n  await ctx.output.json({ name: "interface-check", value: { checked: true } });\n}\n';
const loop = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { while (true) {} }\n';
const invalid = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { const count: number = "invalid"; }\n';
const snapshot = page => page.evaluate(() => {
  const s = window.crystalWorkbench.snapshot;
  return { profile: s.profile ?? 'r0', mode: s.mode, source: s.source, revision: s.revision, runId: s.runId,
    state: s.state, busy: s.busy, artifacts: s.artifacts.map(a => ({ id: a.id, hash: a.hash })), project: s.project };
});

function typecheck() {
  return import('typescript').then(({ default: ts }) => {
    const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
      allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(),
      paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(n => [n, ['node_modules/3dmol/build/types/' + n]])) };
    for (const p of [
      { files: ['apps/web/src/main.tsx', 'interface-fixture/crystal.tsx'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
      ...['r0', 'r1'].map(r => ({ files: [`apps/headless/src/${r}-runtime.worker.ts`, 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] })),
    ]) assert.equal(ts.getPreEmitDiagnostics(ts.createProgram(p.files, { ...common, types: p.types, lib: p.lib })).length, 0);
  });
}

async function serve(directory) {
  const root = path.resolve(directory), mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
  const server = createServer((req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      assert.ok(pathname.startsWith('/crystal-developer/'));
      const relative = pathname.slice('/crystal-developer/'.length) || 'index.html';
      const file = path.resolve(root, relative);
      assert.ok(file.startsWith(root + path.sep) && statSync(file).isFile());
      res.writeHead(200, { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, url: `http://127.0.0.1:${server.address().port}/crystal-developer/` };
}

async function exercise(browser, url, profile, mode) {
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' });
  const origin = new URL(url).origin;
  let external = 0, errors = 0;
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (['http:', 'https:'].includes(target.protocol) && (target.origin !== origin || !target.pathname.startsWith('/crystal-developer/'))) {
      external++; return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  context.on('page', page => page.on('pageerror', () => errors++));
  const page = await context.newPage();
  try {
    await page.goto(url + '?mode=' + mode + (profile === 'r1' ? '&profile=r1' : ''));
    await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 90000 });
    const initial = await snapshot(page);
    assert.equal(initial.profile, profile); assert.equal(initial.mode, mode); assert.ok(initial.source.length);
    if (profile === 'r0') assert.equal(await page.getByRole('link', { name: 'Open R1 candidate', exact: true }).count(), 0);
    const plain = page.getByRole('button', { name: 'Use plain editor', exact: true });
    if (await plain.count()) await plain.click();
    const editor = page.getByRole('textbox', { name: 'Study source, plain editor', exact: true });
    await editor.waitFor(); assert.equal(await editor.inputValue(), initial.source);
    if (mode !== 'headless') {
      await page.getByRole('button', { name: 'Use rich editor', exact: true }).click();
      assert.equal((await snapshot(page)).source, initial.source);
      await plain.click();
    }
    const run = page.getByRole('button', { name: 'Run study', exact: true });
    await run.click();
    await page.waitForFunction(() => !window.crystalWorkbench.snapshot.busy && window.crystalWorkbench.snapshot.state === 'succeeded', null, { timeout: 120000 });
    const tutorial = await snapshot(page); assert.ok(tutorial.artifacts.length);
    assert.equal(await page.evaluate(() => window.crystalWorkbench.latestResult.run.source.hash), sha(initial.source));
    if (profile === 'r1') {
      await page.getByTestId('scientific-table').first().waitFor();
      await page.locator('#output-panel').getByRole('button', { name: /^Select / }).first().press('Enter');
      const selected = page.getByTestId('linked-selection');
      const route = await selected.getAttribute('data-route-id'), evaluation = await selected.getAttribute('data-evaluation-id');
      assert.ok(route && evaluation);
      await page.getByRole('tab', { name: 'Routes', exact: true }).click();
      await page.locator('#output-panel [data-renderer="cytoscape"]').waitFor();
      assert.equal(await selected.getAttribute('data-route-id'), route);
      await page.getByRole('tab', { name: 'Costs', exact: true }).click();
      await page.locator('#output-panel [data-renderer="chartjs"]').waitFor();
      assert.equal(await selected.getAttribute('data-evaluation-id'), evaluation);
      assert.equal((await snapshot(page)).runId, tutorial.runId);
      await page.getByRole('tab', { name: 'Table', exact: true }).click();
    }
    await editor.fill(source);
    await page.waitForFunction(s => window.crystalWorkbench.snapshot.source === s, source);
    assert.equal((await snapshot(page)).runId, tutorial.runId);
    await page.waitForFunction(() => window.crystalWorkbench.snapshot.ready && !window.crystalWorkbench.snapshot.busy);
    await editor.press('Control+Enter');
    await page.waitForFunction(previous => { const s = window.crystalWorkbench.snapshot; return s.runId !== previous && !s.busy && s.state === 'succeeded'; }, tutorial.runId ?? null, { timeout: 120000 });
    const executed = await snapshot(page);
    assert.equal(await page.evaluate(() => window.crystalWorkbench.latestResult.run.source.hash), sha(source));
    await editor.fill(source + '\n// Edited without submitting.\n');
    await page.getByTestId('stale-results').waitFor();
    assert.equal((await snapshot(page)).runId, executed.runId);
    await editor.fill(invalid); await run.click();
    await page.waitForFunction(() => !window.crystalWorkbench.snapshot.busy && window.crystalWorkbench.snapshot.state === 'failed', null, { timeout: 90000 });
    assert.ok(await page.evaluate(() => window.crystalWorkbench.snapshot.diagnostics.some(d => d.code === 2322)));
    await editor.fill(loop); await run.click();
    await page.waitForFunction(() => window.crystalWorkbench.snapshot.state === 'running', null, { timeout: 90000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.crystalWorkbench.snapshot.busy && window.crystalWorkbench.snapshot.state === 'cancelled', null, { timeout: 30000 });
    const stopped = await snapshot(page);
    await editor.fill(source);
    await page.waitForFunction(() => window.crystalWorkbench.snapshot.ready && !window.crystalWorkbench.snapshot.busy);
    await run.click();
    await page.waitForFunction(previous => { const s = window.crystalWorkbench.snapshot; return s.runId !== previous && !s.busy && s.state === 'succeeded'; }, stopped.runId, { timeout: 90000 });
    if (profile === 'r1') {
      await page.getByRole('button', { name: 'Save project', exact: true }).click();
      await page.getByText('Project saved in this browser.', { exact: true }).waitFor();
      const saved = await snapshot(page); assert.equal(saved.project.durability, 'indexeddb');
      await page.getByText('Open saved project', { exact: true }).click();
      await page.getByLabel('Project ID in this browser', { exact: true }).fill(saved.project.id);
      const openedPromise = context.waitForEvent('page');
      await page.getByRole('link', { name: 'Open project in new tab', exact: true }).click();
      const opened = await openedPromise;
      await opened.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 90000 });
      const restored = await snapshot(opened);
      assert.equal(restored.project.id, saved.project.id); assert.equal(restored.source, source);
      assert.equal(restored.runId, undefined); assert.deepEqual(restored.artifacts, saved.artifacts);
      await opened.evaluate(async () => { await window.crystalWorkbench.dispose(); }); await opened.close();
    }
    assert.equal(external, 0); assert.equal(errors, 0);
  } finally {
    try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
    finally { await context.close(); }
  }
}

let phase = 'preflight';
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  const manifest = validateManifest(JSON.parse(readFileSync('package.json')));
  validateLock(JSON.parse(readFileSync('package-lock.json')), manifest);
  phase = 'typecheck'; await typecheck();
  const { build } = await import('vite');
  const { chromium } = await import('@playwright/test');
  phase = 'browser-launch';
  const browser = await chromium.launch({ executablePath: '/opt/google/chrome/google-chrome', headless: true });
  try {
    for (const profile of ['r0', 'r1']) {
      phase = profile + '-build'; process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE = profile;
      await build({ configFile: path.resolve('interface-fixture/vite.config.mjs'), logLevel: 'silent' });
      phase = profile + '-browser';
      const host = await serve('.interface-dist-' + profile);
      try { for (const mode of profile === 'r0' ? ['standalone', 'monaco', 'headless'] : ['standalone', 'monaco']) await exercise(browser, host.url, profile, mode); }
      finally { await new Promise(resolve => host.server.close(resolve)); }
    }
  } finally { await browser.close(); }
  phase = 'passed';
} catch { process.exitCode = 1; }
// Only a fixed phase enum is emitted; no errors, source, application data or browser logs.
if (process.env.GITHUB_OUTPUT) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_OUTPUT, `phase=${phase}\n`);
}
