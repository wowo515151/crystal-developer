// Inert Git-object check. Does not import the trial, fetch data or read targets.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const source = process.argv[2];
assert.match(source ?? '', /^[a-f0-9]{40}$/);
const git = (...args) => execFileSync('git', args, { maxBuffer: 2 * 1024 * 1024 });
const object = path => git('show', source + ':' + path);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(git('cat-file', '-t', source).toString().trim(), 'commit');
const lockBytes = object('model-pipeline/cd057-signature-source-lock.json');
assert.equal(sha(lockBytes), 'e3ed3ea3d56002cce64133b5a27e7b6ec65623f0c35f93c2a985768d0eafadbf');
const lock = JSON.parse(lockBytes);
const entries = Object.entries(lock.sourceSHA256);
for (const [path, hash] of entries) {
  assert.match(path, /^[A-Za-z0-9_./-]+$/);
  assert.ok(!path.split('/').some(part => !part || part === '.' || part === '..'));
  assert.match(hash, /^[a-f0-9]{64}$/);
  // Only object metadata is read for data-bearing files.
  assert.equal(git('cat-file', '-t', source + ':' + path).toString().trim(), 'blob', path);
}
const codeAndMetadata = [
  'model-pipeline/broad-compact-study.py',
  'model-pipeline/broad_cohort_grouping.py',
  'model-pipeline/signature-cohort-study.py',
  'data-pipeline/pipeline.py',
  'data-pipeline/reviewed-pins.json',
];
for (const path of codeAndMetadata) assert.equal(sha(object(path)), lock.sourceSHA256[path], path);
console.log(JSON.stringify({ source, lockEntries: entries.length, codeAndMetadataVerified: codeAndMetadata.length,
  dataBodiesRead: false, trialExecuted: false, acquisition: false, originalFailureCause: 'unknown' }));
