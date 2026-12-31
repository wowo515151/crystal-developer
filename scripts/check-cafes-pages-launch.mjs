import assert from 'node:assert/strict';

// The served inventory already went through the site's byte checks. Bind the
// selected compressed fields and the staged runtime (including its emitted
// notice, which has different bytes from the original vendor file).
function checkInputs(profile, release, inventory, manifest) {
  const unique = (rows, matches) => {
    const subset = rows.filter(matches);
    assert.equal(subset.length, 1);
    return subset[0];
  };
  const listed = (path, bytes, sha256) => {
    const row = unique(inventory.files, item => item.path === path);
    assert.equal(row.bytes, bytes);
    assert.equal(row.sha256, sha256);
  };
  assert.equal(profile.selection.samples.length, 2);
  assert.equal(profile.runtimeInputs.length, 5);
  const runtime = release.browserSolverPackages.selectedSolverAssets.gpuJs;
  assert.equal(runtime.files.length, 5);
  assert.equal(runtime.bundleBlob, profile.runtimeInputs[0].gitBlob);
  assert.deepEqual(runtime.noticeBlobs, profile.runtimeInputs.slice(1).map(entry => entry.gitBlob));
  for (const pin of profile.runtimeInputs) {
    const asset = unique(runtime.files, row => row.path === pin.path);
    listed(pin.path, asset.bytes, asset.sha256);
  }
  for (const sample of profile.selection.samples) {
    const dataset = unique(manifest.datasets, row => row.cafesSource?.sampleId === sample.sampleId);
    const file = dataset.fieldDefaults;
    assert.equal(file.file, 'data/cafes-qm9/' + sample.sampleId.replace(':','__') + '.json.gz');
    assert.equal(file.sha256, sample.payloadSHA256);
    assert.equal(file.bytes, sample.payloadBytes);
    assert.equal(file.geometryFrameSHA256, sample.geometryFrameSHA256);
    unique(dataset.fields, field => field[0] === sample.sourceIndex);
    listed('dataviewer/orbitals/' + file.file, sample.payloadBytes, sample.payloadSHA256);
  }
}

// Observe the existing hosted profile, without starting a solver or requiring
// an adapter on the CI runner. Return only fixed diagnostics to the public log.
export async function inspectOrbitalLaunch(page, base, profile, pins, { release, inventory, manifest }) {
  let stage = 'retained-inputs';
  try {
    const { selection } = profile;
    checkInputs(profile, release, inventory, manifest);
    stage = 'route';
    const target = new URL(profile.entryPath + selection.exactQuery, base);
    assert.equal(target.origin, new URL(base).origin);
    assert.equal(target.pathname, new URL('dataviewer/solvers/index.html', base).pathname);
    await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assert.equal(page.url(), target.href);
    stage = 'controls';
    await page.locator('#cafes-gpu-two-sample').click({ timeout: 5000 });
    const run = page.locator('#run-button');
    assert.ok(await run.isVisible() && await run.isEnabled());
    assert.equal(await page.locator('#cafes-capture-trace').isChecked(), false);
    const input = JSON.parse(await page.locator('#input-json').inputValue());
    assert.deepEqual(input, { samples: selection.samples.map(({sampleId, sourceIndex}) =>
      ({ sampleId, sourceIndex, indices: [0, 1] })) });

    stage = 'asset-check';
    const receipt = await page.evaluate(async ({ commit, input }) => {
      const suffix = '?v=' + commit;
      const folder = new URL('./adapters/', location.href);
      const { normalizeCafesQh9BenchmarkSelection, loadCafesQh9DeploymentEvidence } =
        await import(new URL('cafes-qh9-benchmark-evidence.mjs' + suffix, folder).href);
      const samples = normalizeCafesQh9BenchmarkSelection(input);
      const evidence = await loadCafesQh9DeploymentEvidence({
        baseUrl: '../../', signal: AbortSignal.timeout(15000),
        moduleUrl: new URL('cafes-qh9-orbital-gpujs-adapter.mjs' + suffix, folder),
        workerUrl: new URL('gpujs-qh9-orbital-worker.js' + suffix, folder)
      });
      return { source: evidence.sourceCommit, releaseSHA256: evidence.releaseSHA256,
        inventorySHA256: evidence.inventorySHA256, samples: samples.length, artifacts: evidence.artifacts.length };
    }, { commit: pins.source, input });
    stage = 'build-identity';
    assert.deepEqual(receipt, { ...pins, samples: 2, artifacts: 7 });
    return { status: 'launch-checked', samples: 2, artifacts: 7, runtimeFiles: 5, executionVerified: false };
  } catch {
    return { status: 'unverified', stage, executionVerified: false };
  }
}
