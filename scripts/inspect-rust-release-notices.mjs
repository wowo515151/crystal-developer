// Hosted-only release-notice metadata review. No toolchain, compiler, or source execution.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const env = process.env;
const require = x => { if (!x) throw Error('RUST_NOTICE_SCREEN_FAILED'); };
require(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
  && env.RUNNER_OS === 'Linux' && env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
  && env.GITHUB_RUN_ATTEMPT === '1' && env.EXPECTED_SHA === env.GITHUB_SHA
  && /^[0-9a-f]{40}$/.test(env.EXPECTED_SHA ?? '') && env.GITHUB_OUTPUT
  && !env.NODE_OPTIONS && !env.NODE_PATH);
const sha = '01f6ddf7588f42ae2d7eb0a2f21d44e8e96674cf';
const hash = (kind, bytes) => createHash(kind).update(bytes).digest('hex');
async function get(url, limit) {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(30000), headers: url.startsWith('https://api.github.com/') && env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' } : {} });
  require(response.status === 200 && response.body);
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.length; require(size <= limit); chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
const commit = JSON.parse((await get('https://api.github.com/repos/rust-lang/rust/commits/1.93.1', 2 * 1024 * 1024)).toString('utf8'));
require(commit.sha === sha);
const files = [];
for (const path of ['COPYRIGHT', 'LICENSE-MIT', 'LICENSE-APACHE', 'library/Cargo.lock', 'license-metadata.json']) {
  const bytes = await get(`https://raw.githubusercontent.com/rust-lang/rust/${sha}/${path}`, 16 * 1024 * 1024);
  const text = bytes.toString('utf8');
  const row = { path, bytes: bytes.length, sha256: hash('sha256', bytes),
    gitBlob: hash('sha1', Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])) };
  if (path === 'COPYRIGHT') row.markers = {
    libraryNotice: text.includes('COPYRIGHT-library.html'), releaseNotice: text.includes('COPYRIGHT.html'),
    mit: text.includes('MIT'), apache: text.includes('Apache') };
  if (path === 'library/Cargo.lock') row.packageEntries = (text.match(/^\[\[package\]\]$/gm) ?? []).length;
  files.push(row);
}
appendFileSync(env.GITHUB_OUTPUT, `screen=${JSON.stringify({ release: '1.93.1', commit: sha, files,
  scope: 'Official release source notice metadata; no generated distribution notice or proof of exact linked components.' })}\n`);
