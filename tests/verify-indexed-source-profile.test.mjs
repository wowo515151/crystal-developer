import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { verifyHostedConsumerInputs, verifyHostedWorkflowBinding, verifyIndexedSourceProfile } from '../scripts/verify-indexed-source-profile.mjs';

const sourceRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const profile = 'solver-pipeline/hosted-fixture/profile.json';
const source = 'packages/example.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const origin = 'https://github.com/wowo515151/crystal-developer.git';

test('inline profile guard uses canonical digest and rejects CRLF, conflicts and ambiguity', () => {
  const canonical = sha(Buffer.from('{\n}\n'));
  const worktree = sha(Buffer.from('{\r\n}\r\n'));
  assert.notEqual(canonical, worktree);
  const guard = pin => `[[ "$(sha256sum "$profile" | cut -d ' ' -f 1)" == '${pin}' ]]`;
  const check = extra => verifyHostedWorkflowBinding(Buffer.from(`profile=${profile}\n${extra}\n"$node" scripts/fixture.mjs\n`),
    profile, canonical, { runner: 'scripts/fixture.mjs' });
  assert.doesNotThrow(() => check(guard(canonical)));
  assert.throws(() => check(guard(worktree)), /profile SHA-256 mismatch/);
  assert.throws(() => check(guard(canonical) + '\nPROFILE_SHA256: ' + worktree), /profile SHA-256 mismatch/);
  assert.throws(() => check(guard(canonical) + '\n' + guard(canonical)), /duplicate inline/);
  assert.throws(() => check(guard(canonical).replace('==', '!=')), /Unsupported/);
  assert.doesNotThrow(() => check(''));
});

test('checks literal workflow profile counts against the verified inventory', () => {
  const profile = 'solver-pipeline/hosted-fixture/profile.json';
  const check = guard => verifyHostedWorkflowBinding(Buffer.from('profile=' + profile + '\n' + guard), profile,
    '0'.repeat(64), { runner: 'scripts/fixture.mjs' }, { files: 227, assets: 23 });
  const invocation = '\n"$node" scripts/fixture.mjs\n';
  const guard = "jq -e '(.files | length == 227) and (.assets | length == 23)' \"$profile\"";
  assert.doesNotThrow(() => check(guard + invocation));
  assert.throws(() => check(guard.replace('227', '225') + invocation), /files count mismatch/);
  assert.throws(() => check(guard + '\n' + guard + invocation), /count mismatch or ambiguity/);
  assert.throws(() => check(guard.replace('== 227', '> 0') + invocation), /files count mismatch/);
  assert.doesNotThrow(() => check("jq -e '(.files | length) == 227' \"$profile\"" + invocation));
});

test('binds the exact indexed-profile verifier pipeline and rejects altered arguments', () => {
  const selected = 'solver-pipeline/hosted-generated-discovery-workbench/profile.json';
  const runner = 'scripts/verify-generated-discovery-workbench.mjs';
  const fixture = 'apps/web/owned-workbench/hosted-generated-discovery-workbench-fixture.mjs';
  const runnerSHA256 = 'a'.repeat(64), profileSHA256 = 'b'.repeat(64);
  const command = `"$node" scripts/verify-indexed-source-profile.mjs --profile ${selected} --sha-pinned --workbench --runner ${runner} --runner-sha256 ${runnerSHA256} --fixture ${fixture} | jq -c '{profile,profileGitBlob,files,assets,bytes,buildInputs,resultRoute}'`;
  const actualRunner = `"$node" --experimental-strip-types ${runner}`;
  const workflow = `profile='${selected}'\n[[ "$(sha256sum "$profile" | cut -d ' ' -f 1)" == '${profileSHA256}' ]]\n${command}\n${actualRunner}\n`;
  const options = { shaPinned: true, workbench: true, runner, runnerSHA256, fixture };
  assert.deepEqual(verifyHostedWorkflowBinding(Buffer.from(workflow), selected, profileSHA256, options,
    { files: 446, assets: 23 }), options);
  for (const changed of [
    command.replace(runnerSHA256, 'c'.repeat(64)),
    command.replace('--workbench ', ''),
    command.replace('--profile ' + selected, '--profile ' + profile),
    command.replace(' | jq -c', ' | tee -a "$GITHUB_OUTPUT"'),
    command.replace('--runner ' + runner, '--runner $(cat /tmp/runner)'),
  ]) assert.throws(() => verifyHostedWorkflowBinding(Buffer.from(workflow.replace(command, changed)),
    selected, profileSHA256, options, { files: 446, assets: 23 }));
  for (const changedRunner of [
    '',
    actualRunner.replace(runner, 'scripts/replaced-runner.mjs'),
    actualRunner + ' && echo bypass',
    actualRunner + '\n' + actualRunner,
    actualRunner.replace('--experimental-strip-types', '--check'),
    actualRunner.replace('--experimental-strip-types', '--help'),
    actualRunner.replace('--experimental-strip-types', '--unreviewed-flag'),
  ]) assert.throws(() => verifyHostedWorkflowBinding(Buffer.from(workflow.replace(actualRunner, changedRunner)),
    selected, profileSHA256, options, { files: 446, assets: 23 }));
  assert.throws(() => verifyHostedWorkflowBinding(Buffer.from(workflow + command + '\n'), selected,
    profileSHA256, options, { files: 446, assets: 23 }), /Ambiguous indexed profile verifier invocation/);
  const unsupported = `profile='${selected}'\n"$node" scripts/verify-indexed-source-profile.mjs --profile ${selected}\n`;
  assert.throws(() => verifyHostedWorkflowBinding(Buffer.from(unsupported), selected, profileSHA256,
    { runner, runnerSHA256, fixture, workbench: true, shaPinned: true }), /Unsupported indexed profile verifier invocation/);
});

test('binds serving and boot profile guards to one direct first-party runner command', () => {
  const selected = 'solver-pipeline/hosted-owned-serving/profile.json';
  const runner = 'scripts/verify-owned-workbench-serving.mjs';
  const profileSHA256 = 'd'.repeat(64), runnerSHA256 = 'e'.repeat(64);
  const workflow = `profile='${selected}'\n[[ "$(sha256sum "$profile" | cut -d ' ' -f 1)" == '${profileSHA256}' ]]\nEXPECTED_PROFILE_SHA256: ${profileSHA256}\n"$node" --experimental-strip-types ${runner}\n`;
  const options = { runner, runnerSHA256, workbench: true };
  assert.doesNotThrow(() => verifyHostedWorkflowBinding(Buffer.from(workflow), selected, profileSHA256, options,
    { files: 452, assets: 25 }));
  assert.throws(() => verifyHostedWorkflowBinding(Buffer.from(workflow.replace(runner, 'scripts/other.mjs')),
    selected, profileSHA256, options, { files: 452, assets: 25 }), /Missing literal hosted workflow runner/);
  assert.throws(() => verifyHostedWorkflowBinding(Buffer.from(workflow + `"$node" ${runner}\n`), selected,
    profileSHA256, options, { files: 452, assets: 25 }), /Ambiguous literal hosted workflow runner/);
  assert.throws(() => verifyHostedWorkflowBinding(Buffer.from(workflow.replace(profileSHA256, 'f'.repeat(64))),
    selected, profileSHA256, options, { files: 452, assets: 25 }), /profile SHA-256 mismatch/);
});

test('binds the selected fixture POST route to the selected runner', () => {
  const runner = 'scripts/fixture-runner.mjs', fixture = 'apps/web/fixture.mjs';
  const check = (post, accept) => {
    const bytes = new Map([[runner, Buffer.from(accept)], [fixture, Buffer.from(post)]]);
    const entries = [...bytes].map(([path, data]) => ({ path, sha256: sha(data) }));
    return verifyHostedConsumerInputs(entries, path => bytes.get(path), { runner, runnerSHA256: sha(bytes.get(runner)), fixture });
  };
  const post = "fetch('/__example_result', { method: 'POST' })";
  const accept = "request.method === 'POST' && request.url === '/__example_result'";
  assert.equal(check(post, accept).resultRoute, '/__example_result');
  assert.throws(() => check(post, accept.replace('example', 'other')), /route mismatch/);
  assert.throws(() => check('', accept), /Missing or ambiguous/);
  assert.throws(() => check(post + '\n' + post, accept), /Missing or ambiguous/);
  assert.throws(() => check(post, accept + '\n' + accept), /Missing or ambiguous/);
});

function fixture(work) {
  const parent = path.join(sourceRoot, '.runtime');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(path.join(parent, 'indexed-profile-fixture-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0' });
  const git = (args, input) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], { cwd: root, env, input, stdio: ['pipe','pipe','pipe'] });
  const put = (name, bytes) => { const file = path.join(root, name); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, bytes); };
  try {
    git(['init','--template=','--object-format=sha1']);
    git(['config','--local','remote.origin.url',origin]);
    put('.gitattributes', '*.mjs text eol=lf\n');
    const raw = Buffer.from('// fixture\r\nexport const value = 1;\r\n');
    put(source, raw); git(['add','--','.gitattributes',source]);
    const oid = git(['rev-parse', ':' + source]).toString().trim();
    const canonical = git(['cat-file','blob',oid]);
    const entry = { path: source, gitBlob: oid, sha256: sha(canonical), bytes: canonical.length };
    const stageProfile = entries => {
      put(profile, JSON.stringify({ version: 1, files: entries, assets: [] }));
      git(['add','--',profile]);
    };
    stageProfile([entry]);
    return work({ root, git, put, raw, canonical, entry, stageProfile });
  } finally {
    const resolved = realpathSync(root), base = realpathSync(parent);
    if (path.dirname(resolved) !== base || !path.basename(resolved).startsWith('indexed-profile-fixture-'))
      throw new Error('Refusing cleanup outside the isolated fixture');
    rmSync(resolved, { recursive: true, force: true });
  }
}

test('optional tree coverage binds the selected index or exact commit', () => fixture(({ root, git, put, entry, stageProfile }) => {
  const options = { treePrefixes: ['packages/'] };
  assert.equal(verifyIndexedSourceProfile(root, profile, options).files, 1);
  const tree = git(['write-tree']).toString().trim();
  const commit = git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit-tree',tree], 'fixture\n').toString().trim();
  const extra = 'packages/extra.mjs', bytes = Buffer.from('// extra\n');
  put(extra, bytes); git(['add','--',extra]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, options), /tree coverage mismatch/);
  assert.equal(verifyIndexedSourceProfile(root, profile, { ...options, commit }).commit, commit);
  assert.equal(verifyIndexedSourceProfile(root, profile).files, 1);
  const extraEntry = { path: extra, gitBlob: git(['rev-parse', ':' + extra]).toString().trim(), sha256: sha(bytes) };
  stageProfile([entry, extraEntry]);
  assert.equal(verifyIndexedSourceProfile(root, profile, options).files, 2);
  git(['update-index','--force-remove','--',extra]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, options), /tree coverage mismatch/);
  const badTree = git(['write-tree']).toString().trim();
  const badCommit = git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit-tree',badTree], 'fixture\n').toString().trim();
  assert.throws(() => verifyIndexedSourceProfile(root, profile, { ...options, commit: badCommit }), /tree coverage mismatch/);
  for (const prefix of ['../','packages','packages/../','--bad/'])
    assert.throws(() => verifyIndexedSourceProfile(root, profile, { treePrefixes: [prefix] }), /Invalid tree prefix/);
}));

test('uses staged canonical bytes despite CRLF working bytes', () => fixture(({ root, raw, canonical, entry, stageProfile }) => {
  assert.notEqual(sha(raw), sha(canonical));
  const result = verifyIndexedSourceProfile(root, profile);
  assert.equal(result.files, 1); assert.equal(result.entries[0].gitBlob, entry.gitBlob);
  assert.equal(result.bytes, canonical.length);
  stageProfile([{ ...entry, sha256: sha(raw) }]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /SHA-256 mismatch/);
  stageProfile([{ ...entry, bytes: canonical.length + 1 }]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /Byte count mismatch/);
}));

test('checks the selected runner and every owned workbench input before dispatch', () => fixture(({ root, git, put, entry, stageProfile }) => {
  const pin = (name, bytes) => {
    put(name, bytes); git(['add','--',name]);
    const gitBlob = git(['rev-parse', ':' + name]).toString().trim();
    const canonical = git(['cat-file','blob',gitBlob]);
    return { path: name, gitBlob, sha256: sha(canonical) };
  };
  const runner = 'scripts/fixture-runner.mjs';
  const old = pin(runner, '// old\n');
  const current = pin(runner, '// current\n');
  const extra = pin('packages/extra.mjs', '// required\n');
  const row = item => ({ path: item.path, sha256: item.sha256 });
  const manifest = pin('scripts/owned-workbench-manifest.json', JSON.stringify({ version: 1,
    modules: [row(entry), row(extra)], assets: [], entry: row(pin('apps/web/owned-workbench/entry.mjs', '// entry\n')),
    html: row(pin('apps/web/owned-workbench/index.html', '<html>\n')),
    style: row(pin('apps/web/owned-workbench/workbench.css', 'body {}\n')) }));
  const app = ['apps/web/owned-workbench/entry.mjs','apps/web/owned-workbench/index.html','apps/web/owned-workbench/workbench.css'].map(path => {
    const gitBlob = git(['rev-parse', ':' + path]).toString().trim();
    return { path, gitBlob, sha256: sha(git(['cat-file','blob',gitBlob])) };
  });
  const options = { runner, runnerSHA256: current.sha256, workbench: true };
  stageProfile([entry, extra, ...app, manifest, old]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, options), /Git blob mismatch/);
  stageProfile([entry, ...app, manifest, current]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, options), /Missing hosted consumer input: packages\/extra/);
  stageProfile([entry, extra, ...app, manifest, current]);
  assert.equal(verifyIndexedSourceProfile(root, profile, options).buildInputs, 5);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, { ...options, runnerSHA256: old.sha256 }), /runner SHA-256 mismatch/);
  const workflow = '.github/workflows/fixture.yml';
  const writeWorkflow = hash => {
    put(workflow, 'profile=' + profile + '\nrunner=' + runner + '\n  RUNNER_SHA256: ' + hash + '\n');
    git(['add','--',workflow]);
  };
  writeWorkflow(old.sha256);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, { workflow, workbench: true }), /runner SHA-256 mismatch/);
  writeWorkflow(current.sha256);
  assert.equal(verifyIndexedSourceProfile(root, profile, { workflow, workbench: true }).buildInputs, 5);
  const shaOnly = [entry, extra, ...app, manifest, current].map(({ gitBlob, ...row }) => row);
  stageProfile(shaOnly);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, { workflow, workbench: true }), /Invalid or duplicate profile entry/);
  assert.equal(verifyIndexedSourceProfile(root, profile, { workflow, workbench: true, shaPinned: true }).buildInputs, 5);
  stageProfile(shaOnly.map(row => row.path === runner ? { ...row, sha256: old.sha256 } : row));
  assert.throws(() => verifyIndexedSourceProfile(root, profile, { workflow, workbench: true, shaPinned: true }), /SHA-256 mismatch/);
  stageProfile(shaOnly);
  const tree = git(['write-tree']).toString().trim();
  const commit = git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit-tree',tree], 'fixture\n').toString().trim();
  stageProfile([entry, ...app, manifest, current]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile, { workflow, workbench: true, shaPinned: true }), /Missing hosted consumer input/);
  assert.equal(verifyIndexedSourceProfile(root, profile, { commit, workflow, workbench: true, shaPinned: true }).buildInputs, 5);
  const literal = Buffer.from('profile=\'' + profile + '\'\n"$node" --experimental-strip-types ' + runner + ' >/dev/null 2>&1\n');
  assert.equal(verifyHostedWorkflowBinding(literal, profile, '0'.repeat(64), options).runner, runner);
  assert.throws(() => verifyHostedWorkflowBinding(literal, 'solver-pipeline/hosted-other/profile.json', '0'.repeat(64), options), /profile mismatch/);
  assert.throws(() => verifyHostedWorkflowBinding(Buffer.concat([literal, Buffer.from('PROFILE_SHA256: invalid\n')]),
    profile, '0'.repeat(64), options), /profile SHA-256 mismatch/);
}));

test('accepts only the pinned workbench notice and solar input paths outside standard roots', () => fixture(({ root, git, put, stageProfile }) => {
  const paths = ['LICENSE','THIRD_PARTY_NOTICES','solar-reference/schinke-2015-silicon-alpha-table-i.json'];
  const entries = paths.map(name => {
    const bytes = Buffer.from('synthetic fixture\n'); put(name, bytes); git(['add','--',name]);
    const gitBlob = git(['rev-parse', ':' + name]).toString().trim();
    return { path: name, gitBlob, sha256: sha(bytes) };
  });
  stageProfile(entries);
  assert.equal(verifyIndexedSourceProfile(root, profile).files, 3);
  for (const name of ['OTHER_LICENSE','solar-reference/other.json']) {
    stageProfile([{ ...entries[0], path: name }]);
    assert.throws(() => verifyIndexedSourceProfile(root, profile), /Invalid or duplicate/);
  }
}));

test('rejects stale, missing, unsafe, duplicate and non-regular index entries', () => fixture(({ root, git, put, entry, stageProfile }) => {
  put(source, '// changed\n'); git(['add','--',source]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /Git blob mismatch/);
  stageProfile([{ ...entry, path: 'packages/missing.mjs' }]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /Missing, unmerged/);
  for (const name of ['../escape','--help','packages/../escape','C:/escape','packages\\escape','.git/config'])
    { stageProfile([{ ...entry, path: name }]); assert.throws(() => verifyIndexedSourceProfile(root, profile), /Invalid or duplicate/); }
  git(['update-index','--cacheinfo','100644,' + entry.gitBlob + ',' + source]);
  stageProfile([entry, entry]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /duplicate/);
  git(['update-index','--cacheinfo','120000,' + entry.gitBlob + ',' + source]);
  stageProfile([entry]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /non-regular/);
  git(['update-index','--cacheinfo','160000,' + entry.gitBlob + ',' + source]);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /non-regular/);
  git(['update-index','--index-info'], '0 ' + '0'.repeat(40) + '\t' + source + '\n' +
    '100644 ' + entry.gitBlob + ' 1\t' + source + '\n100644 ' + entry.gitBlob + ' 2\t' + source + '\n');
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /unmerged/);
  assert.throws(() => verifyIndexedSourceProfile(root, '--help'), /hosted profile path/);
  git(['config','--local','remote.origin.url','https://example.invalid/repository.git']);
  assert.throws(() => verifyIndexedSourceProfile(root, profile), /Unexpected repository origin/);
}));
