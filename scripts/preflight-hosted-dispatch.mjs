import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyHostedConsumerInputs, verifyHostedWorkflowBinding, verifyHostedSparseRetrievalClosure } from './verify-indexed-source-profile.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const safe = s => typeof s === 'string' && s.length <= 240 && /^[A-Za-z0-9_./-]+$/.test(s) &&
  s.split('/').every(p => p && !p.startsWith('.') && !p.startsWith('-'));

/** Read committed objects only. This helper never dispatches or executes a consumer. */
export function preflightHostedDispatch(repo, { profile, workflow, fixture, workbench = false, expectedSHA } = {}) {
  check(safe(profile) && /^solver-pipeline\/hosted-[a-z0-9-]+\/profile\.json$/.test(profile), 'Invalid profile path');
  check(/^\.github\/workflows\/[a-z0-9-]+\.yml$/.test(workflow ?? ''), 'Invalid workflow path');
  const root = realpathSync(repo);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_NO_REPLACE_OBJECTS:'1', GIT_NO_LAZY_FETCH:'1', GIT_ALLOW_PROTOCOL:'', GIT_OPTIONAL_LOCKS:'0', GIT_TERMINAL_PROMPT:'0' });
  const git = (args, input, maxBuffer = 64 * 1024 * 1024) => execFileSync('git',
    ['--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null', ...args],
    { cwd:root, env, input, maxBuffer, stdio:['pipe','pipe','pipe'] });
  const text = args => git(args).toString('utf8').trim();
  check(path.relative(root, realpathSync(text(['rev-parse','--show-toplevel']))) === '', 'Expected repository root');
  check(text(['rev-parse','--show-object-format']) === 'sha1', 'Expected SHA-1 repository');
  const commit = text(['rev-parse','--verify','HEAD^{commit}']);
  check(/^[0-9a-f]{40}$/.test(commit) && (expectedSHA === undefined || expectedSHA === commit), 'Full HEAD SHA mismatch');
  const tree = new Map();
  for (const row of git(['ls-tree','-r','-z','--full-tree',commit]).toString('utf8').split('\0')) {
    if (!row) continue;
    const m = /^(100644|100755) blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(row);
    if (m) tree.set(m[3], m[2]);
  }
  const read = name => {
    check(tree.has(name), 'Missing committed file: ' + name);
    const oid = tree.get(name), bytes = git(['cat-file','blob',oid]);
    check(createHash('sha1').update(Buffer.from('blob ' + bytes.length + '\0')).update(bytes).digest('hex') === oid,
      'Git blob mismatch: ' + name);
    return bytes;
  };
  const profileBytes = read(profile), inventory = JSON.parse(profileBytes.toString('utf8'));
  check(inventory.version === 1 && Array.isArray(inventory.files) && Array.isArray(inventory.assets), 'Invalid inventory');
  const entries = [...inventory.files, ...inventory.assets];
  check(entries.length > 0 && entries.length <= 5000 && new Set(entries.map(e => e.path)).size === entries.length, 'Inventory limits or duplicates');
  // Batch reads avoid spawning one Git process per profile member.
  let total = 0;
  const oids = entries.map(e => {
    check(safe(e.path) && /^[0-9a-f]{64}$/.test(e.sha256) && tree.has(e.path) &&
      (e.gitBlob === undefined || e.gitBlob === tree.get(e.path)), 'Invalid committed member: ' + e.path);
    return tree.get(e.path);
  });
  const input = oids.join('\n') + '\n';
  const sizes = git(['cat-file','--batch-check=%(objectname) %(objecttype) %(objectsize)'], input).toString('utf8').trim().split('\n');
  check(sizes.length === entries.length, 'Invalid batch sizes');
  const lengths = sizes.map((line, i) => {
    const m = /^([0-9a-f]{40}) blob (\d+)$/.exec(line), n = Number(m?.[2]);
    check(m && m[1] === oids[i] && n <= 32 * 1024 * 1024 && (total += n) <= 256 * 1024 * 1024, 'Invalid batch size');
    return n;
  });
  const batch = git(['cat-file','--batch'], input, total + entries.length * 100 + 1024), members = new Map();
  let offset = 0;
  entries.forEach((e, i) => {
    const end = batch.indexOf(10, offset), size = lengths[i];
    check(end >= offset && batch.subarray(offset, end).toString('utf8') === oids[i] + ' blob ' + size, 'Invalid batch header');
    const bytes = batch.subarray(end + 1, end + 1 + size);
    check(bytes.length === size && batch[end + 1 + size] === 10 && sha(bytes) === e.sha256 &&
      createHash('sha1').update(Buffer.from('blob ' + size + '\0')).update(bytes).digest('hex') === oids[i] &&
      (e.bytes === undefined || e.bytes === size) && (e.size === undefined || e.size === size), 'Member mismatch: ' + e.path);
    members.set(e.path, bytes); offset = end + 2 + size;
  });
  check(offset === batch.length, 'Unexpected batch suffix');
  const workflowBytes = read(workflow), workflowText = workflowBytes.toString('utf8');
  const sparseRetrieval = verifyHostedSparseRetrievalClosure(workflowBytes, entries);
  const binding = verifyHostedWorkflowBinding(workflowBytes, profile, sha(profileBytes),
    { ...(fixture ? { fixture } : {}), workbench }, { files:inventory.files.length, assets:inventory.assets.length });
  check(binding.runner && /sha256sum "\$profile"/.test(workflowText) &&
    /sha256sum "\$runner"/.test(workflowText) && /\$RUNNER_SHA256/.test(workflowText), 'Missing literal workflow guards');
  const consumers = verifyHostedConsumerInputs(entries, name => members.get(name), binding);
  return { expectedSHA:commit, dispatchArgument:'expected_sha=' + commit, profile, profileSHA256:sha(profileBytes), workflow, runner:binding.runner,
    runnerSHA256:binding.runnerSHA256, files:inventory.files.length, assets:inventory.assets.length,
    ...(sparseRetrieval ? { sparseRetrieval } : {}), ...consumers };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = {};
    for (let i = 2; i < process.argv.length; i++) {
      const flag = process.argv[i];
      if (flag === '--workbench' && !options.workbench) options.workbench = true;
      else if (['--profile','--workflow','--fixture','--expected-sha'].includes(flag) && process.argv[i + 1]) {
        const key = { '--profile':'profile', '--workflow':'workflow', '--fixture':'fixture', '--expected-sha':'expectedSHA' }[flag];
        check(options[key] === undefined, 'Duplicate option'); options[key] = process.argv[++i];
      } else throw Error('Invalid preflight option');
    }
    console.log(JSON.stringify(preflightHostedDispatch(process.cwd(), options)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
