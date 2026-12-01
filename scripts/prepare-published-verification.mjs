import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const repo = 'wowo515151/crystal-developer', pagesURL = 'https://wowo515151.github.io/crystal-developer/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 1, state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT };
const save = () => { mkdirSync('published-target-evidence', { recursive: true }); writeFileSync('published-target-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); };
try {
  assert.equal(process.env.GITHUB_REPOSITORY, repo); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  const id = process.env.TARGET_WORKFLOW_RUN_ID; assert.match(id ?? '', /^[1-9][0-9]{0,19}$/);
  const gh = endpoint => execFileSync('gh', ['api', endpoint], { maxBuffer: 8 * 1024 * 1024, timeout: 60000, env: { ...process.env, GH_TOKEN: process.env.GITHUB_TOKEN } });
  const api = endpoint => JSON.parse(gh('repos/' + repo + endpoint));
  const run = api('/actions/runs/' + id);
  assert.equal(run.repository.full_name, repo); assert.equal(run.path, '.github/workflows/r0-release.yml');
  assert.equal(run.event, 'workflow_dispatch'); assert.equal(run.head_branch, 'main'); assert.equal(run.status, 'completed'); assert.match(run.head_sha, /^[a-f0-9]{40}$/);
  const jobs = api('/actions/runs/' + id + '/attempts/' + run.run_attempt + '/jobs?per_page=100').jobs;
  for (const name of ['build', 'deploy']) { const job = jobs.filter(item => item.name === name); assert.equal(job.length, 1); assert.equal(job[0].conclusion, 'success'); }
  const artifacts = api('/actions/runs/' + id + '/artifacts?per_page=100').artifacts;
  const exact = name => { const found = artifacts.filter(item => item.name === name); assert.equal(found.length, 1); const item = found[0]; assert.equal(item.expired, false); assert.equal(item.workflow_run.id, Number(id)); assert.equal(item.workflow_run.head_sha, run.head_sha); return item; };
  const evidence = exact('r0-release-evidence'), pages = exact('github-pages'); assert.ok(evidence.size_in_bytes <= 8 * 1024 * 1024);
  assert.match(pages.digest, /^sha256:[a-f0-9]{64}$/);
  const archive = gh('repos/' + repo + '/actions/artifacts/' + evidence.id + '/zip');
  assert.equal(evidence.digest, 'sha256:' + sha(archive));
  const metadata = JSON.parse(execFileSync('python3', ['scripts/extract-publication-metadata.py'], { input: archive, maxBuffer: 1024 * 1024, timeout: 30000 }));
  assert.equal(metadata.source.repository, repo); assert.equal(metadata.source.commit, run.head_sha); assert.equal(metadata.source.ref, 'refs/heads/main');
  assert.equal(metadata.source.workflowRunId, id); assert.equal(metadata.source.workflowRunAttempt, String(run.run_attempt));
  assert.match(metadata.releaseId, /^[A-Za-z0-9_.-]{1,160}$/);
  for (const key of ['releaseSHA256', 'inventorySHA256', 'lockSHA256']) assert.match(metadata[key], /^[a-f0-9]{64}$/);
  report.target = { runId: id, attempt: String(run.run_attempt), sourceCommit: run.head_sha, pagesArtifactId: String(pages.id),
    evidenceArtifactId: evidence.id, evidenceArchiveSHA256: sha(archive), pagesArtifactDigest: pages.digest, ...metadata };
  report.state = 'succeeded'; save();
  const env = { PAGES_URL: pagesURL, EXPECTED_SOURCE_COMMIT: run.head_sha, EXPECTED_WORKFLOW_RUN_ID: id,
    EXPECTED_WORKFLOW_RUN_ATTEMPT: String(run.run_attempt), EXPECTED_PAGES_ARTIFACT_ID: String(pages.id), EXPECTED_RELEASE_ID: metadata.releaseId,
    EXPECTED_RELEASE_SHA256: metadata.releaseSHA256, EXPECTED_INVENTORY_SHA256: metadata.inventorySHA256, EXPECTED_LOCK_SHA256: metadata.lockSHA256,
    VERIFIED_PUBLICATION_TARGET: 'true', VERIFIED_PUBLICATION_R1: metadata.r1Enabled === true ? 'true' : 'false',
    VERIFIED_PUBLICATION_RECEIPT_SHA256: sha(Buffer.from(JSON.stringify(report, null, 2) + '\n')) };
  assert.ok(process.env.GITHUB_ENV); appendFileSync(process.env.GITHUB_ENV, Object.entries(env).map(([key, value]) => { assert.ok(!/[\r\n]/.test(value)); return key + '=' + value; }).join('\n') + '\n');
} catch (error) { report.state = 'failed'; report.error = browserErrorMetadata(error); save(); process.exitCode = 1; }
