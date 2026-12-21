// Inert, hosted-only inspection. Never writes, imports, or executes archive members.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { posix } from 'node:path';

const profilePath = 'solver-pipeline/hosted-lammps-kokkos-bootstrap/profile.json';
const fail = code => { throw Object.assign(Error(code), { code }); };
const check = (ok, code) => { if (!ok) fail(code); };
const hash = (bytes, algorithm = 'sha256', encoding = 'hex') => createHash(algorithm).update(bytes).digest(encoding);
const url = 'https://registry.npmjs.org/lammps.js/-/lammps.js-1.6.2.tgz';
const integrity = 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==';
const maxCompressed = 32 * 1024 * 1024, maxExpanded = 128 * 1024 * 1024, maxMembers = 512;
const safeName = name => /^package\/[A-Za-z0-9._@/+ -]{1,240}$/.test(name) &&
  !name.includes('\\') && name.split('/').every(part => part && part !== '.' && part !== '..');
const field = bytes => bytes.toString('utf8').split('\0', 1)[0];
const octal = bytes => {
  const value = field(bytes).trim();
  check(/^[0-7]+$/.test(value), 'TAR_NUMBER');
  const n = Number.parseInt(value, 8);
  check(Number.isSafeInteger(n) && n >= 0, 'TAR_NUMBER');
  return n;
};
async function acquire() {
  let response;
  try { response = await fetch(url, { redirect:'error', credentials:'omit', signal:AbortSignal.timeout(45000) }); }
  catch { fail('FETCH_FAILED'); }
  check(response.ok && response.body, 'HTTP_' + response.status);
  const length = response.headers.get('content-length');
  if (length !== null) check(/^\d+$/.test(length) && Number(length) <= maxCompressed, 'COMPRESSED_LIMIT');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxCompressed) { await reader.cancel(); fail('COMPRESSED_LIMIT'); }
      chunks.push(Buffer.from(value));
    }
  } catch (e) { if (e?.code === 'COMPRESSED_LIMIT') throw e; fail('FETCH_BODY'); }
  finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks);
  check(bytes.length > 0 && 'sha512-' + hash(bytes, 'sha512', 'base64') === integrity, 'SRI_MISMATCH');
  return bytes;
}
function inventory(compressed) {
  let tar;
  try { tar = gunzipSync(compressed, { maxOutputLength:maxExpanded }); } catch { fail('GZIP_OR_EXPANDED_LIMIT'); }
  const members = new Map(), names = new Set();
  let offset = 0, finished = false;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(b => b === 0)) {
      check(tar.subarray(offset).every(b => b === 0), 'TAR_TRAILING_DATA');
      finished = true; break;
    }
    check(names.size < maxMembers, 'MEMBER_LIMIT');
    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += i >= 148 && i < 156 ? 32 : header[i];
    check(checksum === octal(header.subarray(148,156)), 'TAR_CHECKSUM');
    const prefix = field(header.subarray(345,500));
    const kind = String.fromCharCode(header[156]);
    let name = (prefix ? prefix + '/' : '') + field(header.subarray(0,100));
    if (kind === '5' && name.endsWith('/')) name = name.slice(0,-1);
    check(safeName(name) && !names.has(name), 'TAR_PATH');
    check(['0','\0','5'].includes(kind) && field(header.subarray(157,257)) === '', 'TAR_MEMBER_KIND');
    const size = octal(header.subarray(124,136));
    check(size <= maxExpanded && offset + 512 + size <= tar.length && (kind !== '5' || size === 0), 'TAR_SIZE');
    names.add(name);
    if (kind !== '5') members.set(name, tar.subarray(offset+512, offset+512+size));
    offset += 512 + Math.ceil(size/512)*512;
  }
  check(finished, 'TAR_END');
  return { members, expandedBytes:tar.length, memberCount:names.size };
}

// Conservative lexical evidence only. No archive member is imported or executed.
const nodeBuiltins = new Set(builtinModules.map(name => name.replace(/^node:/, '')));
function inspectMember(name, bytes, members) {
  const text = bytes.toString('utf8');
  const marker = token => text.includes(token);
  const edges = new Map();
  let examined = 0, clipped = false, dynamicStarts = 0, literalDynamics = 0;
  function edge(kind, specifier) {
    if (!/^[A-Za-z0-9@._:/-]{1,140}$/.test(specifier)) return;
    const node = nodeBuiltins.has(specifier.replace(/^node:/, ''));
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    const target = relative ? posix.normalize(posix.join(posix.dirname(name), specifier)) : null;
    const classification = node ? 'node-builtin' : relative ? 'relative' : 'other';
    const key = kind + ':' + specifier;
    if (!edges.has(key) && edges.size >= 64) { clipped = true; return; }
    edges.set(key, { kind, specifier, classification, targetPresent:target ? members.has(target) : null });
  }
  const literals = /\b(require|import)\s*\(\s*(['"])([A-Za-z0-9@._:/-]{1,140})\2\s*\)/gu;
  for (const match of text.matchAll(literals)) {
    if (++examined > 2000) { clipped = true; break; }
    if (match[1] === 'import') literalDynamics++;
    edge(match[1], match[3]);
  }
  const staticImports = /(?:^|\n)\s*(?:import|export)\s+(?:[^;'"\n]{0,160}?\s+from\s*)?(['"])([A-Za-z0-9@._:/-]{1,140})\1/gmu;
  for (const match of text.matchAll(staticImports)) {
    if (++examined > 2000) { clipped = true; break; }
    edge('static', match[2]);
  }
  for (const match of text.matchAll(/\bimport\s*\(/gu)) {
    if (++dynamicStarts > 2000) { clipped = true; break; }
  }
  const nonliteralImports = Math.max(0, dynamicStarts - literalDynamics);
  const header = text.slice(0, 65536);
  return {
    name, bytes:bytes.length, sha256:hash(bytes),
    markers:{
      wasmBase64Magic:marker('AGFzbQ'), wasmDataUri:marker('data:application/wasm'),
      octetDataUri:marker('data:application/octet-stream;base64,'),
      wasmFilename:marker('.wasm'), wasmBinary:marker('wasmBinary'), locateFile:marker('locateFile'),
      sharedArrayBuffer:marker('SharedArrayBuffer'), pthread:marker('pthread'),
      pThread:marker('PThread'), workerConstructor:marker('new Worker'),
      workerThreads:marker('worker_threads'), nodeEnvironment:marker('ENVIRONMENT_IS_NODE'),
      webEnvironment:marker('ENVIRONMENT_IS_WEB'), blob:marker('createObjectURL'),
    },
    headerNotice:{
      gpl2:/GNU GENERAL PUBLIC LICENSE[\s\S]{0,100}Version 2/i.test(header),
      spdxGpl:/SPDX-License-Identifier:\s*GPL/i.test(header),
      copyright:/copyright/i.test(header),
    },
    literalEdges:[...edges.values()], nonliteralImports, clipped,
  };
}

try {
  const expected = process.env.EXPECTED_SHA, probe = process.env.PROBE_ID;
  const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
    process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/lammps-kokkos-bootstrap-inspection.yml@refs/heads/main' &&
    /^[a-f0-9]{40}$/.test(expected ?? '') && process.env.GITHUB_SHA === expected &&
    /^[a-f0-9-]{36}$/.test(probe ?? '') && process.version === 'v24.22.3' &&
    process.env.ImageVersion === '20261129.29.1' && hash(profileBytes) === process.env.PROFILE_SHA256 &&
    profile.version === 1 && profile.url === url && profile.integrity === integrity, 'IDENTITY');
  check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() === expected, 'HEAD');
  const archive = await acquire();
  const { members, expandedBytes, memberCount } = inventory(archive);
  check(hash(archive) === 'ca5a568fdb002ec0351e7da428aa7a1c2f10904553a9c4680c7006f02076d8ba', 'ARCHIVE_IDENTITY');
  const packageBytes = members.get('package/package.json');
  check(packageBytes && packageBytes.length <= 65536, 'PACKAGE_METADATA');
  const metadata = JSON.parse(packageBytes);
  check(metadata.name === 'lammps.js' && metadata.version === '1.6.2', 'PACKAGE_IDENTITY');
  const inventoryRows = [...members].map(([name, bytes]) => ({ name, bytes:bytes.length, sha256:hash(bytes) }));
  const chosen = ['package/dist/cpp/lammps-kokkos.js', 'package/dist/client.js',
    'package/dist/worker.js', 'package/dist/worker-host.js', 'package/dist/worker-client.js'];
  const inspected = chosen.filter(name => members.has(name)).map(name => inspectMember(name, members.get(name), members));
  const license = members.get('package/LICENSE');
  check(license && license.length <= 65536, 'LICENSE_METADATA');
  const licenseText = license.toString('utf8');
  const entrypoint = value => typeof value === 'string' && /^[A-Za-z0-9_./-]{1,140}$/.test(value)
    ? value : null;
  console.log('LAMMPS_KOKKOS_BOOTSTRAP=' + JSON.stringify({
    sourceCommit:expected, probeId:probe, runId:process.env.GITHUB_RUN_ID, profileSHA256:hash(profileBytes),
    url, integrity, archiveSHA256:hash(archive), compressedBytes:archive.length, expandedBytes, memberCount,
    package:{ name:metadata.name, version:metadata.version, license:metadata.license === 'MIT' ? 'MIT' : 'unclassified',
      main:entrypoint(metadata.main), module:entrypoint(metadata.module), browser:entrypoint(metadata.browser) },
    license:{ sha256:hash(license), gpl2:/GNU GENERAL PUBLIC LICENSE[\s\S]{0,100}Version 2/i.test(licenseText),
      copyright:/copyright/i.test(licenseText) },
    inventory:inventoryRows, inspected,
    scope:'Inert lexical and notice indicators only. Conditional imports and runtime requirements remain unverified. No code execution or redistribution.',
  }));
} catch (error) {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : 'INSPECTION_FAILED';
  console.log('LAMMPS_KOKKOS_BOOTSTRAP_FAILURE=' + JSON.stringify({ code }));
  process.exitCode = 1;
}
