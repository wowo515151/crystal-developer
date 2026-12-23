import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const repo = 'wowo515151/crystal-developer';
const target = Object.freeze({ run: '51440325522', commit: 'e30a1204735b954ab3e319a6eb49501094c76a78',
  artifact: '17708556861', archiveSHA256: 'a3484de07a1bb306b8a53092e8c7827c9a526a21e4ab428634af7abe2ef1f6dd',
  releaseSHA256: '2521393fa3d2db11b7e9379aec5571200719fa8932da7791d5670ee785bcc53e',
  inventorySHA256: '0523240f8dad9027fbf5903f41ce779c9fdce8c844c2844b92f44a0a23a9f976',
  origin: 'https://wowo515151.github.io/crystal-developer/', rightsProfile: 'al-only-v1' });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 1, state: 'running', target, verifierCommit: process.env.GITHUB_SHA,
  verifierRun: process.env.GITHUB_RUN_ID, verifierAttempt: process.env.GITHUB_RUN_ATTEMPT };
const save = () => { mkdirSync('dataviewer-readiness-evidence', { recursive: true });
  writeFileSync('dataviewer-readiness-evidence/binding.json', JSON.stringify(report, null, 2) + '\n'); };
try {
  assert.equal(process.env.GITHUB_REPOSITORY, repo); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  const gh = (endpoint, limit = 8 * 1024 * 1024) => execFileSync('gh', ['api', endpoint],
    { maxBuffer: limit, timeout: 120000, env: { ...process.env, GH_TOKEN: process.env.GITHUB_TOKEN } });
  const api = endpoint => JSON.parse(gh('repos/' + repo + endpoint));
  const run = api('/actions/runs/' + target.run);
  assert.equal(run.repository.full_name, repo); assert.equal(run.path, '.github/workflows/dataviewer-pages.yml');
  assert.equal(run.event, 'workflow_dispatch'); assert.equal(run.head_branch, 'main'); assert.equal(run.head_sha, target.commit);
  assert.equal(run.status, 'completed'); assert.equal(run.conclusion, 'success');
  const jobs = api('/actions/runs/' + target.run + '/attempts/' + run.run_attempt + '/jobs?per_page=100').jobs;
  for (const name of ['build-and-test', 'deploy', 'verify-deployed']) {
    const matching = jobs.filter(job => job.name === name); assert.equal(matching.length, 1);
    assert.equal(matching[0].status, 'completed'); assert.equal(matching[0].conclusion, 'success');
  }
  const artifacts = api('/actions/runs/' + target.run + '/artifacts?per_page=100').artifacts;
  const pages = artifacts.filter(item => item.name === 'github-pages'); assert.equal(pages.length, 1);
  const artifact = pages[0]; assert.equal(String(artifact.id), target.artifact); assert.equal(artifact.expired, false);
  assert.equal(artifact.workflow_run.id, Number(target.run)); assert.equal(artifact.workflow_run.head_sha, target.commit);
  assert.equal(artifact.digest, 'sha256:' + target.archiveSHA256);
  assert.ok(artifact.size_in_bytes > 0 && artifact.size_in_bytes <= 160 * 1024 * 1024);
  const archive = gh('repos/' + repo + '/actions/artifacts/' + target.artifact + '/zip', 160 * 1024 * 1024);
  assert.equal(sha(archive), target.archiveSHA256);
  // Read the two metadata members in memory. No archive files are extracted.
  const inspect = `import sys,io,zipfile,tarfile,hashlib,json
b=sys.stdin.buffer.read(); z=zipfile.ZipFile(io.BytesIO(b)); a=[x for x in z.infolist() if x.filename in ('artifact.tar','./artifact.tar')]; assert len(a)==1 and a[0].file_size<=160*1024*1024
t=tarfile.open(fileobj=io.BytesIO(z.read(a[0])),mode='r:'); out={}
for name in ('site-release.json','site-inventory.json'):
 m=[x for x in t.getmembers() if x.name in (name,'./'+name)]; assert len(m)==1 and m[0].isfile() and m[0].size<=8*1024*1024
 data=t.extractfile(m[0]).read(); out[name]={'sha256':hashlib.sha256(data).hexdigest(),'data':json.loads(data)}
print(json.dumps(out))`;
  const metadata = JSON.parse(execFileSync('python3', ['-c', inspect], { input: archive, maxBuffer: 16 * 1024 * 1024, timeout: 60000 }));
  const release = metadata['site-release.json'], inventory = metadata['site-inventory.json'];
  assert.equal(release.sha256, target.releaseSHA256); assert.equal(inventory.sha256, target.inventorySHA256);
  for (const item of [release.data, inventory.data]) {
    assert.equal(item.schema, 1); assert.equal(item.source.repository, repo); assert.equal(item.source.ref, 'refs/heads/main');
    assert.equal(item.source.commit, target.commit); assert.equal(item.source.workflowRunId, target.run);
    assert.equal(item.source.workflowRunAttempt, String(run.run_attempt));
  }
  assert.equal(release.data.routes.basePath, '/crystal-developer/'); assert.equal(release.data.routes.workbench, 'workbench.html');
  assert.equal(release.data.nativeBuild.profile, 'r1');
  assert.ok(release.data.publicInventoryCheck?.classifiedPaths > 0);
  assert.equal(inventory.data.release, 'site-release.json'); assert.deepEqual(inventory.data.excluded, ['site-inventory.json']);
  const file = inventory.data.files.find(item => item.path === 'site-release.json'); assert.equal(file?.sha256, target.releaseSHA256);
  assert.equal(inventory.data.files.length + 1, 965);
  Object.assign(report, { state: 'succeeded', runAttempt: String(run.run_attempt), artifactBytes: artifact.size_in_bytes,
    inventoryFiles: inventory.data.files.length, releaseId: release.data.nativeBuild.releaseId }); save();
  assert.ok(process.env.GITHUB_ENV);
  appendFileSync(process.env.GITHUB_ENV, 'DATAVIEWER_READINESS_BOUND=true\n');
} catch { report.state = 'failed'; save(); process.exitCode = 1; }
