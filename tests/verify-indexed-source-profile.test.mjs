import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { verifyIndexedSourceProfile } from '../scripts/verify-indexed-source-profile.mjs';

const sourceRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const profile = 'solver-pipeline/hosted-fixture/profile.json';
const source = 'packages/example.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const origin = 'https://github.com/wowo515151/crystal-developer.git';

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
