// GitHub-only inert inspection. Never import or execute the upstream modules.
import { createHash } from 'node:crypto';
import { readFileSync, appendFileSync } from 'node:fs';

const branch = 'refs/heads/codex/mtgpu-browser-pass-20261221';
const check = (value, code) => { if (!value) throw new Error(code); };
let phase = 'HOST';
function output(name, value) {
  check(/^[a-z][a-z0-9_]*$/.test(name) && !/[\r\n]/.test(value), 'OUTPUT');
  appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + value + '\n');
}
async function blob(row) {
  check(/^[A-Za-z0-9_./-]+$/.test(row.path) && !row.path.includes('..') &&
    /^[0-9a-f]{40}$/.test(row.gitBlob) && Number.isSafeInteger(row.bytes) &&
    row.bytes > 0 && row.bytes <= 4_000_000, 'PIN');
  const response = await fetch('https://api.github.com/repos/FEAScript/FEAScript-core/git/blobs/' + row.gitBlob, {
    headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      'X-GitHub-Api-Version': '2022-11-28' },
    redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  check(response.ok, 'HTTP');
  const reader = response.body.getReader();
  const chunks = []; let length = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      length += part.value.length; check(length <= 6_000_000, 'BODY_LIMIT');
      chunks.push(Buffer.from(part.value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  check(envelope.sha === row.gitBlob && envelope.encoding === 'base64' && envelope.size === row.bytes, 'BLOB');
  const bytes = Buffer.from(envelope.content, 'base64');
  check(bytes.length === row.bytes && createHash('sha1').update(Buffer.from('blob ' + bytes.length + '\0'))
    .update(bytes).digest('hex') === row.gitBlob, 'IDENTITY');
  return { bytes, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    sha256: createHash('sha256').update(bytes).digest('hex') };
}
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    process.env.GITHUB_REF === branch && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.HOSTED_EXECUTION_AUTHORIZED === 'true' &&
    process.env.EXPECTED_SHA === process.env.GITHUB_SHA && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') &&
    /^[0-9a-f-]{36}$/.test(process.env.PROBE_ID ?? '') && process.env.GITHUB_TOKEN && process.env.GITHUB_OUTPUT &&
    process.platform === 'linux' && process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' &&
    !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'HOST');
  const pin = JSON.parse(readFileSync('solver-pipeline/feascript-gpu-reference/upstream.json', 'utf8'));
  check(pin.schema === 1 && pin.commit === '3528f98f749e42a4b30530b208285813da44f9c1' &&
    pin.runtime.length === 3 && pin.notices.length === 2, 'MANIFEST');
  const results = [];
  for (const [index, row] of [...pin.runtime, ...pin.notices].entries()) {
    phase = 'BLOB_' + index;
    const { text, sha256 } = await blob(row);
    const signals = {
      importFrom: (text.match(/\bimport\s[^;\n]{0,180}\bfrom\s*['"]/g) ?? []).length,
      dynamicImportText: (text.match(/\bimport\s*\(/g) ?? []).length,
      fetchText: (text.match(/\bfetch\s*\(/g) ?? []).length,
      evalText: (text.match(/\beval\s*\(/g) ?? []).length,
      functionText: (text.match(/\bnew\s+Function\s*\(/g) ?? []).length,
      typescript: /typescript|TypeScript/.test(text),
      webgpu: /requestAdapter|createComputePipeline|GPUBufferUsage/.test(text),
      mit: /MIT License|MIT license|Permission is hereby granted/.test(text),
      apache: /Apache.{0,30}2\.0|Apache License/.test(text),
    };
    if (index === 0) check(text.includes('export class WebGPUComputeEngine') &&
      text.includes('../vendor/taichi.esm.js') && text.includes('../utilities/logging.js') &&
      text.includes('async webgpuJacobiSolver') && text.includes('async destroy()'), 'ENGINE');
    if (index === 1) check(signals.importFrom === 0 && signals.dynamicImportText === 0, 'LOGGING');
    if (index === 4) check(text.includes('taichi.js') && text.includes('TypeScript compiler') && signals.apache, 'NOTICES');
    output('file' + index, JSON.stringify({ path: row.path, bytes: row.bytes, gitBlob: row.gitBlob, sha256, signals }));
    results.push({ path: row.path, sha256 });
  }
  output('closure', createHash('sha256').update(JSON.stringify(results)).digest('hex'));
  output('passed', 'true'); output('phase', 'COMPLETE');
} catch (error) {
  if (process.env.GITHUB_OUTPUT) {
    output('phase', phase); output('passed', 'false');
    output('code', /^[A-Z0-9_]{1,32}$/.test(error?.message ?? '') ? error.message : 'INSPECTION_FAILED');
  }
  process.exitCode = 1;
}
