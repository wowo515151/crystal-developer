import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyIndexedSourceProfile } from './verify-indexed-source-profile.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const safeRepoPath = value => typeof value === 'string' && /^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/.test(value) &&
  value.split('/').every(part => part && !part.startsWith('.') && !part.startsWith('-'));
const demand = (value, message) => { if (!value) throw new Error(message); };

function gitAt(repo, args, input, maxBuffer = 64 * 1024 * 1024) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  Object.assign(env, { GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '' });
  return execFileSync('git', ['-C', repo, '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { env, input, maxBuffer, stdio: ['pipe', 'pipe', 'pipe'] });
}

function treeFiles(repo, commit, prefix) {
  return gitAt(repo, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', prefix]).toString('utf8').split('\0')
    .filter(Boolean).map(row => {
      const match = /^(\d{6}) blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(row);
      demand(match, 'Malformed committed tree row');
      return { mode: match[1], oid: match[2], path: match[3] };
    });
}

function readBlobs(repo, rows) {
  if (!rows.length) return [];
  const sizeRows = gitAt(repo, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'],
    rows.map(row => row.oid + '\n').join('')).toString('utf8').trim().split('\n');
  demand(sizeRows.length === rows.length, 'Committed blob size inventory mismatch');
  let total = 0;
  const sizes = sizeRows.map((line, i) => {
    const match = /^([0-9a-f]{40}) blob (\d+)$/.exec(line);
    demand(match && match[1] === rows[i].oid, 'Missing committed blob or non-blob object: ' + rows[i].path);
    const size = Number(match[2]); demand(Number.isSafeInteger(size) && size <= 32 * 1024 * 1024, 'Blob limit exceeded');
    total += size; demand(total <= 256 * 1024 * 1024, 'Inventory byte limit exceeded'); return size;
  });
  const batch = gitAt(repo, ['cat-file', '--batch'], rows.map(row => row.oid + '\n').join(''), total + rows.length * 100 + 1024);
  let offset = 0;
  return rows.map((row, i) => {
    const end = batch.indexOf(10, offset), size = sizes[i];
    demand(end >= offset && batch.subarray(offset, end).toString('utf8') === `${row.oid} blob ${size}`, 'Malformed blob batch');
    const bytes = batch.subarray(end + 1, end + 1 + size);
    demand(bytes.length === size && batch[end + size + 1] === 10, 'Truncated committed blob');
    offset = end + size + 2; return { ...row, bytes };
  });
}

export function classifyDirectConsumers({ targetPath, targetSHA256, profiles, workflows, profileCatalog = [] }) {
  demand(safeRepoPath(targetPath) && /^[a-f0-9]{64}$/.test(targetSHA256), 'Invalid target binding');
  const byPath = new Map(profiles.map(profile => [profile.path, profile]));
  demand(byPath.size === profiles.length, 'Duplicate profile path');
  const catalog = new Map(profileCatalog.map(profile => [profile.path, profile]));
  const workflowRows = workflows.map(workflow => {
    const profile = catalog.get(workflow.profilePath), consumer = byPath.get(workflow.profilePath);
    const state = !workflow.profilePath ? 'unreachable' : !profile ? 'missing' : !consumer ? 'not-consumer' :
      workflow.profileSHA256 === profile.sha256 ? 'exact' : workflow.profileSHA256 ? 'stale' : 'unpinned';
    return { ...workflow, profileState: state };
  });
  const references = new Map();
  for (const workflow of workflowRows) if (workflow.profilePath) {
    const paths = references.get(workflow.profilePath) ?? []; paths.push(workflow.path); references.set(workflow.profilePath, paths);
  }
  const consumers = profiles.map(profile => {
    const rows = [...(profile.files ?? []), ...(profile.assets ?? [])].filter(entry => entry.path === targetPath);
    const reachableBy = references.get(profile.path) ?? [];
    let state = rows.length === 0 ? 'missing' : rows.length !== 1 ? 'ambiguous' : !reachableBy.length ? 'unreachable' :
      rows[0].sha256 === targetSHA256 ? 'exact' : 'stale';
    return { path: profile.path, profileSHA256: profile.sha256, state,
      ...(rows.length === 1 ? { declaredSHA256: rows[0].sha256, declaredGitBlob: rows[0].gitBlob ?? null } : {}),
      ...(profile.verification ? { verification: profile.verification } : {}),
      ...(profile.verifierError ? { verifierError: profile.verifierError } : {}),
      reachableBy: [...reachableBy].sort() };
  });
  const consumerPaths = new Set(consumers.filter(item => ['exact', 'stale', 'ambiguous'].includes(item.state)).map(item => item.path));
  const directWorkflows = workflowRows.filter(item => consumerPaths.has(item.profilePath)).sort((a, b) => a.path.localeCompare(b.path));
  const counts = values => Object.fromEntries([...new Set(values)].sort().map(value => [value, values.filter(item => item === value).length]));
  return { targetPath, targetSHA256, summary: { profiles: consumers.length, profileStates: counts(consumers.map(item => item.state)),
    directWorkflows: directWorkflows.length, workflowPinStates: counts(directWorkflows.map(item => item.profileState)) },
    profiles: consumers, workflows: directWorkflows };
}

export function inventoryCommittedConsumers(repo, commit, targetPath) {
  demand(/^[a-f0-9]{40}$/.test(commit) && safeRepoPath(targetPath), 'Invalid commit or target path');
  demand(gitAt(repo, ['cat-file', '-t', commit]).toString('utf8').trim() === 'commit', 'Exact commit is unavailable locally');
  const tree = treeFiles(repo, commit, 'solver-pipeline');
  const profileRows = tree.filter(row => /\/profile\.json$/.test(row.path));
  const profileBlobs = readBlobs(repo, profileRows);
  const profiles = [], profileCatalog = [];
  for (const blob of profileBlobs) {
    let parsed;
    try { parsed = JSON.parse(blob.bytes.toString('utf8')); } catch { continue; }
    if (!Array.isArray(parsed.files) && !Array.isArray(parsed.assets)) continue;
    const entries = [...(parsed.files ?? []), ...(parsed.assets ?? [])];
    const isConsumer = entries.some(entry => entry?.path === targetPath);
    const record = { path: blob.path, sha256: sha256(blob.bytes), files: parsed.files ?? [], assets: parsed.assets ?? [] };
    profileCatalog.push({ path: record.path, sha256: record.sha256 });
    if (isConsumer) {
      // The maintained verifier checks every indexed member against this exact commit,
      // and reads objects with GIT_NO_LAZY_FETCH=1.
      let verification = 'passed', verifierError;
      try { verifyIndexedSourceProfile(repo, blob.path, { commit, shaPinned: true, paths: [targetPath] }); }
      catch (error) { verification = 'failed'; verifierError = error.message; }
      Object.assign(record, { verification, ...(verifierError ? { verifierError } : {}) });
    } else record.verification = 'not-selected';
    profiles.push(record);
  }
  const workflowRows = treeFiles(repo, commit, '.github/workflows').filter(row => /\.ya?ml$/.test(row.path));
  const workflows = readBlobs(repo, workflowRows).map(({ path: file, bytes }) => {
    const text = bytes.toString('utf8');
    const profilePaths = [...text.matchAll(/^\s*profile=['"]?([A-Za-z0-9_./-]+)['"]?\s*$/gm)].map(match => match[1]);
    const profilePins = [...text.matchAll(/^\s*PROFILE_SHA256:\s*['"]?([a-f0-9]{64})['"]?\s*$/gm),
      ...text.matchAll(/sha256sum\s+"\$profile"[^\n]*?==\s*'([a-f0-9]{64})'/g)].map(match => match[1]);
    return { path: file, profilePath: profilePaths.length === 1 ? profilePaths[0] : undefined,
      profileSHA256: profilePins.length === 1 ? profilePins[0] : undefined,
      profileBinding: profilePaths.length === 1 ? 'literal' : 'absent-or-ambiguous' };
  });
  const targetRow = readBlobs(repo, treeFiles(repo, commit, targetPath).filter(row => row.path === targetPath))[0];
  demand(targetRow, 'Target is absent from exact commit');
  const result = classifyDirectConsumers({ targetPath, targetSHA256: sha256(targetRow.bytes), profiles, workflows, profileCatalog });
  return { commit, targetGitBlob: targetRow.oid, ...result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2), options = {};
    while (args.length) {
      const flag = args.shift();
      if (flag === '--summary' && !options.summary) options.summary = true;
      else if (['--repo', '--commit', '--target'].includes(flag) && args[0] && !args[0].startsWith('--')) options[flag] = args.shift();
      else throw new Error('Usage: node scripts/inventory-direct-profile-consumers.mjs --repo PATH --commit SHA --target REPOSITORY/PATH');
    }
    demand(options['--repo'] && options['--commit'] && options['--target'], 'Missing inventory binding');
    const result = inventoryCommittedConsumers(path.resolve(options['--repo']), options['--commit'], options['--target']);
    const groupedWorkflows = Object.fromEntries(['exact', 'stale', 'missing', 'unpinned', 'not-consumer', 'unreachable']
      .map(state => [state, result.workflows.filter(row => row.profileState === state).map(row => row.path)]).filter(([, rows]) => rows.length));
    console.log(JSON.stringify(options.summary ? { commit: result.commit, targetGitBlob: result.targetGitBlob,
      targetPath: result.targetPath, targetSHA256: result.targetSHA256, summary: result.summary,
      declarations: [...new Set(result.profiles.filter(row => row.state === 'exact' || row.state === 'stale' || row.state === 'unreachable')
        .map(row => row.declaredSHA256))].map(hash => ({ sha256: hash, profiles: result.profiles.filter(row => row.declaredSHA256 === hash).map(row => row.path) })),
      groupedWorkflows } : result, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
