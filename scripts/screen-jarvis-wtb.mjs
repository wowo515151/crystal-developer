// Screen public electronic model filenames. Only JSON metadata is requested.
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
  console.log('JARVIS_WTB_SCREEN=' + JSON.stringify({ commit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID, complete, coverage, rows, geometryVerified: false }));
  if (!complete) process.exitCode = 1;
}

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_SHA !== process.env.EXPECTED_SHA ||
    !/^[a-f0-9]{40}$/.test(process.env.EXPECTED_SHA ?? '') || process.env.GITHUB_RUN_ATTEMPT !== '1' ||
    process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_REF !== 'refs/heads/main' ||
    process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer') throw Error('IDENTITY');
await main();

