// Public metadata only. The optional Si directory check never extracts file contents.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const partitions = new Map([
  [12473168, [5, 28500]],
  [12478619, [28502, 40530]],
  [12478634, [40531, 85013]]
]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function retainedRecords() {
  const shard = new URL('../apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json', import.meta.url);
  const bytes = readFileSync(shard);
  if (digest(bytes) !== 'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1')
    throw Error('Retained structure shard identity changed');
  return JSON.parse(bytes).map(row => ({
    structureId: row.id, record: row.provenance.sources[0].originalRecord, sites: row.sites.length
  }));
}

async function readMetadata(url, limit) {
  const signal = AbortSignal.timeout(15000);
  const response = await fetch(url, {
    headers: { Accept: 'application/json' }, redirect: 'error', credentials: 'omit', signal
  });
  if (response.status !== 200) throw Error('HTTP_' + response.status);
  if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw Error('MEDIA');
  const chunks = [];
  let length = 0;
  for await (const bytes of response.body) {
    length += bytes.length;
    if (length > limit) throw Error('LIMIT');
    chunks.push(bytes);
  }
  const raw = Buffer.concat(chunks);
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { throw Error('PARSE'); }
  return { data, raw };
}

// A registry declaration is evidence for review, never an automatic grant.
async function registeredRights(doi) {
  try {
    const { data, raw } = await readMetadata('https://api.datacite.org/dois/' + doi, 262144);
    const attributes = data.data?.attributes;
    if (data.data?.id !== doi || attributes?.doi !== doi ||
        !Array.isArray(attributes.rightsList) || attributes.rightsList.length > 16)
      return { status: 'unverified' };
    const declarations = attributes.rightsList.map(item => ({
      identifier: typeof item?.rightsIdentifier === 'string' && /^CC(?:0|-BY(?:-NC)?(?:-SA|-ND)?)-[1-4]\.0$/i.test(item.rightsIdentifier)
        ? item.rightsIdentifier : null,
      uri: creativeCommonsURL(item?.rightsUri)
    }));
    return { status: 'matched-doi', metadataSHA256: digest(raw), declarations };
  } catch (error) {
    return { status: /^HTTP_[1-5][0-9]{2}$/.test(error?.message) ? error.message : 'unavailable' };
  }
}

function creativeCommonsURL(value) {
  return typeof value === 'string' &&
    /^https?:\/\/creativecommons\.org\/(?:licenses\/(?:by|by-sa|by-nc|by-nd|by-nc-sa|by-nc-nd)\/[1-4]\.0|publicdomain\/zero\/1\.0)\/?$/i.test(value)
    ? value : null;
}

async function articleIndex(id) {
  const { data, raw } = await readMetadata('https://api.figshare.com/v2/articles/' + id + '/versions/1', 4194304);
  const doi = '10.6084/m9.figshare.' + id + '.v1';
  if (data.id !== id || data.version !== 1 || data.doi !== doi || !Array.isArray(data.files) ||
      !data.files.length || data.files.length > 3000) throw Error('ARTICLE');
  const ids = new Set(), files = [];
  const [low, high] = partitions.get(id);
  for (const file of data.files) {
    const match = typeof file?.name === 'string' && /^JVASP-([1-9][0-9]{0,5})\.zip$/.exec(file.name);
    if (!match) throw Error('NAME');
    if (+match[1] < low || +match[1] > high) throw Error('RANGE');
    if (!Number.isSafeInteger(file.id) || file.id <= 0 || ids.has(file.id) ||
        !Number.isSafeInteger(file.size) || file.size <= 0 ||
        typeof file.computed_md5 !== 'string' || !/^[a-f0-9]{32}$/i.test(file.computed_md5)) throw Error('FILE');
    ids.add(file.id);
    files.push({ record: 'JVASP-' + match[1], fileId: file.id, bytes: file.size, md5: file.computed_md5 });
  }
  // Preserve the article's declaration separately from redistribution review.
  // Never print arbitrary provider strings, links or embedded markup.
  const licenseURL = creativeCommonsURL(data.license?.url);
  const licenseName = typeof data.license?.name === 'string' && /^[A-Za-z0-9 .()-]{1,80}$/.test(data.license.name)
    ? data.license.name : null;
  const licenseId = Number.isSafeInteger(data.license?.value) ? data.license.value : null;
  return { doi, metadataSHA256: digest(raw), fileCount: files.length,
    license: { licenseId, licenseName, licenseURL, review: 'required' }, files };
}

// Read only the ZIP footer and central directory. Reject full downloads, ZIP64,
// multi-volume records, unexpected redirects and inconsistent byte ranges.
async function directoryRange(start, end, signal) {
  let url = new URL('https://api.figshare.com/v2/file/download/23102750');
  const length = end - start + 1;
  if (length <= 0 || length > 32768 || start < 0 || end >= 1670211) throw Error('BOUND');
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(url, { signal, credentials: 'omit', redirect: 'manual',
      headers: { Range: 'bytes=' + start + '-' + end, 'Accept-Encoding': 'identity' } });
    if ([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) throw Error('LOCATION');
      url = new URL(location, url);
      if (url.protocol !== 'https:' || url.port || url.username || url.password ||
          !['figshare.com','ndownloader.figshare.com','figshare-files.s3.amazonaws.com',
            'figshare-files.s3.eu-west-1.amazonaws.com'].includes(url.hostname)) {
        // Record only the public hostname for review. Keep signed paths and parameters private.
        const host = /^[a-z0-9.-]{1,100}$/.test(url.hostname) ? url.hostname : 'redacted';
        throw Error('HOST_' + host);
      }
      continue;
    }
    if (response.status !== 206 || response.headers.get('content-range') !== 'bytes ' + start + '-' + end + '/1670211' ||
        Number(response.headers.get('content-length')) !== length || response.headers.has('content-encoding')) {
      await response.body?.cancel();
      throw Error('RANGE_' + response.status);
    }
    const out = Buffer.alloc(length);
    let offset = 0;
    for await (const part of response.body) {
      if (offset + part.length > length) throw Error('BOUND');
      out.set(part, offset);
      offset += part.length;
    }
    if (offset !== length) throw Error('TRUNCATED');
    return out;
  }
  throw Error('REDIRECTS');
}

async function siliconDirectory(rows, coverage) {
  const candidate = rows.find(row => row.record === 'JVASP-1002');
  const file = candidate?.files[0];
  const source = coverage.find(item => item.id === 12473168);
  if (candidate?.status !== 'candidate' || file.article !== 12473168 || file.fileId !== 23102750 ||
      file.bytes !== 1670211 || file.md5 !== '654b4324d65abeb58c013c1ef19db582' ||
      source?.registry?.declarations?.length !== 1 || source.registry.declarations[0].identifier !== 'cc-by-4.0')
    return { status: 'ineligible' };
  try {
    const signal = AbortSignal.timeout(20000);
    const footer = await directoryRange(file.bytes - 22, file.bytes - 1, signal);
    const count = footer.readUInt16LE(10), length = footer.readUInt32LE(12), start = footer.readUInt32LE(16);
    if (footer.readUInt32LE(0) !== 0x06054b50 || footer.readUInt32LE(4) || footer.readUInt16LE(20) ||
        count !== footer.readUInt16LE(8) || !count || count > 64 || start + length !== file.bytes - 22)
      throw Error('FOOTER');
    const directory = await directoryRange(start, start + length - 1, signal);
    let position = 0;
    const members = [];
    for (let i = 0; i < count; i++) {
      if (position + 46 > length || directory.readUInt32LE(position) !== 0x02014b50) throw Error('ENTRY');
      const nameSize = directory.readUInt16LE(position + 28);
      const next = position + 46 + nameSize + directory.readUInt16LE(position + 30) + directory.readUInt16LE(position + 32);
      if (next > length || !nameSize || nameSize > 256) throw Error('ENTRY');
      const name = directory.subarray(position + 46, position + 46 + nameSize).toString('utf8').split('/').at(-1);
      const type = /^(?:wannier90_hr\.dat|wannier90\.wout|wannier90\.win|POSCAR|CONTCAR|vasprun\.xml|LICENSE|README(?:\.txt)?)$/i.test(name)
        ? name.toLowerCase() : 'other';
      members.push({ type, method: directory.readUInt16LE(position + 10), bytes: directory.readUInt32LE(position + 24),
        compressedBytes: directory.readUInt32LE(position + 20), encrypted: Boolean(directory.readUInt16LE(position + 8) & 1) });
      position = next;
    }
    if (position !== length) throw Error('TRAILING');
    return { status: 'directory-only', fileId: file.fileId, directorySHA256: digest(directory),
      metadataBytes: 22 + length, members, extracted: false, archiveDigestVerified: false };
  } catch (error) {
    return { status: /^(BOUND|LOCATION|HOST_[a-z0-9.-]{1,100}|RANGE_[1-5][0-9]{2}|TRUNCATED|REDIRECTS|FOOTER|ENTRY|TRAILING)$/.test(error?.message)
      ? error.message : 'network-unavailable' };
  }
}

async function main() {
  const records = retainedRecords();
  if (records.length !== 28 || new Set(records.map(r => r.record)).size !== 28 ||
      records.some(r => !/^JVASP-[1-9][0-9]{0,5}$/.test(r.record) || !r.structureId.endsWith(':' + r.record + ':structure')))
    throw Error('RETAINED_IDENTITY');
  const coverage = [], byRecord = new Map(), fileIds = new Set();
  for (const id of partitions.keys()) {
    try {
      const { files, ...source } = await articleIndex(id);
      if (files.some(file => fileIds.has(file.fileId))) throw Error('DUPLICATE_FILE');
      for (const file of files) {
        fileIds.add(file.fileId);
        if (!byRecord.has(file.record)) byRecord.set(file.record, []);
        byRecord.get(file.record).push({ article: id, fileId: file.fileId, bytes: file.bytes, md5: file.md5 });
      }
      const registry = files.some(file => records.some(row => row.record === file.record))
        ? await registeredRights(source.doi) : null;
      coverage.push({ id, ...source, registry });
    } catch (error) {
      const code = /^(HTTP_[1-5][0-9]{2}|MEDIA|LIMIT|PARSE|ARTICLE|NAME|RANGE|FILE|DUPLICATE_FILE)$/.test(error?.message)
        ? error.message : error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK';
      coverage.push({ id, code });
      if (code === 'HTTP_429' || code === 'HTTP_403') break;
    }
  }
  const complete = coverage.length === partitions.size && coverage.every(source => source.metadataSHA256);
  const rows = records.map(({ record, sites }) => {
    const files = (byRecord.get(record) ?? []).sort((a,b) => a.fileId - b.fileId);
    const status = files.length > 1 ? 'ambiguous' : files.length ? 'candidate'
      : complete ? 'absent-from-3d-v1-lists' : 'unavailable';
    return { record, sites, status, files };
  });
  const silicon = complete ? await siliconDirectory(rows, coverage) : null;
  console.log('JARVIS_WTB_SCREEN=' + JSON.stringify({ commit: process.env.GITHUB_SHA, silicon,
    runId: process.env.GITHUB_RUN_ID, complete, coverage, rows, geometryVerified: false }));
  if (!complete) process.exitCode = 1;
}

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_SHA !== process.env.EXPECTED_SHA ||
    !/^[a-f0-9]{40}$/.test(process.env.EXPECTED_SHA ?? '') || process.env.GITHUB_RUN_ATTEMPT !== '1' ||
    process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_REF !== 'refs/heads/main' ||
    process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer') throw Error('IDENTITY');
await main();

