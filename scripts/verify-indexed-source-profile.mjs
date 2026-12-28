import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const origin = 'https://github.com/wowo515151/crystal-developer.git';
const maxBlob = 32 * 1024 * 1024, maxTotal = 256 * 1024 * 1024;
const digest = (kind, bytes) => createHash(kind).update(bytes).digest('hex');
const requireValue = (value, message) => { if (!value) throw new Error(message); };

/** Check the maintained sparse checkout loop against every pinned member.
 * This recognizes its literal case alternatives and anchored directory guard.
 * Other workflow forms remain subject to their own binding review.
 */
export function verifyHostedSparseRetrievalClosure(workflowBytes, entries) {
  const text = workflowBytes.toString('utf8');
  if (!text.includes('git sparse-checkout set --no-cone') || !text.includes('case "$file" in')) return undefined;
  const blocks = [...text.matchAll(/case "\$file" in\s*([\s\S]*?)\besac/g)];
  requireValue(blocks.length === 1, 'Ambiguous sparse retrieval guard');
  const lines = blocks[0][1].split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const literals = new Set(), prefixes = new Set(), scopedPrefixes = new Set();
  let guarded = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const literal = /^([A-Za-z0-9_./|\-]+)\)\s*;;$/.exec(line);
    if (literal) { for (const path of literal[1].split('|')) literals.add(path); continue; }
    const scoped = /^([A-Za-z0-9_./-]+)\/\*\)$/.exec(line);
    if (scoped) {
      const expected = '[[ "$file" =~ ^' + scoped[1] + '/[A-Za-z0-9_./-]+$ && "$file" != *..* ]] ;;';
      requireValue(lines[++i] === expected, 'Unsupported scoped sparse retrieval guard');
      scopedPrefixes.add(scoped[1]);
      continue;
    }
    const guard = /^\*\) \[\[ "\$file" =~ \^\(([A-Za-z0-9_/|\-]+)\)\/\[A-Za-z0-9_\.\/\-\]\+\$ && "\$file" != \*\.\.\* \]\]\s*;;$/.exec(line);
    requireValue(guard && !guarded, 'Unsupported sparse retrieval guard');
    guarded = true;
    for (const prefix of guard[1].split('|')) prefixes.add(prefix);
  }
  requireValue(guarded, 'Missing sparse retrieval directory guard');
  for (const entry of entries) {
    const path = entry.path;
    const allowed = literals.has(path) || (!path.includes('..') &&
      [...prefixes].some(prefix => path.startsWith(prefix + '/') && /^[A-Za-z0-9_./-]+$/.test(path.slice(prefix.length + 1))));
    requireValue(allowed, 'Sparse retrieval excludes pinned member: ' + path);
  }
  return { members: entries.length, literalPaths: literals.size, directoryPrefixes: prefixes.size,
    scopedPrefixes: scopedPrefixes.size };
}
const safePath = value => typeof value === 'string' && value.length <= 240 &&
  /^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/.test(value) &&
  (['apps','packages','dataviewer','scripts','tests','solver-pipeline','docs','reference-pipeline',
    'recipe-pipeline','literature-pipeline'].includes(value.split('/')[0]) ||
    ['LICENSE','THIRD_PARTY_NOTICES','detector-reference/liu-2023-response.json','solar-reference/schinke-2015-silicon-alpha-table-i.json',
      'electronic-pipeline/fixtures/baseline-728871/library.json',
      'electronic-pipeline/fixtures/baseline-728871/data/materials-cloud-al-neutral/neutral-density.cube.gz',
      'electronic-pipeline/fixtures/baseline-728871/data/water-b3lyp-631gstar/mo4.cube.gz',
      'electronic-pipeline/fixtures/baseline-728871/data/water-b3lyp-631gstar/density.cube.gz',
      'electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/qm9_000014__frame-000270.json.gz',
      'electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/qm9_000015__frame-000254.json.gz'].includes(value)) &&
  value.split('/').every(part => part && !part.startsWith('-') && !part.startsWith('.'));

/** Check explicitly selected hosted consumers against already verified canonical blobs.
 * The caller supplies the workflow's reviewed runner hash. No paths are added to the profile.
 */
export function verifyHostedConsumerInputs(entries, readMember, { runner, runnerSHA256, fixture, workbench = false } = {}) {
  const members = new Map(entries.map(entry => [entry.path, entry]));
  requireValue(members.size === entries.length, 'Duplicate hosted member');
  const read = name => {
    requireValue(safePath(name) && members.has(name), 'Missing hosted consumer input: ' + name);
    const bytes = readMember(name);
    requireValue(digest('sha256', bytes) === members.get(name).sha256, 'Hosted member SHA-256 mismatch: ' + name);
    return bytes;
  };
  if (runner !== undefined || runnerSHA256 !== undefined) {
    requireValue(safePath(runner) && /^scripts\/[A-Za-z0-9_./-]+\.mjs$/.test(runner) &&
      typeof runnerSHA256 === 'string' && /^[0-9a-f]{64}$/.test(runnerSHA256), 'Invalid hosted runner binding');
    requireValue(digest('sha256', read(runner)) === runnerSHA256, 'Hosted runner SHA-256 mismatch: ' + runner);
  }
  let resultRoute;
  if (fixture !== undefined) {
    requireValue(runner && safePath(fixture) && /^apps\/web\/[A-Za-z0-9_./-]+\.mjs$/.test(fixture), 'Invalid hosted fixture binding');
    const posted = [...read(fixture).toString('utf8').matchAll(/\b(?:fetch|realFetch)\(\s*['"](\/__[A-Za-z0-9_]+)['"]\s*,\s*\{\s*method:\s*['"]POST['"]/g)];
    const accepted = [...read(runner).toString('utf8').matchAll(/request\.method\s*===\s*['"]POST['"]\s*&&\s*request\.url\s*===\s*['"](\/__[A-Za-z0-9_]+)['"]/g)];
    requireValue(posted.length === 1 && accepted.length === 1, 'Missing or ambiguous hosted result route');
    requireValue(posted[0][1] === accepted[0][1], 'Hosted result route mismatch');
    resultRoute = posted[0][1];
  }
  let buildInputs = 0;
  if (workbench) {
    const manifest = JSON.parse(read('scripts/owned-workbench-manifest.json').toString('utf8'));
    requireValue(manifest.version === 1 && Array.isArray(manifest.modules) && Array.isArray(manifest.assets) &&
      (manifest.notices === undefined || Array.isArray(manifest.notices)), 'Invalid owned workbench manifest');
    // Mirror the builder's input classes so malformed manifests fail before hosted execution.
    requireValue(manifest.entry?.path === 'apps/web/owned-workbench/entry.mjs' &&
      manifest.html?.path === 'apps/web/owned-workbench/index.html' &&
      manifest.style?.path === 'apps/web/owned-workbench/workbench.css' &&
      (manifest.standalone === undefined || (manifest.standalone?.html?.path === 'apps/web/chain-a/index.html' &&
        manifest.standalone?.style?.path === 'apps/web/chain-a/style.css')) &&
      (manifest.standaloneChainB === undefined || manifest.standaloneChainB?.html?.path === 'apps/web/chain-b/index.html') &&
      (manifest.browserWorkers === undefined || (Array.isArray(manifest.browserWorkers) &&
        manifest.browserWorkers.every(item => ['dataviewer/solvers/adapters/gpujs-matmul-worker.js',
          'dataviewer/solvers/adapters/openchemlib-worker.mjs'].includes(item?.path)))) &&
      manifest.modules.every(item => typeof item?.path === 'string' && /\.(?:ts|json|mjs)$/.test(item.path)) &&
      manifest.assets.every(item => typeof item?.path === 'string' && item.path.startsWith('apps/web/public/data-packs/')) &&
      (manifest.notices ?? []).every(item => ['LICENSE', 'THIRD_PARTY_NOTICES'].includes(item?.path)),
      'Owned workbench input class mismatch');
    const inputs = [...manifest.modules, ...(manifest.browserWorkers ?? []), ...manifest.assets, ...(manifest.notices ?? []), manifest.entry, manifest.html, manifest.style,
      ...(manifest.standalone ? [manifest.standalone.html, manifest.standalone.style] : []),
      ...(manifest.standaloneChainB ? [manifest.standaloneChainB.html] : [])];
    const paths = inputs.map(item => item?.path);
    requireValue(paths.every(safePath) && new Set(paths).size === paths.length && paths.length <= 5000,
      'Invalid or duplicate owned workbench input');
    for (const item of inputs) {
      requireValue(typeof item.sha256 === 'string' && /^[0-9a-f]{64}$/.test(item.sha256), 'Invalid workbench input hash');
      const bytes = read(item.path);
      const normalized = manifest.assets.includes(item) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
      requireValue(digest('sha256', normalized) === item.sha256, 'Owned workbench input SHA-256 mismatch: ' + item.path);
    }
    buildInputs = inputs.length;
  }
  return { ...(runner ? { runner } : {}), ...(fixture ? { fixture, resultRoute } : {}), ...(workbench ? { buildInputs } : {}) };
}

/** Bind the two maintained workflow forms to their literal profile and runner pins.
 * This is a source check of the selected workflow, not a general YAML interpreter.
 */
export function verifyHostedWorkflowBinding(bytes, profile, profileSHA256, options = {}, counts) {
  const text = bytes.toString('utf8');
  const one = (pattern, label) => {
    const matches = [...text.matchAll(pattern)];
    requireValue(matches.length === 1, 'Missing or ambiguous hosted workflow ' + label);
    return matches[0][1];
  };
  const declaredProfile = one(/^\s*profile=['"]?([A-Za-z0-9_./-]+)['"]?\s*$/gm, 'profile');
  requireValue(declaredProfile === profile, 'Hosted workflow profile mismatch');
  if (counts) for (const name of ['files', 'assets']) {
    const occurrences = [...text.matchAll(new RegExp('\\.' + name + '\\s*\\|\\s*length\\b', 'g'))];
    const guards = [...text.matchAll(new RegExp('\\(\\.' + name + '\\s*\\|\\s*length\\s*(?:==\\s*(\\d+)\\)|\\)\\s*==\\s*(\\d+))', 'g'))];
    requireValue(occurrences.length === guards.length && guards.length <= 1 &&
      guards.every(match => Number(match[1] ?? match[2]) === counts[name]), 'Hosted workflow ' + name + ' count mismatch or ambiguity');
  }
  const values = name => text.split(/\r?\n/).filter(line => new RegExp('^\\s*' + name + ':').test(line))
    .map(line => line.trim().slice(name.length + 1).trim());
  // Maintained literal shell guard: compare against the canonical profile blob,
  // never a CRLF worktree digest. Unsupported/duplicate guards fail explicitly.
  const inlineGuards = text.split(/\r?\n/).filter(line => line.includes('sha256sum "$profile"'));
  const inlinePins = inlineGuards.map(line => line.match(/^\s*\[\[\s*"\$\(sha256sum "\$profile" \| cut -d ' ' -f 1\)"\s*==\s*'([0-9a-f]{64})'\s*\]\]\s*$/)?.[1]);
  requireValue(inlineGuards.length <= 1 && inlinePins.every(Boolean), 'Unsupported or duplicate inline profile SHA-256 guard');
  const profilePins = [...values('PROFILE_SHA256'), ...inlinePins];
  requireValue(new Set(profilePins).size <= 1 && profilePins.every(pin => /^[0-9a-f]{64}$/.test(pin) && pin === profileSHA256),
    'Hosted workflow profile SHA-256 mismatch');
  const runners = [...text.matchAll(/^\s*runner=([A-Za-z0-9_./-]+)\s*$/gm)];
  const pins = [...new Set(values('RUNNER_SHA256'))];
  requireValue(runners.length <= 1 && pins.length <= 1 && pins.every(pin => /^[0-9a-f]{64}$/.test(pin)) && runners.length === pins.length,
    'Ambiguous hosted workflow runner binding');
  if (runners.length) {
    requireValue(!options.runner || options.runner === runners[0][1], 'Hosted workflow runner mismatch');
    requireValue(!options.runnerSHA256 || options.runnerSHA256 === pins[0], 'Hosted workflow runner pin mismatch');
    return { ...options, runner: runners[0][1], runnerSHA256: pins[0] };
  }
  const indexedInvocations = text.split(/\r?\n/).filter(line => line.includes('scripts/verify-indexed-source-profile.mjs'));
  if (indexedInvocations.length) {
    requireValue(indexedInvocations.length === 1, 'Ambiguous indexed profile verifier invocation');
    const invocation = /^\s*"\$node"\s+scripts\/verify-indexed-source-profile\.mjs\s+--profile\s+([A-Za-z0-9_./-]+)\s+--sha-pinned\s+--workbench\s+--runner\s+([A-Za-z0-9_./-]+)\s+--runner-sha256\s+([a-f0-9]{64})\s+--fixture\s+([A-Za-z0-9_./-]+)\s*\|\s*jq\s+-c\s+'[^'\r\n]+'\s*$/.exec(indexedInvocations[0]);
    requireValue(invocation, 'Unsupported indexed profile verifier invocation');
    const [, declaredProfile, declaredRunner, declaredRunnerSHA256, declaredFixture] = invocation;
    requireValue(declaredProfile === profile, 'Hosted workflow profile mismatch');
    requireValue(options.shaPinned === true && options.workbench === true &&
      options.runner === declaredRunner && options.runnerSHA256 === declaredRunnerSHA256 &&
      options.fixture === declaredFixture, 'Hosted indexed verifier binding mismatch');
    const directLines = text.split(/\r?\n/).filter(line =>
      /^\s*"\$node"/.test(line) && line.includes(declaredRunner) && !line.includes('scripts/verify-indexed-source-profile.mjs'));
    const escapedRunner = declaredRunner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const directPattern = new RegExp('^\\s*"\\$node"(?:\\s+--experimental-strip-types)?\\s+' + escapedRunner + '(?:\\s+>\\/dev\\/null 2>&1)?\\s*$');
    requireValue(directLines.length === 1 && directPattern.test(directLines[0]),
      directLines.length ? 'Ambiguous or unsafe hosted workflow runner command' : 'Missing literal hosted workflow runner');
    return options;
  }
  requireValue(safePath(options.runner) && /^scripts\/[A-Za-z0-9_./-]+\.mjs$/.test(options.runner),
    'Invalid hosted workflow runner');
  const escapedRunner = options.runner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const directRunnerCalls = text.split(/\r?\n/).filter(line => /^\s*"\$node"/.test(line) && line.includes(options.runner));
  const directPattern = new RegExp('^\\s*"\\$node"(?:\\s+--experimental-strip-types)?\\s+' + escapedRunner + '(?:\\s+>\\/dev\\/null 2>&1)?\\s*$');
  requireValue(directRunnerCalls.length === 1, directRunnerCalls.length ?
    'Ambiguous literal hosted workflow runner' : 'Missing literal hosted workflow runner');
  requireValue(directPattern.test(directRunnerCalls[0]), 'Unsupported hosted workflow runner command');
  return options;
}

/** Check one hosted profile and its sources in stage zero of this repository's index. */
export function verifyIndexedSourceProfile(repo, profile, requirements) {
  requireValue(safePath(profile) && /^solver-pipeline\/hosted-[a-z0-9-]+\/profile\.json$/.test(profile),
    'Expected a repository-relative hosted profile path');
  const root = realpathSync(repo);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '',
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' });
  const git = (args, input, maxBuffer = 64 * 1024 * 1024) => execFileSync('git',
    ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd: root, env, input, maxBuffer, stdio: ['pipe','pipe','pipe'] });
  const text = args => git(args).toString('utf8').trim();
  requireValue(path.relative(root, realpathSync(text(['rev-parse','--show-toplevel']))) === '', 'Expected repository root');
  requireValue(text(['config','--local','--no-includes','--get','remote.origin.url']) === origin, 'Unexpected repository origin');
  requireValue(text(['rev-parse','--show-object-format']) === 'sha1', 'Expected SHA-1 Git object format');
  const index = new Map();
  if (requirements?.commit !== undefined) {
    const commit = requirements.commit;
    requireValue(typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit) && text(['cat-file','-t',commit]) === 'commit',
      'Expected an available exact commit');
    for (const entry of git(['ls-tree','-r','-z','--full-tree',commit]).toString('utf8').split('\0')) {
      if (!entry) continue;
      const match = /^(\d{6}) (blob|commit) ([0-9a-f]{40})\t([\s\S]+)$/.exec(entry);
      requireValue(match, 'Malformed Git tree entry');
      const [, mode, type, oid, name] = match;
      index.set(name, [{ mode, oid, stage: '0' }]);
    }
  } else for (const entry of git(['ls-files','--stage','-z']).toString('utf8').split('\0')) {
    if (!entry) continue;
    const match = /^(\d{6}) ([0-9a-f]{40}) ([0-3])\t([\s\S]+)$/.exec(entry);
    requireValue(match, 'Malformed Git index entry');
    const [, mode, oid, stage, name] = match;
    const rows = index.get(name) ?? []; rows.push({ mode, oid, stage }); index.set(name, rows);
  }
  const indexed = name => {
    const rows = index.get(name);
    requireValue(rows?.length === 1 && rows[0].stage === '0' && ['100644','100755'].includes(rows[0].mode),
      'Missing, unmerged or non-regular indexed file: ' + name);
    return rows[0].oid;
  };
  const readBlob = oid => {
    const sizeText = text(['cat-file','-s',oid]);
    requireValue(/^\d+$/.test(sizeText) && Number(sizeText) <= maxBlob, 'Git blob exceeds size limit');
    requireValue(text(['cat-file','-t',oid]) === 'blob', 'Expected Git blob');
    const bytes = git(['cat-file','blob',oid], undefined, maxBlob + 1024);
    requireValue(bytes.length === Number(sizeText) &&
      digest('sha1', Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes])) === oid, 'Git blob identity mismatch');
    return bytes;
  };
  const profileOid = indexed(profile);
  const manifest = JSON.parse(readBlob(profileOid).toString('utf8'));
  requireValue(manifest.version === 1 && Array.isArray(manifest.files) && manifest.files.length > 0 &&
    (manifest.assets === undefined || Array.isArray(manifest.assets)), 'Invalid profile inventory');
  const allEntries = [...manifest.files, ...(manifest.assets ?? [])];
  const selectedPaths = requirements?.paths;
  requireValue(selectedPaths === undefined || (Array.isArray(selectedPaths) && selectedPaths.length > 0 && selectedPaths.length <= 64 &&
    new Set(selectedPaths).size === selectedPaths.length && selectedPaths.every(safePath)), 'Invalid selected profile paths');
  if (selectedPaths) for (const name of selectedPaths)
    requireValue(allEntries.filter(entry => entry?.path === name).length === 1, 'Selected path is absent or ambiguous: ' + name);
  const entries = selectedPaths ? allEntries.filter(entry => selectedPaths.includes(entry?.path)) : allEntries;
  requireValue(entries.length <= 5000, 'Profile entry limit exceeded');
  const treePrefixes = requirements?.treePrefixes ?? [];
  requireValue(Array.isArray(treePrefixes) && treePrefixes.length <= 16 &&
    new Set(treePrefixes).size === treePrefixes.length &&
    treePrefixes.every(prefix => typeof prefix === 'string' && prefix.endsWith('/') &&
      safePath(prefix.slice(0, -1))), 'Invalid tree prefix');
  for (const prefix of treePrefixes) {
    const listed = new Set(entries.filter(entry => typeof entry?.path === 'string' && entry.path.startsWith(prefix)).map(entry => entry.path));
    const actual = [...index.keys()].filter(name => name.startsWith(prefix));
    requireValue(actual.length > 0 && actual.length === listed.size && actual.every(name => listed.has(name)),
      'Git tree coverage mismatch: ' + prefix);
    for (const name of actual) indexed(name);
  }
  const seen = new Set([profile]), selected = [];
  for (const entry of entries) {
    requireValue(entry && safePath(entry.path) && !seen.has(entry.path) &&
      ((requirements?.shaPinned === true && entry.gitBlob === undefined) ||
        (typeof entry.gitBlob === 'string' && /^[0-9a-f]{40}$/.test(entry.gitBlob))) &&
      typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/.test(entry.sha256), 'Invalid or duplicate profile entry');
    seen.add(entry.path);
    const oid = indexed(entry.path);
    requireValue(entry.gitBlob === undefined || oid === entry.gitBlob, 'Indexed Git blob mismatch: ' + entry.path);
    selected.push({ entry, oid });
  }
  const input = selected.map(({ oid }) => oid + '\n').join('');
  const sizes = git(['cat-file','--batch-check=%(objectname) %(objecttype) %(objectsize)'], input)
    .toString('utf8').trim().split('\n');
  requireValue(sizes.length === selected.length, 'Invalid Git object inventory');
  let total = 0;
  sizes.forEach((line, index) => {
    const match = /^([0-9a-f]{40}) blob (\d+)$/.exec(line);
    requireValue(match && match[1] === selected[index].oid && Number(match[2]) <= maxBlob, 'Invalid or oversized Git blob');
    selected[index].size = Number(match[2]); total += Number(match[2]);
    requireValue(total <= maxTotal, 'Profile byte limit exceeded');
  });
  const batch = git(['cat-file','--batch'], input, total + selected.length * 100 + 1024);
  const result = [], canonical = new Map();
  let offset = 0;
  for (const { entry, oid, size } of selected) {
    const end = batch.indexOf(10, offset);
    requireValue(end >= offset && batch.subarray(offset, end).toString('utf8') === oid + ' blob ' + size,
      'Invalid Git batch header');
    const bytes = batch.subarray(end + 1, end + 1 + size);
    requireValue(bytes.length === size && batch[end + 1 + size] === 10 &&
      digest('sha1', Buffer.concat([Buffer.from('blob ' + size + '\0'), bytes])) === oid, 'Git blob identity mismatch');
    offset = end + 2 + size;
    for (const field of ['bytes','size']) if (Object.hasOwn(entry, field))
      requireValue(Number.isSafeInteger(entry[field]) && entry[field] === bytes.length, 'Byte count mismatch: ' + entry.path);
    requireValue(digest('sha256', bytes) === entry.sha256, 'Indexed SHA-256 mismatch: ' + entry.path);
    if (requirements) canonical.set(entry.path, bytes);
    result.push({ path: entry.path, gitBlob: oid, bytes: bytes.length });
  }
  requireValue(offset === batch.length, 'Unexpected Git batch data');
  let consumerOptions = requirements;
  if (requirements?.workflow) {
    requireValue(/^\.github\/workflows\/[a-z0-9-]+\.yml$/.test(requirements.workflow), 'Invalid hosted workflow path');
    consumerOptions = verifyHostedWorkflowBinding(readBlob(indexed(requirements.workflow)), profile,
      digest('sha256', readBlob(profileOid)), requirements, { files: manifest.files.length, assets: (manifest.assets ?? []).length });
  }
  const consumerProof = consumerOptions ? verifyHostedConsumerInputs(entries, name => canonical.get(name), consumerOptions) : {};
  return { profile, profileGitBlob: profileOid, ...(requirements?.commit ? { commit: requirements.commit } : {}), files: manifest.files.length, assets: (manifest.assets ?? []).length,
    ...(selectedPaths ? { selectedPaths } : {}), bytes: total, entries: result, ...consumerProof };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    requireValue(process.argv.length >= 4 && process.argv[2] === '--profile',
      'Usage: node scripts/verify-indexed-source-profile.mjs --profile PATH [--commit SHA] [--workflow PATH] [--runner PATH --runner-sha256 SHA] [--workbench] [--sha-pinned] [--tree-prefix PATH/]');
    const options = {}, args = process.argv.slice(4);
    while (args.length) {
      const flag = args.shift();
      if (flag === '--workbench' && !options.workbench) options.workbench = true;
      else if (flag === '--sha-pinned' && !options.shaPinned) options.shaPinned = true;
      else if (flag === '--workflow' && !options.workflow && args[0] && !args[0].startsWith('--')) options.workflow = args.shift();
      else if (flag === '--commit' && !options.commit && args[0] && !args[0].startsWith('--')) options.commit = args.shift();
      else if (flag === '--runner' && !options.runner && args[0] && !args[0].startsWith('--')) options.runner = args.shift();
      else if (flag === '--runner-sha256' && !options.runnerSHA256 && args[0] && !args[0].startsWith('--')) options.runnerSHA256 = args.shift();
      else if (flag === '--fixture' && !options.fixture && args[0] && !args[0].startsWith('--')) options.fixture = args.shift();
      else if (flag === '--tree-prefix' && args[0] && !args[0].startsWith('--')) (options.treePrefixes ??= []).push(args.shift());
      else if (flag === '--path' && args[0] && !args[0].startsWith('--')) (options.paths ??= []).push(args.shift());
      else throw new Error('Invalid hosted consumer option');
    }
    console.log(JSON.stringify(verifyIndexedSourceProfile(process.cwd(), process.argv[3], Object.keys(options).length ? options : undefined)));
  } catch (error) {
    console.error(error.message); process.exitCode = 1;
  }
}
