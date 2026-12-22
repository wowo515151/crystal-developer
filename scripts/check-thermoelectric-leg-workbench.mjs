import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser } from './hosted-browser.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const phases = ['GUARDS', 'NATIVE_FIXTURE', 'NATIVE_ROUTES', 'BUILD_BROWSER', 'WORKBENCH_BOOT', 'WORKBENCH_LOAD',
  'WORKBENCH_RUN', 'WORKBENCH_SUMMARY', 'WORKBENCH_ARTIFACT', 'RENDERER_BOOT', 'RENDERER_LEG',
  'RENDERER_SCALED', 'RENDERER_LEGACY', 'BROWSER_CLEANUP', 'PASS'];
let phase = 'GUARDS';
function mark(value) {
  assert.ok(phases.includes(value)); phase = value;
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + value + '\n');
}
try {
  mark('GUARDS'); assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  assert.equal(process.version, 'v24.22.3');
  const [{ default: Fraction }, { default: Decimal }, validators, { createThermoelectricLegFixture },
    { createR1NativeRun }, { ArtifactStore, MemoryArtifactBackend }, { capabilityToken }, { defaultRunBudget }] = await Promise.all([
    import('fraction.js'), import('decimal.js'), import('../packages/contracts/generated/validators.mjs'),
    import('../tests/r1-native/thermoelectric-leg-contract.mjs'), import('../apps/headless/src/r1-native.ts'),
    import('../packages/artifacts/src/store.ts'), import('../packages/runner/src/bridge.ts'),
    import('../packages/runner/src/run-budget.ts')]);
  mark('NATIVE_FIXTURE');
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const fixture = await createThermoelectricLegFixture({ validators: contracts, Fraction, Decimal });
  const source = '', signal = new AbortController().signal;
  const store = new ArtifactStore({ projectId: 'project:leg-view', backend: new MemoryArtifactBackend(),
    validators: contracts, authorizeSelection: () => true });
  const native = createR1NativeRun({ runId: 'run:leg-view', source: { documentId: 'doc:leg-view', revision: 1, source, hash: sha(source) },
    input: fixture.input, budget: defaultRunBudget, store, signal, services: fixture.services,
    emitLog: () => { throw Error('Unexpected log'); } });
  const token = capabilityToken(), broker = native.createBroker(token);
  let sequence = 0;
  const dispatch = (method, args) => broker.dispatch({ protocolVersion: 1, runId: 'run:leg-view',
    requestId: 'request:' + ++sequence, method, arguments: args, capabilityToken: token });
  const invoke = async (method, args) => {
    const response = await dispatch(method, args); assert.equal(response.ok, true); return response.value;
  };
  const descriptors = [];
  try {
    mark('NATIVE_ROUTES');
    const catalog = await invoke('catalog.open', ['tutorial-solid-state@1']);
    const scenario = await invoke('inputs.costScenario', ['baseline']);
    const found = await invoke('materials.search', [{ catalog, properties: [{ id: 'zt', at: { temperatureK: 500 } }],
      evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    const product = { form: 'ceramic-body', intent: 'thermoelectric-leg', acceptedMassKg: 1,
      conditions: { temperature: { value: 500, unit: 'K' }, pressure: { value: 100000, unit: 'Pa' } } };
    const request = { catalog, targets: found.matches, scenario, product,
      limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 } };
    const invalid = await dispatch('synthesis.planThermoelectricLeg', [{ ...request, product: { ...product, intent: 'generic-leg' } }]);
    assert.equal(invalid.ok, false); assert.equal(invalid.error?.code, 'VALIDATION_FAILED');
    for (const kind of ['leg', 'scaled', 'legacy']) {
      const { intent, ...generic } = product;
      const routes = kind === 'legacy' ? await invoke('synthesis.plan', [{ ...request, product: generic }])
        : await invoke('synthesis.planThermoelectricLeg', [{ ...request, product: { ...product, acceptedMassKg: kind === 'scaled' ? 2 : 1 } }]);
      assert.equal(routes.routes.count, 2);
      const evaluated = await invoke('cost.evaluate', [{ routes: routes.routes, scenario, missingInputs: 'separate' }]);
      const page = await invoke('results.page', [evaluated, { offset: 0, limit: 2 }]);
      assert.equal(page.rows.length, 2);
      for (const row of page.rows) {
        const view = await invoke('view.costs', [{ id: `view:${kind}:${descriptors.length}`, evaluationId: row.id }]);
        descriptors.push({ kind, id: view.descriptorArtifactId });
      }
    }
    await native.finish('succeeded');
  } finally { broker.close(); }
  const records = [];
  for (const item of descriptors.filter((_, index) => index % 2 === 0)) {
    const selection = await store.select(item.id), descriptor = store.read(selection, { offset: 0, limit: 1 }).rows[0].value;
    const context = descriptor.productCostContext;
    if (item.kind === 'leg') {
      assert.equal(context.profile, 'processed-thermoelectric-leg'); assert.equal(context.status, 'known');
      assert.equal(context.basis.unit, 'CAD/piece'); assert.equal(context.basis.basisEvidence.count.value, '4');
    } else if (item.kind === 'scaled') {
      assert.equal(context.status, 'unknown'); assert.ok(context.reasons.includes('Explicit accepted-piece quantity is missing'));
    } else { assert.equal(context.profile, 'densified-ceramic-mass'); assert.equal(context.basis.unit, 'CAD/kg'); }
    assert.equal(context.scientificAdmission, false);
    records.push({ kind: item.kind, descriptor, summary: store.inspect(selection).summary });
  }
  mark('BUILD_BROWSER');
  const report = {};
  await withHostedBrowser({ configFile: 'scripts/thermoelectric-leg-workbench.vite.mjs', dist: '.leg-workbench-dist',
    port: 4187, report, save() {}, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage();
    try {
      mark('WORKBENCH_BOOT'); await page.goto(url + '?mode=headless');
      mark('WORKBENCH_LOAD');
      await page.getByRole('button', { name: 'Load synthetic TE-leg comparison' }).click();
      const sourceHash = sha(readFileSync('apps/web/src/r1-thermoelectric-leg-study.ts'));
      assert.equal(sha(await page.evaluate(() => window.crystalWorkbench.snapshot.source)), sourceHash);
      mark('WORKBENCH_RUN'); await page.getByRole('button', { name: 'Run study' }).click();
      await page.waitForFunction(() => ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(window.crystalWorkbench?.snapshot.state), null, { timeout: 90000 });
      assert.equal(await page.evaluate(() => window.crystalWorkbench.snapshot.state), 'succeeded');
      mark('WORKBENCH_SUMMARY'); const observed = await page.evaluate(async () => {
        const session = window.crystalWorkbench, snapshot = session.snapshot;
        const artifact = snapshot.artifacts.find(item => item.name === 'leg-consumer-summary');
        if (!artifact) throw Error('Summary unavailable');
        return (await session.readArtifact(artifact.id)).value;
      });
      assert.equal(observed.invalidCode, 'VALIDATION_FAILED');
      assert.equal(observed.summaries.length, 3);
      mark('WORKBENCH_ARTIFACT'); await page.getByRole('tab', { name: /Artifacts/ }).click();
      await page.getByLabel('Select artifact').selectOption({ label: 'leg-consumer-summary · complete' });
      await page.getByText('leg-consumer-summary', { exact: true }).waitFor();
      await page.close();
      mark('RENDERER_BOOT');
      const renderer = await context.newPage();
      try {
        await renderer.goto(url + 'leg-view-fixture.html');
        await renderer.waitForFunction(() => typeof window.renderHostedLegView === 'function');
        for (const record of records) {
          mark(record.kind === 'leg' ? 'RENDERER_LEG' : record.kind === 'scaled' ? 'RENDERER_SCALED' : 'RENDERER_LEGACY');
          await renderer.evaluate(({ descriptor, summary }) => window.renderHostedLegView(descriptor, summary), record);
          const leg = renderer.getByTestId('thermoelectric-leg-cost-status');
          if (record.kind === 'leg') {
            await leg.getByText('Conditional cost per accepted piece').waitFor();
            assert.match(await leg.innerText(), /piece/);
          } else if (record.kind === 'scaled') {
            await leg.getByText('Piece cost unknown').waitFor();
            await renderer.getByText(/Explicit accepted-piece quantity is missing/).waitFor();
          } else {
            await leg.waitFor({ state: 'detached' });
            await renderer.getByText(/CAD\/kg/).first().waitFor();
          }
        }
      } finally { await renderer.close(); }
      mark('BROWSER_CLEANUP');
    } finally { if (!page.isClosed()) await page.close(); }
  });
  const digest = sha(JSON.stringify({ source: sha(readFileSync('apps/web/src/r1-thermoelectric-leg-study.ts')),
    sdk: sha(readFileSync('packages/sdk/generated/crystal.d.ts')), manifest: sha(readFileSync('packages/contracts/generated/manifest.json')),
    nativeCases: records.length, browser: report.browserVersion, assets: report.assets.map(item => [item.path, item.sha256]) }));
  appendFileSync(process.env.GITHUB_OUTPUT, 'identity=' + digest + '\n');
  mark('PASS');
} catch (error) {
  const category = ['AssertionError', 'TimeoutError', 'TypeError', 'Error', 'RangeError'].includes(error?.name) ? error.name : 'Other';
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + phase + '_FAILED_' + category + '\n');
  throw Error('CD066_LEG_WORKBENCH_FIXED_CHECK_FAILED');
}
