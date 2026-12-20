import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const origin = 'https://github.com/wowo515151/crystal-developer.git';
const maxBlob = 32 * 1024 * 1024, maxTotal = 256 * 1024 * 1024;
const digest = (kind, bytes) => createHash(kind).update(bytes).digest('hex');
const requireValue = (value, message) => { if (!value) throw new Error(message); };
const safePath = value => typeof value === 'string' && value.length <= 240 &&
  /^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/.test(value) &&
  (['apps','packages','dataviewer','scripts','tests','solver-pipeline','docs','reference-pipeline',
    'recipe-pipeline','literature-pipeline'].includes(value.split('/')[0]) ||
    ['LICENSE','THIRD_PARTY_NOTICES','solar-reference/schinke-2015-silicon-alpha-table-i.json'].includes(value)) &&
  value.split('/').every(part => part && !part.startsWith('-') && !part.startsWith('.'));

// Reviewed immutable source snapshots. Updating a member requires a new reviewed identity.
const reviews = Object.freeze({
  'd-model-failure': Object.freeze({ commit: '3ddd98216c3e44d36670822096089336785593b6',
    profile: 'solver-pipeline/hosted-d-model-failure/profile.json',
    sha256: '2047d03fcd63573806d6587c1f62c00cd07c7a71562545a108727106ec60685c',
    schemas: 234 }),
  'candidate-proposals': Object.freeze({ commit: '8f65d72424b01387f82d82ea242288dcf743a1b5',
    profile: 'solver-pipeline/hosted-candidate-proposals/profile.json',
    sha256: 'cf8a915fbab7a06612f724b03321c0411de18cef439234f5c8404460c77d51ad',
    schemas: 234 }),
});
const schemaDirectory = 'packages/contracts/schemas/v1/';
const generatorPath = 'scripts/generate-contracts-native.mjs';
const generatorInputs = [generatorPath, 'packages/contracts/registry.json', 'packages/contracts/errors.json',
  'packages/contracts/units.json', 'packages/contracts/src/native-schema-runtime.mjs',
  'packages/contracts/generated/manifest.json'];

/** Check the reviewed bytes and the enumerated schema consumer's complete input set. */
export function verifyReviewedInventory(bytes, review, schemaPaths, generatorText) {
  requireValue(digest('sha256', bytes) === review.sha256, 'Reviewed profile SHA-256 mismatch');
  const profile = JSON.parse(bytes.toString('utf8'));
  requireValue(profile.version === 1 && Array.isArray(profile.files) && Array.isArray(profile.assets) &&
    profile.files.length > 0 && profile.files.length + profile.assets.length <= 5000, 'Reviewed profile inventory limit');
  const paths = [...profile.files, ...profile.assets].map(row => row?.path);
  requireValue(paths.every(safePath) && new Set(paths).size === paths.length, 'Duplicate or invalid reviewed member');
  const members = new Set(paths);
  const listed = paths.filter(path => path.startsWith(schemaDirectory));
  requireValue(schemaPaths.length === review.schemas && new Set(schemaPaths).size === schemaPaths.length &&
    schemaPaths.every(path => path.startsWith(schemaDirectory) && /^[A-Za-z][A-Za-z0-9]*\.schema\.json$/.test(path.slice(schemaDirectory.length))) &&
    listed.length === schemaPaths.length && schemaPaths.every(path => members.has(path)), 'Schema directory closure mismatch');
  requireValue(generatorText.includes("const directory = 'packages/contracts/schemas/v1';") &&
    generatorText.includes('readdirSync(path.join(sourceRoot, directory))') &&
    generatorText.includes("load(directory + '/' + name)"), 'Schema consumer contract changed');
  const loads = [...generatorText.matchAll(/load\('([^']+)'\)/g)].map(match => match[1]);
  requireValue(generatorInputs.every(path => members.has(path)) && loads.every(path => members.has(path)) &&
    generatorInputs.filter(path => path !== generatorPath).every(path => loads.includes(path)),
    'Schema consumer input closure mismatch');
  return { schemas: schemaPaths.length, consumerInputs: loads.length };
}

/** Check one hosted profile and its sources in stage zero of this repository's index. */
function verifySourceProfile(repo, profile, review = null) {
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
  if (review) {
    requireValue(/^[0-9a-f]{40}$/.test(review.commit) && text(['cat-file','-t',review.commit]) === 'commit',
      'Reviewed commit unavailable');
    for (const entry of git(['ls-tree','-r','-z','--full-tree',review.commit]).toString('utf8').split('\0')) {
      if (!entry) continue;
      const match = /^(\d{6}) (blob|commit) ([0-9a-f]{40})\t([\s\S]+)$/.exec(entry);
      requireValue(match, 'Malformed Git tree entry');
      const [, mode, type, oid, name] = match;
      if (type === 'blob') index.set(name, [{ mode, oid, stage: '0' }]);
    }
  } else {
    for (const entry of git(['ls-files','--stage','-z']).toString('utf8').split('\0')) {
      if (!entry) continue;
      const match = /^(\d{6}) ([0-9a-f]{40}) ([0-3])\t([\s\S]+)$/.exec(entry);
      requireValue(match, 'Malformed Git index entry');
      const [, mode, oid, stage, name] = match;
      const rows = index.get(name) ?? []; rows.push({ mode, oid, stage }); index.set(name, rows);
    }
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
  const profileBytes = readBlob(profileOid);
  let reviewProof = null;
  if (review) {
    const schemas = [...index.keys()].filter(path => path.startsWith(schemaDirectory));
    reviewProof = verifyReviewedInventory(profileBytes, review, schemas, readBlob(indexed(generatorPath)).toString('utf8'));
  }
  const manifest = JSON.parse(profileBytes.toString('utf8'));
  requireValue(manifest.version === 1 && Array.isArray(manifest.files) && manifest.files.length > 0 &&
    (manifest.assets === undefined || Array.isArray(manifest.assets)), 'Invalid profile inventory');
  const entries = [...manifest.files, ...(manifest.assets ?? [])];
  requireValue(entries.length <= 5000, 'Profile entry limit exceeded');
  const seen = new Set([profile]), selected = [];
  for (const entry of entries) {
    requireValue(entry && safePath(entry.path) && !seen.has(entry.path) &&
      typeof entry.gitBlob === 'string' && /^[0-9a-f]{40}$/.test(entry.gitBlob) &&
      typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/.test(entry.sha256), 'Invalid or duplicate profile entry');
    seen.add(entry.path);
    const oid = indexed(entry.path);
    requireValue(oid === entry.gitBlob, 'Indexed Git blob mismatch: ' + entry.path);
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
  const result = [];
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
    result.push({ path: entry.path, gitBlob: oid, bytes: bytes.length });
  }
  requireValue(offset === batch.length, 'Unexpected Git batch data');
  return { profile, profileGitBlob: profileOid, files: manifest.files.length, assets: (manifest.assets ?? []).length,
    bytes: total, entries: result, ...(review ? { commit: review.commit, profileSHA256: review.sha256, ...reviewProof } : {}) };
}

/** Check the current index without fetching or executing profile members. */
export function verifyIndexedSourceProfile(repo, profile) {
  return verifySourceProfile(repo, profile);
}

/** Check only an explicitly reviewed immutable snapshot. */
export function verifyReviewedSourceProfile(repo, name) {
  requireValue(Object.hasOwn(reviews, name), 'Unknown reviewed profile');
  const review = reviews[name];
  return verifySourceProfile(repo, review.profile, review);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    requireValue(process.argv.length === 4 && ['--profile','--reviewed'].includes(process.argv[2]),
      'Usage: node scripts/verify-indexed-source-profile.mjs --profile PATH | --reviewed NAME');
    if (process.argv[2] === '--profile') console.log(JSON.stringify(verifyIndexedSourceProfile(process.cwd(), process.argv[3])));
    else {
      const { entries, ...proof } = verifyReviewedSourceProfile(process.cwd(), process.argv[3]);
      console.log(JSON.stringify(proof));
    }
  } catch (error) {
    console.error(error.message); process.exitCode = 1;
  }
}
