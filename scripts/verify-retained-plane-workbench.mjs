import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { inspectRetainedStructure } from '../apps/headless/src/retained-structure-host.ts';
import { executeRetainedReciprocalPlane } from '../apps/headless/src/retained-reciprocal-plane.ts';

const check = (condition, code) => { if (!condition) throw Error(code); };
const expected = process.env.EXPECTED_SHA ?? '';
const mode = process.env.RETAINED_PLANE_MODE || 'project';
check(mode === 'project' || mode === 'project-free', 'MODE');
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected && process.env.GITHUB_RUN_ATTEMPT === '1'
  && process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'CHROME_VERSION');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const listing = await inspectRetainedStructure({ operation: 'list' });
const matches = listing.structures.filter(s => s.structureId.endsWith(':JVASP-104:structure'));
check(matches.length === 1, 'NATIVE_SELECTION');
const native = await executeRetainedReciprocalPlane({ structureId: matches[0].structureId, millerIndices: [0,1,0] });
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'retained-plane-workbench-'));
const prefix = '/crystal-developer/';
let server, origin, result, serverClosed = false, tempRemoved = false;
let nonce, transfer, profilesClosed = 0;
let accept, reject;
async function runProfile(profile, fragment = '') {
  nonce = randomBytes(24).toString('hex');
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  let diagnostic = '';
  const browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, profile), origin + prefix + 'index.html?nonce=' + nonce + fragment], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  const failProfile = reject;
  browser.once('error', () => failProfile(Error('BROWSER_SPAWN')));
  browser.once('exit', () => failProfile(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic) ? 'BROWSER_SANDBOX' : 'BROWSER_EXIT')));
  const timer = setTimeout(() => failProfile(Error('BROWSER_TIMEOUT')), 90000);
  try {
    return await outcome;
  } finally {
    clearTimeout(timer);
    nonce = undefined;
    if (browser.pid) {
      try { process.kill(-browser.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      if (browser.exitCode === null && browser.signalCode === null)
        await new Promise(resolve => { const t = setTimeout(resolve, 2000); browser.once('exit', () => { clearTimeout(t); resolve(); }); });
      check(browser.exitCode !== null || browser.signalCode !== null, 'BROWSER_CLEANUP');
      profilesClosed++;
    }
  }
}
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_IDENTITY');
  const manifest = JSON.parse(manifestBytes), routes = new Map();
  for (const item of manifest.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    if (!item.path.startsWith('orbital-source-assets/')) routes.set(prefix + item.path, bytes);
  }
  routes.set(prefix + 'workbench-build.json', manifestBytes);
  const fixturePath = mode === 'project-free' ? 'tests/retained-plane-project-free-fixture.mjs' :
    'tests/retained-plane-workbench-fixture.mjs';
  const fixture = readFileSync(fixturePath);
  routes.set(prefix + fixturePath, fixture);
  const html = routes.get(prefix + 'index.html').toString('utf8');
  check(html.split('</body>').length === 2 && html.includes('id="retained-plane-panel"'), 'HTML_BINDING');
  routes.set(prefix + 'index.html', Buffer.from(html.replace('</body>', '<script type="module" src="./' + fixturePath + '"></script>\n</body>')));
  server = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host) { res.writeHead(400); res.end(); return; }
    if (req.method === 'GET' && req.url === '/__plane-transfer') {
      if (!nonce || req.headers['x-fixture-nonce'] !== nonce || !transfer || ![1,2,4].includes(profilesClosed)) {
        res.writeHead(403); res.end(); return;
      }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(transfer); transfer = undefined;
      return;
    }
    if (req.method === 'POST' && req.url === '/__plane-result') {
      if (!nonce || req.headers.origin !== origin || req.headers['x-fixture-nonce'] !== nonce) { res.writeHead(403); res.end(); return; }
      const resolveReport = accept, rejectReport = reject;
      try {
        req.setEncoding('utf8');
        let body = ''; for await (const chunk of req) { body += chunk; check(body.length < 131072, 'BODY_LIMIT'); }
        const report = JSON.parse(body); res.writeHead(200); res.end(); resolveReport(report);
      } catch (error) {
        res.writeHead(400); res.end();
        rejectReport(Error(error?.message === 'BODY_LIMIT' ? 'BODY_LIMIT' : 'REPORT_PARSE'));
      }
      return;
    }
    const url = new URL(req.url, origin), bytes = routes.get(url.pathname);
    if (req.method !== 'GET' || !bytes || url.search && !(url.pathname === prefix + 'index.html' && url.search === '?nonce=' + nonce)
      && !(url.pathname === prefix + 'dataviewer/orbitals/library.mjs' && url.search === '?cafes-fixed-native-v1')) {
      res.writeHead(404); res.end(); return;
    }
    const type = url.pathname.endsWith('.html') ? 'text/html' : /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript' :
      url.pathname.endsWith('.css') ? 'text/css' : url.pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(bytes);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  const report = await runProfile('chrome');
  if (!report.ok) {
    const phases = ['motion', 'density-example', 'density-inspect', 'density-tampered', 'product-selection',
      'entry', 'project', 'load', 'record-first-filter', 'nist-record-references', 'nist-reference-isolation',
      'nist-reference-clear', 'cell-inspect', 'cell-match', 'cell-shuffled', 'cell-species', 'cell-off-lattice',
      'cell-ambiguous', 'cell-malformed', 'cell-source-mismatch', 'screen', 'compare', 'partial-store', 'partial-digest', 'partial-site',
      'partial-recall', 'compare-resume', 'check', 'run', 'unsupported', 'cancel', 'stale', 'save',
      'second-study', 'read', 'recalculate', 'export', 'tamper', 'reopen', 'reload-history'];
    const phase = phases.includes(report.phase) ? report.phase.toUpperCase() : 'UNKNOWN';
    const suffix = typeof report.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(report.code)
      ? '_' + report.code : '';
    throw Error('BROWSER_FIXTURE_' + phase + suffix);
  }
  check(report.unsupported === true, 'BROWSER_UNSUPPORTED_ASSERTION');
  check(report.cancelled === true, 'BROWSER_CANCEL_ASSERTION');
  check(report.stale === true, 'BROWSER_STALE_ASSERTION');
  check(isDeepStrictEqual(report.result, JSON.parse(JSON.stringify(native))), 'BROWSER_NATIVE_RESULT_MISMATCH');
  if (mode === 'project-free') {
    check(report.productSelectionVerified === true, 'PRODUCT_SELECTION');
    check(isDeepStrictEqual(report.indexedCells?.sort(), ['JVASP-1002','JVASP-48','JVASP-5']) &&
      report.absentSi?.length === 1 && !report.indexedCells.includes(report.absentSi[0]), 'WTB_METADATA_FILTER');
    check(report.projectlessAtStart === true && report.stillProjectless === true && report.saveUnavailable === true &&
      report.sourceBound === true && report.cells?.length === listing.structures.length &&
      new Set(report.cells.map(cell => cell.structureId)).size === 28, 'BROWSER_PROJECT_FREE_ASSERTION');
    check(report.restoredAfterReload === true && report.inertOnRestore === true && report.noAutomaticWork === true &&
      report.recomputedEligible === 25 && report.excluded === 3 && report.projectless === true &&
      report.semanticMismatchRejected === true && report.oldSchemaRejected === true && report.v2Compatibility === true &&
      report.selfConsistentInspection === true &&
      report.staleSelectionComparisonCleared === true && report.cancelledUnknown === true &&
      report.recoveredAfterPartial === true && report.historyCompareExact === true && report.previousRecordPreserved === true &&
      report.matchedRows === 24 && report.differentRows === 1 && report.unknownRows === 27 &&
      report.retainedHistory?.stored === true && report.retainedHistory.rows === 28 &&
      report.retainedHistory.completed === 25 && report.retainedHistory.excluded === 3 &&
      report.retainedHistory.sourceOutputCorrespondence === true && report.retainedHistory.under64KiB === true &&
      report.retainedHistory.bytes <= 65536,
      'BROWSER_RETAINED_HISTORY_RESTART');
    check(report.interruptedComparison?.completed >= 1 && report.interruptedComparison?.cancelled >= 1 &&
      report.interruptedComparison?.withheld >= 0 && report.interruptedComparison?.excluded === 3,
      'BROWSER_CANCELLED_COMPARISON_STATES');
    check(report.partialSnapshot?.stored === true && report.partialSnapshot?.noAutorun === true &&
      report.partialSnapshot?.staleDigestRejected === true && report.partialSnapshot?.staleSourceSiteRejected === true &&
      report.partialSnapshot?.sameSelectionExplicitRecallInert === true &&
      report.partialSnapshot?.explicitStatus?.includes('1 completed retained') === true,
      'BROWSER_PARTIAL_SNAPSHOT_REINSPECTION');
    check(report.storageFaults?.writeFailurePreserved === true && report.storageFaults?.readFailureInert === true &&
      report.storageFaults?.removeFailureIncomplete === true && report.storageFaults?.recoveryInert === true &&
      report.storageFaults?.recoveredForget === true && report.storageFaults?.successfulWriteAfterRecovery === true &&
      report.storageFaults?.quotaException === true && report.storageFaults?.existingRecordPreserved === true &&
      report.storageFaults?.unrelatedKeyPreserved === true, 'BROWSER_STORAGE_FAILURE_CONTRACT');
    check(isDeepStrictEqual(report.selectionRace?.pattern, ['JVASP-104','JVASP-101','JVASP-104']) &&
      report.selectionRace.heldBeforeRelease === true && report.selectionRace.staleSelectionRaceBlocked === true &&
      report.selectionRace.explicitComparisonAfterRace === true, 'BROWSER_A_B_A_SELECTION_RACE');
    check(report.phase === 'forgotten-reload' && report.ok === true && report.absentImmediately === true &&
      report.absentAfterReload === true && report.unrelatedPreserved === true && report.projectless === true &&
      report.livePreserved === true && report.displayCleared === true && report.staleReadCleared === true &&
      report.staleWriteCancelled === true, 'BROWSER_RETAINED_HISTORY_FORGET');
    check(report.screened?.length === 28 && new Set(report.screened.map(item => item.id)).size === 28 &&
      report.screened.filter(item => item.eligible).length === 25, 'SCREEN_COUNT');
    check(report.compared?.length === 28 && new Set(report.compared.map(item => item.id)).size === 28,
      'COMPARED_COUNT');
    const comparisonExport = report.comparisonExport;
    check(comparisonExport?.schema === 'retained-plane-comparison-rows@1' &&
      /^[a-f0-9]{64}$/.test(comparisonExport.sha256) && Number.isSafeInteger(comparisonExport.bytes) &&
      comparisonExport.bytes > 0 && comparisonExport.rows === 28 && comparisonExport.completed === 25 &&
      comparisonExport.excluded === 3 && comparisonExport.failed === 0 &&
      comparisonExport.sourceBoundInputsVerified === true && comparisonExport.comparedValuesVerified === true,
      'COMPARISON_JSON_EXPORT');
    const referenceHashes = {};
    for (const cell of report.cells) {
      const retained = await inspectRetainedStructure({ operation: 'inspect', structureId: cell.structureId });
      check(retained.structureSHA256 === cell.hash && retained.structure.sites.length === cell.sites, 'CELL_IDENTITY');
      const sourceId = cell.structureId.split(':').at(-2);
      if (report.indexedCells.includes(sourceId)) {
        const { periodic, lattice, sites } = retained.structure;
        const expectedCell = { structureId: cell.structureId, periodic, lattice,
          sites: sites.map(site => ({ id: site.id, element: site.species[0].element, fractional: site.fractional })) };
        check(isDeepStrictEqual(cell.reference, expectedCell), 'CELL_REFERENCE');
        referenceHashes[sourceId] = sha(Buffer.from(JSON.stringify(expectedCell)));
      } else check(cell.reference === null, 'UNLISTED_CELL_REFERENCE');
      const item = report.screened.find(entry => entry.id === cell.structureId);
      check(item?.sites === cell.sites && item.eligible === (cell.sites <= 12) &&
        item.reason === (item.eligible ? 'Eligible' : 'Operator supports 1–12 sites'), 'SCREEN_SELECTION');
      const compared = report.compared.find(value => value.id === cell.structureId);
      if (!item.eligible) {
        check(compared?.distance === 'Excluded' && compared.hash === null, 'EXCLUDED_CALCULATION');
        continue;
      }
      const expectedStudy = cell.structureId === matches[0].structureId ? native :
        await executeRetainedReciprocalPlane({ structureId: cell.structureId, millerIndices: [0,1,0] });
      const artifact = expectedStudy.result.outputs[0].artifact;
      check(compared?.hash === artifact.sha256 && compared.distance === String(artifact.value.plane.dSpacingAngstrom),
        'PLANE_COMPARE_PARITY');
    }
    result = { commit: expected, runId: process.env.GITHUB_RUN_ID, buildManifestSHA256: built.manifestSHA256,
      fixtureSHA256: sha(fixture), electronicIndex: { filenames: report.indexedCells, absent: 25, referenceHashes,
        productSelectionVerified: report.productSelectionVerified, verifiedElectronicModels: 0 },
      selected: 'JVASP-104', millerIndices: [0,1,0], parity: true,
      inspectedCells: report.cells.length, inspectedSites: report.cells.reduce((sum, cell) => sum + cell.sites, 0),
      comparison: { completed: 25, excluded: 3, failed: 0, sourceAndArtifactParity: true, explicitResume: true,
        browserReloadHistory: true, inertRestore: true, recomputedEligible: report.recomputedEligible,
        selectionRace: report.selectionRace,
        digest: sha(Buffer.from(JSON.stringify(report.compared))), comparisonJSONSHA256: comparisonExport.sha256,
        comparisonJSONBytes: comparisonExport.bytes,
        exactJSONRows: true, exactInputsAndOutput: true, redactedProjectAndHistoryMetadata: true,
        editInvalidation: true, cancellationAndWithheldStates: true, dispatchedCancellationVerified: true,
        interruptedCounts: report.interruptedComparison },
      retainedHistory: { ...report.retainedHistory, alteredReboundValueRejected: report.semanticMismatchRejected,
        legacySchemaRejected: report.oldSchemaRejected, v2Compatibility: report.v2Compatibility,
        selfConsistentAlteredControl: report.selfConsistentInspection && report.recoveredAfterPartial,
        staleSelectionCleared: report.staleSelectionComparisonCleared,
        cancellationUnknown: report.cancelledUnknown, recoveryAfterPartial: report.recoveredAfterPartial,
        matchedRows: report.matchedRows, differentRows: report.differentRows, unknownRows: report.unknownRows,
        exactDistanceAndArtifactMatch: report.historyCompareExact, previousRecordPreserved: report.previousRecordPreserved,
        inertRecoveryAfterRejection: report.restoredAfterReload === true && report.inertOnRestore === true &&
          report.noAutomaticWork === true },
      partialSnapshotReinspection: report.partialSnapshot,
      forgetHistory: { exactOwnedKeyAbsentImmediately: report.absentImmediately,
        absentAfterReload: report.absentAfterReload, unrelatedStoragePreserved: report.unrelatedPreserved,
        liveComparisonPreserved: report.livePreserved, retainedDisplayCleared: report.displayCleared,
        staleReadCancelled: report.staleReadCleared, staleWriteCancelled: report.staleWriteCancelled,
        projectlessAfterReload: report.projectless },
      applicability: { inputOnly: true, attempted: report.screened.length, eligible: 25,
        unsupportedSites: report.screened.filter(row => !row.eligible).map(row => row.sites).sort((a,b) => a-b),
        formulaSubset: 2, zeroRejected: true, cancellation: true, staleRowsCleared: true },
      projectlessAtStart: true, stillProjectless: true,
      saveUnavailable: true, unsupported: true, cancelled: true, stale: true,
      scope: 'project-free fixed-pack retained JARVIS geometry; no saved project, physical qualification, or measured-property claim' };
  } else {
  const saved = report.inspected?.evidence;
  check(report.saveSuppressed === true && report.tamperRejected === true && report.transferParity === true &&
    saved?.entries?.length === 2 && saved.entries.every(e => e.status === 'integrity-checked-untrusted') &&
    report.inspected?.executed === false && report.inspected.imported === false && report.inspected.authority === 'none' &&
    saved.executed === false && saved.authority === 'none' && report.reopenedParity === true, 'BROWSER_STUDY_READBACK');
  const record = saved.entries[0].record;
  const disclosure = report.inspected.disclosure;
  const exported = JSON.parse(report.packageText);
  check(disclosure.completeness === 'incomplete' && disclosure.inventory === 'unknown' &&
    disclosure.otherRecords === 0 && disclosure.revisionCount >= 3 &&
    disclosure.reasons.includes('NATIVE_EVENT_LOG_NOT_RETAINED') &&
    disclosure.content.some(e => e.id === 'entry:events' && e.required &&
      e.availability === 'unavailable' && e.unavailableReason === 'not-retained') &&
    isDeepStrictEqual(disclosure.content, exported.entries.map(({ id, kind, required, availability, unavailableReason, sha256, bytes }) =>
      ({ id, kind, required, availability, unavailableReason: unavailableReason ?? null, sha256, bytes }))) &&
    report.inspected.dependencyLedger.dependencies.length === exported.dependencies.length,
    'PACKAGE_DISCLOSURE');
  const silicon = saved.entries[1].record;
  check(report.outcomes?.length === 2 && report.outcomes[0].startsWith('JVASP-104 (0, 1, 0)') &&
    report.outcomes[0].includes(record.sha256.slice(0, 12) + ' · Different selection.') &&
    report.outcomes[1].startsWith('JVASP-1002 (1, 0, 1)') &&
    report.outcomes[1].includes(silicon.sha256.slice(0, 12) + ' · Exact observation match') &&
    report.changedIndicesSkipped === true && report.staleComparisonCleared === true, 'CURRENT_OBSERVATION');
  check(silicon.projectId === record.projectId && silicon.baseRevision === record.baseRevision + 1 &&
    silicon.sha256 !== record.sha256 && silicon.selection.structureId.endsWith(':JVASP-1002:structure') &&
    isDeepStrictEqual(silicon.selection.millerIndices, [1,0,1]) &&
    report.siliconParity === true,
    'SECOND_STUDY_IDENTITY');
  check(isDeepStrictEqual(record.observation, report.result) &&
    report.inspected.projectId === record.projectId && report.inspected.revision === silicon.baseRevision + 1,
    'BROWSER_STUDY_IDENTITY');
  const sourceData = report.inspected.dependencyLedger?.dependencies?.filter(item => item.kind === 'data' &&
    item.id === 'crystal:real:curated-v1' && item.version === 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955');
  const sourceLicense = report.inspected.dependencyLedger?.dependencies?.filter(item => item.kind === 'license' &&
    item.id === 'jarvis-dft-6815699-v11' && item.version === 'figshare-v11');
  check(report.inspected.dependencyLedger.declarationStatus === 'history-consistent' && sourceData?.length === 1 &&
    sourceData[0].availability === 'reference-only' && sourceData[0].sha256 === '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' &&
    sourceData[0].bytes === 452146 && sourceLicense?.length === 1 && sourceLicense[0].availability === 'unavailable' &&
    sourceLicense[0].unavailableReason === 'rights-unresolved' && sourceLicense[0].rightsStatus === 'unresolved', 'PACKAGE_SOURCE_DEPENDENCY');
  check(typeof report.packageText === 'string' && report.packageText.length > 0 &&
    JSON.parse(report.packageText).integrity.sha256 === report.inspected.packageSHA256, 'TRANSFER_BINDING');
  const originalPackage = JSON.parse(report.packageText);
  const originalNativeEntry = originalPackage.entries.find(item => item.id === 'entry:native-project');
  check(originalNativeEntry?.availability === 'included' && typeof originalNativeEntry.data === 'string',
    'NATIVE_HISTORY_EXPORT');
  const originalNative = JSON.parse(originalNativeEntry.data);
  const historyProjection = project => project.revisions.map(row => ({ revision: row.revision,
    sourceHash: row.document.source.hash, inputHash: row.document.input.hash,
    planeRecordHashes: row.document.authoredRecords.filter(item => item.kind === 'retained-jarvis-plane-study@1')
      .map(item => item.sha256) }));
  const packProjection = project => project.revisions.flatMap(row => row.document.packs)
    .filter(pack => pack.id === 'crystal:real:curated-v1')
    .map(pack => ({ id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 }));
  check(originalNative.id === record.projectId && originalNative.revision === report.inspected.revision &&
    originalNative.revisions.length === report.inspected.disclosure.revisionCount &&
    originalNative.revisions.at(-1)?.revision === report.inspected.revision, 'NATIVE_HISTORY_ORIGINAL');
  const originalHistory = historyProjection(originalNative);
  check(originalHistory.every(row => Number.isSafeInteger(row.revision) && /^[a-f0-9]{64}$/.test(row.sourceHash) &&
    /^[a-f0-9]{64}$/.test(row.inputHash) && row.planeRecordHashes.every(hash => /^[a-f0-9]{64}$/.test(hash))),
    'NATIVE_HISTORY_HASH_SHAPE');
  transfer = report.packageText;
  const isolated = await runProfile('inert-reader', '#inspect');
  if (!isolated.ok) throw Error('FRESH_PROFILE_' + (['transfer','isolated-inspection','isolated-tamper','isolated-clear']
    .includes(isolated.phase) ? isolated.phase.toUpperCase() : 'UNKNOWN'));
  check(!transfer && isolated.projectless === true && isolated.rejectedModification === true && isolated.cleared === true &&
    isDeepStrictEqual(isolated.inspected, report.inspected), 'FRESH_PROFILE_EVIDENCE');
  transfer = report.packageText;
  const restored = await runProfile('isolated-restore', '#restore');
  if (!restored.ok) throw Error('RESTORE_' + (['transfer','isolated-inspection','isolated-tamper','isolated-clear',
    'prepare','restore','dependencies','restart','imported-record'].includes(restored.phase) ? restored.phase.toUpperCase() : 'UNKNOWN'));
  check(!transfer && restored.savedInIndexedDB === true &&
    /^project:[0-9a-f-]{36}$/.test(restored.binding?.target) && restored.binding.target !== record.projectId &&
    restored.binding.sourceId === record.projectId && restored.binding.recordHash === record.sha256 &&
    restored.binding.digest === report.inspected.packageSHA256 && restored.binding.savedRevision === report.inspected.revision &&
    isDeepStrictEqual(restored.evidence, saved), 'RESTORE_IDENTITY');
  // Reuse the profile after Chrome exits. Only the new project ID crosses this boundary.
  const restarted = await runProfile('isolated-restore', '#reexport/' + restored.binding.target);
  if (!restarted.ok) {
    const code = restarted.phase === 'reexport' &&
      ['REEXPORT_DEPENDENCY_DISCLOSURE', 'RESULT_LIMIT'].includes(restarted.code)
      ? 'REEXPORT_' + restarted.code : restarted.phase === 'reexport' ? 'REEXPORT_UNKNOWN' : 'PROCESS_RESTART';
    throw Error(code);
  }
  const copy = restarted.inspected;
  check(copy?.projectId === restored.binding.target && copy.revision === restored.binding.savedRevision &&
    /^[a-f0-9]{64}$/.test(copy.packageSHA256) && copy.packageSHA256 !== report.inspected.packageSHA256 &&
    copy.executed === false && copy.imported === false && copy.authority === 'none', 'REEXPORT_IDENTITY');
  check(restarted.nativeProject?.id === copy.projectId && restarted.nativeProject.id !== originalNative.id &&
    restarted.nativeProject.revision === originalNative.revision &&
    restarted.nativeProject.revisionCount === originalNative.revisions.length &&
    restarted.nativeProject.revisions.every(row => Number.isSafeInteger(row.revision) &&
      /^[a-f0-9]{64}$/.test(row.sourceHash) && /^[a-f0-9]{64}$/.test(row.inputHash) &&
      row.planeRecordHashes.every(hash => /^[a-f0-9]{64}$/.test(hash))) &&
    isDeepStrictEqual(restarted.nativeProject.revisions, originalHistory) &&
    isDeepStrictEqual(restarted.nativeProject.retainedPlanePackReferences, packProjection(originalNative)) &&
    restarted.nativeProject.retainedPlaneRecordCount === originalNative.revisions.reduce((count, row) => count +
      row.document.authoredRecords.filter(item => item.kind === 'retained-jarvis-plane-study@1').length, 0),
    'REEXPORT_NATIVE_HISTORY_AND_PACK');
  check(isDeepStrictEqual(copy.evidence, saved), 'REEXPORT_EVIDENCE');
  check(isDeepStrictEqual(copy.dependencyLedger, report.inspected.dependencyLedger), 'REEXPORT_DATA_RIGHTS');
  check(copy.disclosure.completeness === 'incomplete' && copy.disclosure.inventory === 'unknown' &&
    copy.disclosure.reasons.includes('NATIVE_EVENT_LOG_NOT_RETAINED'), 'REEXPORT_GAPS');
  check(JSON.parse(restarted.packageText).integrity.sha256 === copy.packageSHA256, 'SECOND_TRANSFER');
  transfer = restarted.packageText;
  const second = await runProfile('second-restore', '#restore');
  check(second.ok && !transfer && second.savedInIndexedDB === true &&
    /^project:[0-9a-f-]{36}$/.test(second.binding?.target) &&
    ![record.projectId, copy.projectId].includes(second.binding.target) &&
    second.binding.sourceId === copy.projectId && second.binding.owner === record.projectId &&
    second.binding.digest === copy.packageSHA256 && second.binding.savedRevision === copy.revision &&
    isDeepStrictEqual(second.evidence, saved), 'SECOND_RESTORE');
  result = { commit: expected, runId: process.env.GITHUB_RUN_ID, buildManifestSHA256: built.manifestSHA256,
    fixtureSHA256: sha(fixture), selected: 'JVASP-104', millerIndices: [0,1,0], parity: true,
    sourceBindingSHA256: native.result.inputs.projection.bindingSHA256,
    artifactSHA256: native.result.outputs[0].artifact.sha256, unsupported: true, cancelled: true, stale: true,
    freshProfile: { projectless: true, inspectionParity: true, tamperRejected: true, cleared: true,
      imported: false, executed: false, authority: 'none' },
    inertRestore: { newIdentity: true, originalOwnerPreserved: true, indexedDB: true, documentReload: true,
      browserRestart: true, reexportSHA256: copy.packageSHA256, dataAndLicenseParity: true,
      secondRestore: true, distinctProjects: 3, originalRecordParity: true,
      capturedLedgerCompared: true, pendingTextProtected: true, replayPerformed: false, executed: false, authority: 'none' },
    recordSHA256: record.sha256, packageSHA256: report.inspected.packageSHA256,
    disclosure: { revisions: disclosure.revisionCount, entries: disclosure.content.length,
      dependencies: exported.dependencies.length, sessionLog: 'not-retained', inventory: 'unknown', completeness: 'incomplete' },
    additionalStudy: { selected: 'JVASP-1002', millerIndices: [1,0,1], recordSHA256: silicon.sha256,
      consecutiveRevisions: true, sharedDataReferences: sourceData.length, sharedLicenseEntries: sourceLicense.length },
    retainedPackDependency: { availability: sourceData[0].availability, sha256: sourceData[0].sha256,
      referenceBytes: sourceData[0].bytes, rights: sourceLicense[0].rightsStatus },
    currentBuildComparison: { exact: 'JVASP-1002', differentStructureSkipped: true, changedIndicesSkipped: true,
      staleComparisonCleared: true, originalRuntimeVerified: false },
    displayedSavedExportedReopenedParity: true, saveSuppressed: true, tamperRejected: true,
    scope: 'owned-workbench native-only geometry; no physical qualification' };
  }
  if (mode === 'project-free') {
    const partialProfile = await runProfile('retained-history-partial', '#partial-history');
    if (!partialProfile.ok) {
      const phase = typeof partialProfile.phase === 'string' && /^[a-z-]{1,64}$/.test(partialProfile.phase)
        ? partialProfile.phase.toUpperCase() : 'UNKNOWN';
      const suffix = typeof partialProfile.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(partialProfile.code)
        ? '_' + partialProfile.code : '';
      throw Error('BROWSER_PARTIAL_PROFILE_' + phase + suffix);
    }
    check(partialProfile.phase === 'partial-history-profile' && partialProfile.partialHistory?.saved === true &&
      partialProfile.partialHistory.twoRows === true && partialProfile.partialHistory.noAutorunInspection === true &&
      partialProfile.partialHistory.explicitRecalculation === true && partialProfile.partialHistory.exactMatch === true &&
      partialProfile.partialHistory.unknownPriorPartial === true &&
      partialProfile.partialHistory.previousRecordPreserved === true && partialProfile.partialHistory.projectless === true,
      'BROWSER_PARTIAL_PROFILE_CONTRACT');
    result.retainedHistory.partialSelectedScope = partialProfile.partialHistory;
  }
} finally {
  transfer = undefined;
  if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(() => { serverClosed = true; resolve(); })); }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'retained-plane-workbench-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); tempRemoved = true;
}
const browserExitObserved = profilesClosed === (mode === 'project' ? 5 : mode === 'project-free' ? 2 : 1);
check(browserExitObserved && serverClosed && tempRemoved, 'CLEANUP');
console.log('RETAINED_PLANE_WORKBENCH_RESULT=' + JSON.stringify({ ...result, cleanup: { browserExitObserved, serverClosed, tempRemoved } }));
