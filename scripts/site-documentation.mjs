import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const encode = value => JSON.stringify(value, null, 2) + '\n';
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** Pure first-party rendering. All URLs are relative to the configured application base. */
export function documentationFiles({ identity, profile, registry, schemas, sdk, errors, units, packs, host, example, inputs }) {
  assert.ok(profile === 'r0' || profile === 'r1');
  assert.ok(identity && /^[a-f0-9]{40}$/.test(identity.sourceCommit));
  const files = new Map();
  const put = (name, value) => {
    assert.ok(/^[A-Za-z0-9_./-]+$/.test(name) && !name.split('/').some(part => !part || part === '.' || part === '..'));
    assert.ok(!files.has(name)); files.set(name, typeof value === 'string' ? value : encode(value));
  };
  const methods = registry.methods.map(method => ({ ...method }));
  assert.ok(methods.every(method => /^[A-Za-z][A-Za-z0-9.]{0,127}$/.test(method.name)));
  const api = { schema: 1, protocolVersion: registry.protocolVersion, identity, profile,
    scope: profile === 'r0' ? 'Synthetic two-site integration tutorial and bounded authored outputs.' : 'Finite curated scientific catalogues and synthetic planning/economics tutorial; no novel-candidate model predictions.',
    methods, rowSchemas: registry.rowSchemas ?? {}, rowPaging: registry.rowPaging ?? null };
  put('sdk/v1/api.json', api); put('sdk/v1/errors.json', errors); put('sdk/v1/units.json', units);
  put('sdk/v1/crystal.d.ts', sdk);
  for (const schema of schemas) {
    assert.match(schema.title, /^[A-Z][A-Za-z0-9]*$/);
    put('schemas/v1/' + schema.title + '.schema.json', schema);
  }
  for (const method of methods) {
    const schemaName = id => 'schemas/v1/' + id.slice('urn:crystal:v1:'.length) + '.schema.json';
    put('docs/methods/' + method.name + '.txt', [
      method.surface + ' method: ' + method.name, 'Availability: ' + method.availability,
      'Contract: ' + method.contractStatus + '; execution: ' + method.execution,
      method.documentation, 'Request (application-base relative): ' + schemaName(method.requestSchema),
      'Response (application-base relative): ' + schemaName(method.responseSchema),
      'Errors: ' + (method.errorCodes ?? []).join(', '), 'Units: ' + JSON.stringify(method.units ?? {}),
      'Schema validation does not establish scientific validity or grant a native handle.', '',
    ].join('\n'));
  }
  const coverage = { schema: 1, identity, profile,
    packs: packs.packs.map(pack => ({ ...pack, manifestURL: 'data-packs/' + pack.basePath + pack.manifestPath })),
    scientificServicesEnabled: profile === 'r1', novelCandidateModels: [],
    domains: [
      { id: 'photovoltaic-absorber', status: 'missing', reason: 'No released spectral/model/SLME prediction pipeline in this R1 profile.' },
      { id: 'photodetector', status: 'missing', reason: 'No released device transport/EQE/noise model.' },
      { id: 'thermoelectric', status: profile === 'r1' ? 'limited' : 'unavailable', reason: 'R1 can derive condition-compatible ZT only from supplied bound scalar properties. The tutorial is fictional; there is no released novel-candidate transport predictor.' },
      { id: 'structural-ceramic', status: 'missing', reason: 'No released novel-candidate mechanical reliability model.' },
    ],
    limitations: ['Real source recipes remain quarantined when phase identity or process evidence is unresolved.', 'A balanced equation, rendered structure, finite catalogue search or low tutorial cost does not establish practical synthesis, safety or a global optimum.', 'Synthetic tutorial prices and measurements are fictional; unknown values remain unknown.', 'R2 campaigns and model capabilities are unavailable until separately implemented and verified.'] };
  put('docs/coverage.json', coverage);
  const exampleName = profile === 'r0' ? 'synthetic-cell' : 'synthetic-route-cost';
  put('examples/' + exampleName + '.ts', example);
  put('examples/' + exampleName + '.inputs.json', inputs);
  const manifest = { schema: 1, application: 'CrystalDeveloper', convention: 'Application-specific same-page automation; not a remote MCP service or universal agent standard.',
    identity, protocolVersion: registry.protocolVersion, profile, documents: { guide: 'docs/agent-guide.txt', help: 'help/index.html', sdk: 'sdk/v1/crystal.d.ts', api: 'sdk/v1/api.json', errors: 'sdk/v1/errors.json', units: 'sdk/v1/units.json', coverage: 'docs/coverage.json' },
    capabilitiesURL: 'sdk/v1/api.json', examples: [{ source: 'examples/' + exampleName + '.ts', inputs: 'examples/' + exampleName + '.inputs.json', evidence: 'synthetic_fixture' }],
    dataManifests: coverage.packs.map(pack => ({ id: pack.id, version: pack.version, sha256: pack.manifestSHA256, url: pack.manifestURL, enabled: profile === 'r1' })),
    modelManifests: [], headless: { url: 'headless/index.html', profile: 'r1', mode: 'headless',
      status: profile === 'r1' ? 'available' : 'unavailable', requiresNativeR1: true, renderStatus: 'not_requested',
      reason: profile === 'r1' ? 'The explicit native R1 build enables the minimal entry and shared local facade; no study runs automatically.'
        : 'The minimal entry is included, but the native R1 build flag is disabled; no session/science modules or public facade are loaded there.' },
    automation: profile === 'r1' ? host : { status: 'unavailable', methods: [] },
    outputFormats: ['retained JSON', 'table JSON', 'data-only view descriptors'],
  };
  put('agent-manifest.json', manifest);
  const command = (method, args = {}) => JSON.stringify({ protocolVersion: 1, requestId: 'example:' + method, method, arguments: args });
  const guide = ['CrystalDeveloper — For agents', 'Public application: https://wowo515151.github.io/crystal-developer/',
    'Release: ' + identity.releaseId + '; source: ' + identity.sourceCommit + '; profile: ' + profile,
    'Resolve every URL below relative to the application base, not the origin root.',
    'Read agent-manifest.json, sdk/v1/api.json, sdk/v1/errors.json, sdk/v1/units.json and docs/coverage.json.',
    'SDK declarations include defined contracts that may be unavailable. Only this release API availability and live getCapabilities determine enabled operations.',
    'Minimal headless entry: headless/index.html — ' + (profile === 'r1'
      ? 'uses the same local facade and controller without graphical packages; no automatic study. View data remains inspectable with renderStatus not_requested.'
      : 'unavailable because the native R1 build flag is disabled; URL parameters cannot enable it.'),
    'Examples are synthetic. Inspect phase/specimen/conditions, provenance, exact decimal money, evidence scope, missing inputs and partial status before any comparison.',
    'Research TypeScript runs inside bounded QuickJS in a dedicated Worker; it has no host DOM/network/filesystem/storage. Runtime imports and arbitrary host JavaScript are not supported.',
    'Browser storage is not a backup. Explicitly export important work. Imports are inert and do not grant trusted source, planner or artifact authority.', '',
  ];
  if (profile === 'r0') guide.push('This build exposes the graphical synthetic tutorial. The public JSON console/API is unavailable. Open the workbench, choose the tutorial, Run, then inspect Table, Crystal and Artifacts. Stop cancels bounded execution. Do not call pending R1/R2 operations.', 'Download the example source and empty inputs from the manifest; importing source does not execute it.');
  else guide.push('Use the visible JSON command console with the following envelopes, or use the same-page window.crystalDeveloper facade. There is no cross-origin postMessage or remote control endpoint.',
    '1. Discover: ' + command('getCapabilities'), '2. Read contracts: ' + command('getApiReference', { section: 'host' }),
    '3. Read authoritative revisions: ' + command('getSource') + ' and ' + command('getInputs'),
    '4. Fetch this release example source/inputs using the manifest links. Replace source with setSource({expectedRevision:<current>,source:<exact example text>}) and inputs with setInputs({expectedRevision:<current>,inputs:<exact example inputs>}). Use the revisions returned by those calls.',
    '5. Validate: ' + command('validate', { sourceRevision: 2, inputRevision: 2 }) + ' (replace example revision numbers with actual returned values).',
    '6. Submit: ' + command('submitRun', { sourceRevision: 2, inputRevision: 2, idempotencyKey: 'example:first', mode: 'visual' }) + ' (replace revisions). Save the returned runId; submission does not wait for science.',
    '7. Poll getRun({runId}) and readEvents({runId,after:0,limit:50}); use the returned cursor and explicit truncation/gap metadata. Logs are not proof of success.',
    '8. Inspect listArtifacts({runId}), then readArtifact({runId,artifactId,offset:0,limit:50}). Continue using actual total/truncation; do not treat a preview as a complete export.',
    '9. exportProject({}) stages an artifact containing a crystal-project-text envelope. Read all UTF-16 JSON-text chunks using returned nextOffset values, parse the outer envelope, and pass that entire envelope as importProject({data:<decoded envelope>}). Its text preserves the exact portable project order, UTF-8 byte count and SHA-256. Do not canonicalize the inner project: it contains exact revision/run/input hashes. Import creates a fresh identity and does not run source.',
    '10. On REVISION_CONFLICT re-read revisions and preserve human edits. Reuse an idempotency key only for the same frozen bindings; changed bindings return IDEMPOTENCY_CONFLICT. CANCELLED/TIMED_OUT/partial outputs require explicit inspection.',
    'Retention and limits: ' + JSON.stringify(host));
  guide.push('', 'Scientific scope: ' + JSON.stringify(coverage), '', 'Every method has plain documentation at docs/methods/<method>.txt and shared schemas under schemas/v1/. Planned model/campaign operations are explicitly unavailable. No rendering or schema check certifies physical validity.', '');
  const researchPackageHelp = profile === 'r1' ? String.raw`<h2>Export or import a research package</h2><ol><li>Use <strong>Export research package JSON</strong> or <strong>Export research package ZIP</strong>. JSON packages are limited to 2 MiB; ZIP files are limited to 4 MiB. Both formats can describe an incomplete package.</li><li>To import a package, choose a file at <strong>Research package JSON or ZIP file</strong>, then select <strong>Import research package inertly</strong>. The imported source is not run; the import creates a separate project and leaves the current project unchanged.</li><li>Review the package status, missing dependencies, rights information and replay blockers shown after import. A package with unavailable dependencies or unresolved rights is incomplete and is not ready for exact replay.</li><li>If the imported project and original ZIP were saved in this browser, open the imported project with <strong>Open imported project in new tab</strong>. In that project select <strong>Download original imported ZIP file</strong> to retrieve the exact uploaded ZIP bytes. For JSON imports, use <strong>Download original imported package</strong>.</li></ol><p>The original ZIP is kept in separate storage in this browser, not in the project archive. Browser storage can be cleared or evicted. If exact ZIP retention is unavailable, the import still succeeds; keep your original file. Memory-only imports cannot be reopened in another tab.</p><h2>Current scientific scope</h2><p>R1 provides finite curated reference data and a synthetic planning and economics example. It has no qualified real-material models; R2 campaign capabilities remain unfinished. Package import and reference data do not establish scientific qualification, legal permission, or successful replay.</p>` : '';
  put('docs/agent-guide.txt', guide.join('\n'));
  put('help/index.html', '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'none\'; style-src \'unsafe-inline\'; object-src \'none\'; base-uri \'self\'; form-action \'none\'"><title>CrystalDeveloper help</title><style>body{font:17px/1.65 system-ui;color:#20352b;background:#f7faf8;max-width:780px;margin:3rem auto;padding:0 1.5rem}a{color:#236a46}h1,h2{line-height:1.2}pre{white-space:pre-wrap;overflow-wrap:anywhere}aside{border-left:3px solid #8ba38f;padding:.5rem 1rem}</style></head><body><a href="../">Workbench</a> · <a href="../docs/agent-guide.txt">For agents</a><h1>Run and inspect a bounded study</h1><aside>' + escape(api.scope) + '</aside><ol><li>Load or edit source and inputs. Import does not run a study.</li><li>Run captures immutable revisions. Later edits mark results stale and do not rerun science.</li><li>Stop requests cancellation and waits for owned cleanup; committed partial artifacts remain inspectable.</li><li>Inspect exact rows, units, conditions, source, provenance and missing inputs. Plots use display-only numeric projections; exact money strings remain authoritative.</li><li>Save locally and export a portable backup. Storage may be denied, cleared or evicted; explicit memory mode remains unsaved.</li></ol><h2>Keyboard and narrow screens</h2><p>Use the plain editor for direct text input and clipboard fallback. Run uses Ctrl/Cmd+Enter. The splitter supports arrow keys; Escape stops an active study. Run/Stop and output controls remain available in narrow layout.</p>' + researchPackageHelp + '<h2>Capabilities and scientific limits</h2><p>Consult the <a href="../sdk/v1/api.json">versioned API</a>, <a href="../sdk/v1/errors.json">errors</a>, <a href="../sdk/v1/units.json">units</a> and <a href="../docs/coverage.json">coverage</a>. A balance, finite search, low cost, rendered crystal or absence of errors does not establish physical validity, phase-selective synthesis, safety, measured performance or a global optimum. Synthetic fixtures are fictional. Real unresolved recipes are quarantined. Unknowns never become favorable zeros.</p><h2>Domains</h2><p>PV absorber, photodetector, novel thermoelectric and structural-ceramic model pipelines are unavailable in R1. Supplied compatible scalar transport evidence can support a scoped ZT derivation; it is not a novel-material predictor. See coverage for exact limits.</p><h2>Release</h2><p><a href="../agent-manifest.json">Agent manifest</a> · <a href="../release.json">Release identity</a> · <a href="../asset-inventory.json">File hashes</a> · <a href="../sbom.json">Components</a> · <a href="../third-party/notices.json">Notices</a></p><pre>' + escape(identity.releaseId + '\n' + identity.sourceCommit) + '</pre></body></html>\n');
  return files;
}

export async function writeSiteDocumentation({ directory, identity, profile }) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  const registry = json('packages/contracts/registry.json'), profiles = json('apps/headless/src/sdk-profiles.json');
  const enabledSDK = new Set(profiles[profile]);
  const metadata = profile === 'r1' ? await import('../apps/headless/src/automation-profile.mjs') : undefined;
  const enabledHost = new Set(metadata?.hostMethods ?? []);
  for (const name of enabledSDK) assert.ok(registry.methods.some(method => method.surface === 'sdk' && method.name === name && method.contractStatus === 'defined'));
  for (const name of enabledHost) assert.ok(registry.methods.some(method => method.surface === 'host' && method.name === name && method.contractStatus === 'defined'));
  registry.methods = registry.methods.map(method => ({ ...method, availability: (method.surface === 'sdk' ? enabledSDK : enabledHost).has(method.name) ? 'implemented' : 'unavailable' }));
  const packs = json('packages/data/published-packs.json');
  let example, inputs = {};
  if (profile === 'r0') ({ tutorialStudy: example } = await import('../apps/web/src/tutorial.ts'));
  else {
    example = readFileSync('tests/contracts/r1-reference.ts', 'utf8');
    const pack = packs.packs.find(item => item.content === 'synthetic'); assert.ok(pack);
    const base = path.resolve('apps/web/public/data-packs', pack.basePath), manifestBytes = readFileSync(path.join(base, pack.manifestPath));
    assert.equal(sha(manifestBytes), pack.manifestSHA256);
    const manifest = JSON.parse(manifestBytes);
    const studies = [];
    for (const shard of manifest.shards.filter(item => item.kind === 'recipes')) {
      assert.ok(/^[A-Za-z0-9_./-]+$/.test(shard.path) && !shard.path.split('/').includes('..'));
      const bytes = readFileSync(path.join(base, shard.path)); assert.equal(sha(bytes), shard.sha256);
      studies.push(...JSON.parse(bytes).filter(record => record.kind === 'synthetic-reference-study'));
    }
    assert.ok(studies.length && studies[0].costScenario, 'Verified tutorial scenario required for the public example');
    assert.ok(studies.every(study => JSON.stringify(study.costScenario) === JSON.stringify(studies[0].costScenario)), 'Tutorial scenarios must share the exact baseline');
    inputs = { costScenarios: { baseline: studies[0].costScenario } };
  }
  const schemaDirectory = 'packages/contracts/schemas/v1';
  const files = documentationFiles({ identity, profile, registry, schemas: readdirSync(schemaDirectory).sort().map(name => json(path.join(schemaDirectory, name))),
    sdk: readFileSync('packages/sdk/generated/crystal.d.ts', 'utf8'), errors: json('packages/contracts/errors.json'), units: json('packages/contracts/units.json'), packs,
    host: metadata ? { status: 'implemented', methods: metadata.hostMethods, limits: metadata.limits, retention: metadata.retention, profileVersion: metadata.profileVersion } : null,
    example, inputs });
  const root = path.resolve(directory);
  for (const [name, text] of files) { const target = path.resolve(root, name); assert.ok(target.startsWith(root + path.sep)); mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, text); }
  return { profile, files: [...files].map(([name, text]) => ({ path: name, bytes: Buffer.byteLength(text), sha256: sha(text) })) };
}
