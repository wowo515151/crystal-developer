// Inert, hosted-only inspection. Never writes, imports, or executes archive members.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const profilePath = 'solver-pipeline/hosted-lammps-kokkos-inspection/profile.json';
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
function imports(bytes) {
  const source = bytes.toString('utf8'), edges = [], unique = new Set();
  let unknownDynamic = 0;
  const staticPattern = /(?:^|\n)\s*(?:import|export)\s+(?:(?:[^;'"]*?)\s+from\s*)?(['"])([^'"]+)\1/gmu;
  const dynamicPattern = /\bimport\s*\(\s*(?:(['"])([^'"]+)\1|([^)]{0,256}))\s*\)/gu;
  const add = (kind, spec) => {
    if (!/^(?:\.{1,2}\/|node:)[A-Za-z0-9_./-]{1,120}$/.test(spec)) { unknownDynamic++; return; }
    const key = kind + ':' + spec;
    if (!unique.has(key)) { unique.add(key); edges.push({ kind, specifier:spec }); }
  };
  for (const m of source.matchAll(staticPattern)) add('static', m[2]);
  for (const m of source.matchAll(dynamicPattern)) { if (m[2]) add('dynamic', m[2]); else unknownDynamic++; }
  check(edges.length <= 64, 'IMPORT_EDGE_LIMIT');
  return { edges, unclassified:unknownDynamic, embeddedWasmMarker:source.includes('AGFzbQ') ||
    source.includes('data:application/wasm;base64,') };
}
try {
  const expected = process.env.EXPECTED_SHA, probe = process.env.PROBE_ID;
  const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
    process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/lammps-kokkos-archive-inspection.yml@refs/heads/main' &&
    /^[a-f0-9]{40}$/.test(expected ?? '') && process.env.GITHUB_SHA === expected &&
    /^[a-f0-9-]{36}$/.test(probe ?? '') && process.version === 'v24.22.3' &&
    process.env.ImageVersion === '20261129.29.1' && hash(profileBytes) === process.env.PROFILE_SHA256 &&
    profile.version === 1 && profile.url === url && profile.integrity === integrity, 'IDENTITY');
  check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() === expected, 'HEAD');
  const archive = await acquire();
  const { members, expandedBytes, memberCount } = inventory(archive);
  const packageBytes = members.get('package/package.json');
  check(packageBytes && packageBytes.length <= 65536, 'PACKAGE_METADATA');
  let metadata;
  try { metadata = JSON.parse(packageBytes); } catch { fail('PACKAGE_METADATA'); }
  check(metadata.name === 'lammps.js' && metadata.version === '1.6.2', 'PACKAGE_IDENTITY');
  const selected = [];
  for (const [name, bytes] of members) {
    if (name !== 'package/package.json' && !/^package\/(?:LICENSE(?:\.[A-Za-z0-9]+)?|dist\/(?:cpp\/[^/]+\.(?:js|wasm)|(?:client|worker)\.js))$/.test(name)) continue;
    const entry = { name, bytes:bytes.length, sha256:hash(bytes) };
    if (name.endsWith('.js')) entry.imports = imports(bytes);
    if (/\/LICENSE(?:\.[A-Za-z0-9]+)?$/.test(name)) {
      const text = bytes.toString('utf8');
      entry.licenseIndicators = { gpl2:/GNU GENERAL PUBLIC LICENSE[\s\S]{0,100}Version 2/i.test(text),
        copyright:/copyright/i.test(text) };
    }
    selected.push(entry);
  }
  selected.sort((a,b) => a.name.localeCompare(b.name, 'en'));
  const names = new Set(selected.map(item => item.name));
  console.log('LAMMPS_KOKKOS_INVENTORY=' + JSON.stringify({
    sourceCommit:expected, probeId:probe, runId:process.env.GITHUB_RUN_ID, profileSHA256:hash(profileBytes),
    url, integrity, archiveSHA256:hash(archive), compressedBytes:archive.length, expandedBytes, memberCount,
    package:{ name:'lammps.js', version:'1.6.2', metadataLicense:metadata.license === 'MIT' || metadata.license === 'GPL-2.0-only' ? metadata.license : 'unclassified' },
    kokkosJS:names.has('package/dist/cpp/lammps-kokkos.js'), kokkosWasm:names.has('package/dist/cpp/lammps-kokkos.wasm'),
    worker:names.has('package/dist/worker.js'), selected,
    scope:'Inert archive inventory only. No module execution, build correspondence, browser qualification, or publication.'
  }));
} catch (error) {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : 'INSPECTION_FAILED';
  console.log('LAMMPS_KOKKOS_FAILURE=' + JSON.stringify({ code }));
  process.exitCode = 1;
}
