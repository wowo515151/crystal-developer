import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const candidate = path.join(root, 'solver-pipeline/lammps-runtime');
const packageRoot = path.join(candidate, 'node_modules/lammps.js');
const required = ['dist/client.js', 'dist/worker-client.js', 'dist/worker.js', 'dist/worker-host.js', 'dist/worker-protocol.js'];
const optional = ['dist/input-script.js', 'dist/worker-input.js'];
const expectedIntegrity = 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==';
const sourceCommit = 'c6e5499716c87ba688d60e9b90edbc49d5fb748c';
const maxFileBytes = 1024 * 1024, maxTotalBytes = 4 * 1024 * 1024, maxReportBytes = 32 * 1024;
const runnerTemp = path.resolve(process.env.RUNNER_TEMP ?? '');
const reportPath = path.join(runnerTemp, `lammps-callback-transport-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}.json`);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
let authorized = false;
const progress = { modules: [], inspectedBytes: 0 };

function hostedGate() {
  assertHostedEnvironment();
  assertNoRootExtensions(root); assertNoRootExtensions(candidate);
  assert.equal(path.resolve(process.cwd()), root);
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/lammps-browser-pilot.yml@refs/heads/main');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.INSPECT_CALLBACK_TRANSPORT, 'true');
  assert.equal(process.env.GITHUB_SHA?.toLowerCase(), process.env.EXPECTED_SOURCE_COMMIT?.toLowerCase());
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/u);
  assert.equal(process.version, 'v24.22.3');
  assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(process.env.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
}

function ordinaryFile(file) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  assert.ok(stat.size > 0 && stat.size <= maxFileBytes);
  return readFileSync(file);
}

function signatureCandidates(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`(?:async\\s+)?(?:function\\s+)?${escaped}\\s*\\(([^)]{0,240})\\)\\s*(?:\\{|=>)`, 'gu');
  const signatures = new Set();
  for (const match of source.matchAll(pattern)) {
    const parts = [];
    let start = 0, depth = 0, quote = '', escapedChar = false;
    for (let i = 0; i < match[1].length; i++) {
      const ch = match[1][i];
      if (quote) {
        if (escapedChar) escapedChar = false;
        else if (ch === '\\') escapedChar = true;
        else if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '{' || ch === '[' || ch === '(') depth++;
      else if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) { parts.push(match[1].slice(start, i)); start = i + 1; }
    }
    parts.push(match[1].slice(start));
    const params = parts.map(part => {
      const trimmed = part.trim();
      const nameMatch = trimmed.match(/^(?:\.\.\.)?([A-Za-z_$][A-Za-z0-9_$]*)/u);
      return nameMatch?.[1] ?? (trimmed.startsWith('{') ? 'destructured' : 'unknown');
    });
    signatures.add(params.join(','));
  }
  return [...signatures].slice(0, 8);
}

function braceBody(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`(?:async\\s+)?(?:function\\s+)?${escaped}\\s*\\([^)]{0,240}\\)\\s*\\{`, 'u');
  const match = pattern.exec(source);
  if (!match) return null;
  let depth = 1, quote = '', escapedChar = false, lineComment = false, blockComment = false;
  for (let i = match.index + match[0].length; i < source.length; i++) {
    const ch = source[i], next = source[i + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; continue; }
    if (blockComment) { if (ch === '*' && next === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (escapedChar) escapedChar = false;
      else if (ch === '\\') escapedChar = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { blockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) return source.slice(match.index + match[0].length, i);
  }
  return null;
}

function sourceMetadata(source) {
  const names = ['runScriptAsync', 'runScript', 'handleMessage', 'handleRequest', 'onMessage', 'createSnapshot'];
  const signatures = Object.fromEntries(names.map(name => [name, signatureCandidates(source, name)]).filter(([, values]) => values.length));
  const optionKeys = [...new Set([...source.matchAll(/\b(every|computeScalars)\b/gu)].map(match => match[1]))];
  const payloadFields = [...new Set([...source.matchAll(/\bpostMessage\s*\(\s*\{([^{}]{0,2048})\}/gs)].flatMap(match => {
    const fields = [...match[1].matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*:/gu)].map(item => item[1]);
    fields.push(...[...match[1].matchAll(/(?:^|,)\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?=,|$)/gmu)].map(item => item[1]));
    return fields;
  }))].slice(0, 24);
  const inboundFields = [...new Set([...source.matchAll(/\b(?:data|message|event\.data)\.([A-Za-z_$][A-Za-z0-9_$]*)/gu)].map(match => match[1]))].slice(0, 24);
  const messageTypes = [...new Set([...source.matchAll(/\btype\s*:\s*['"]([A-Za-z0-9_.:-]{1,64})['"]/gu)].map(match => match[1]))].slice(0, 24);
  const body = braceBody(source, 'runScriptAsync');
  const orderedMarkers = body ? [...new Set([...body.matchAll(/\b(postMessage|runScript|command|script|callback|onStep|every|computeScalars|clear)\b/gu)]
    .sort((a, b) => a.index - b.index).map(match => match[1]))] : [];
  const callSequence = body ? [...body.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)?)\s*\(/gu)]
    .map(match => match[1]).filter(name => /run|script|command|callback|step|fix|postMessage|send|message|dispatch|snapshot|start|stop|compute|clear|unfix/iu.test(name)).slice(0, 48) : [];
  const callbackInstallerNames = [...new Set([...source.matchAll(/(?:async\s+)?(?:function\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]{0,240}\)\s*\{/gu)]
    .map(match => match[1]).filter(name => /callback|step|snapshot|fix|install|register|observe/iu.test(name)))].slice(0, 32);
  const fixedCommandSet = new Set(['clear', 'fix', 'unfix', 'run', 'minimize', 'compute', 'uncompute', 'thermo', 'thermo_style', 'pair_style', 'pair_coeff', 'create_box', 'create_atoms', 'mass', 'region', 'boundary', 'units', 'atom_style', 'velocity', 'timestep']);
  const fixedCommandVerbs = [...new Set([...source.matchAll(/['"`]([A-Za-z_][A-Za-z0-9_./-]{0,40})['"`]/gu)].map(match => match[1]).filter(value => fixedCommandSet.has(value)))].slice(0, 32);
  const clearScriptSignals = [...new Set([...source.matchAll(/['"]clear['"]/gu)].map(match => match[0]))];
  return { signatures, recognizedOptionKeys: optionKeys, postMessageObjectFields: payloadFields,
    inboundMessageFields: inboundFields, literalMessageTypes: messageTypes,
    runScriptAsyncBodyMarkersInFirstOccurrenceOrder: orderedMarkers,
    runScriptAsyncCallNameSequence: callSequence,
    staticallyVisibleCallbackInstallerMethodNames: callbackInstallerNames,
    fixedCommandVerbs,
    heuristic: true,
    truncatedOrUnknown: { signatureListAtLimit: Object.values(signatures).some(values => values.length === 8),
      messageFieldListAtLimit: payloadFields.length === 24 || inboundFields.length === 24,
      noRunScriptAsyncBodyFound: body === null },
    literalClearCommandInModule: clearScriptSignals.length > 0,
    callCounts: { postMessage: (source.match(/\bpostMessage\s*\(/gu) ?? []).length,
      runScriptAsync: (source.match(/\brunScriptAsync\s*\(/gu) ?? []).length,
      clearLiteral: (source.match(/['"]clear['"]/gu) ?? []).length } };
}

function main() {
  hostedGate();
  authorized = true;
  const manifest = JSON.parse(ordinaryFile(path.join(packageRoot, 'package.json')).toString('utf8'));
  const lock = JSON.parse(ordinaryFile(path.join(candidate, 'package-lock.json')).toString('utf8'));
  assert.equal(manifest.name, 'lammps.js'); assert.equal(manifest.version, '1.6.2');
  assert.equal(lock.packages?.['node_modules/lammps.js']?.integrity, expectedIntegrity);
  assert.equal(process.env.EXPECTED_LAMMPS_SOURCE_COMMIT, sourceCommit);
  assert.ok(process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP));
  assert.equal(path.dirname(reportPath), runnerTemp);
  assert.match(process.env.GITHUB_RUN_ID ?? '', /^\d+$/u);
  assert.match(process.env.GITHUB_RUN_ATTEMPT ?? '', /^\d+$/u);
  const modules = [];
  let totalBytes = 0;
  for (const relative of [...required, ...optional]) {
    const absolute = path.join(packageRoot, relative);
    if (!existsSync(absolute)) {
      assert.ok(optional.includes(relative), 'a required pinned module is missing');
      modules.push({ path: relative, present: false });
      continue;
    }
    const bytes = ordinaryFile(absolute); totalBytes += bytes.length;
    assert.ok(totalBytes <= maxTotalBytes);
    const source = bytes.toString('utf8');
    progress.modules.push({ path: relative, present: true, bytes: bytes.length, sha256: sha256(bytes) });
    progress.inspectedBytes = totalBytes;
    modules.push({ path: relative, present: true, bytes: bytes.length, sha256: sha256(bytes),
      analysis: sourceMetadata(source) });
  }
  const pilotSource = ordinaryFile(path.join(root, 'solver-pipeline/lammps-runtime/site/pilot.mjs')).toString('utf8');
  const report = { schema: 1, kind: 'private-lammps-callback-transport-inspection', state: 'inspected-inertly',
    sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    upstream: { package: 'lammps.js@1.6.2', integrity: expectedIntegrity, sourceCommit,
      licenseDisposition: 'GPL-2.0 engine; npm metadata MIT discrepancy remains recorded' },
    method: { executedUpstreamSource: false, evaluatedUpstreamSource: false,
      inspectedFiles: modules.map(({ path, present, bytes, sha256 }) => ({ path, present, ...(present ? { bytes, sha256 } : {}) })),
      totalInspectedBytes: totalBytes, maximums: { fileBytes: maxFileBytes, totalBytes: maxTotalBytes, reportBytes: maxReportBytes } },
    firstPartyBridge: { generatedEngineScriptStartsWithClear: /return\s*\[\s*'clear'/u.test(pilotSource),
      initialScriptPassedAsFirstAsyncArgument: /runScriptAsync\(initialScript\s*,/u.test(pilotSource),
      sourceLinesOrTextIncluded: false },
    modules: modules.map(({ path, present, analysis }) => ({ path, present, ...(present ? { analysis } : {}) })),
    limitations: ['Metadata is static and heuristic; it contains no source text and establishes no numerical solver result.'] };
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= maxReportBytes);
  mkdirSync(runnerTemp, { recursive: true });
  writeFileSync(reportPath, bytes, { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ state: report.state, reportBytes: bytes.length, inspectedFileCount: modules.filter(item => item.present).length,
    totalInspectedBytes: totalBytes, report: path.basename(reportPath) }));
}

export { sourceMetadata };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    const category = error?.code === 'ENOENT' ? 'pinned-file-missing' : error instanceof SyntaxError ? 'metadata-parse-failed' : error?.name === 'AssertionError' ? 'identity-pin-or-bound-check' : 'inspection-failed';
    console.error(JSON.stringify({ state: 'failed', category }));
    if (authorized) {
      const failure = { schema: 1, kind: 'private-lammps-callback-transport-inspection', state: 'failed',
        sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
        runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT,
        upstream: { package: 'lammps.js@1.6.2', sourceCommit, licenseDisposition: 'GPL-2.0 engine; npm metadata MIT discrepancy recorded' },
        method: { executedUpstreamSource: false, evaluatedUpstreamSource: false, inspectedFiles: progress.modules,
          totalInspectedBytes: progress.inspectedBytes, maximums: { fileBytes: maxFileBytes, totalBytes: maxTotalBytes, reportBytes: maxReportBytes } },
        failure: { category, rawErrorIncluded: false, sourceIncluded: false } };
      const bytes = Buffer.from(JSON.stringify(failure, null, 2) + '\n');
      if (bytes.length <= maxReportBytes) {
        try { mkdirSync(runnerTemp, { recursive: true }); writeFileSync(reportPath, bytes, { mode: 0o600 }); } catch {}
      }
    }
    process.exitCode = 1;
  }
}
