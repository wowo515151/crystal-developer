import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';
import { searchChainACandidates, acquireSelectedChainACohort, validateDataCids } from '../packages/chains/src/chain-a-data.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

export const pickerStaticFiles = Object.freeze(['apps/web/pubchem-picker/index.html', 'apps/web/pubchem-picker/entry.mjs',
  'apps/web/pubchem-picker/controller.mjs', 'apps/web/chain-a/style.css']);
const staticHandler = createStaticModuleHandler(pickerStaticFiles, pickerStaticFiles[0]);
const json = (res, value, status = 200) => sendLocalText(res, JSON.stringify(value), 'application/json; charset=utf-8', status);
async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new TypeError('JSON required');
  let text = '';
  for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > 2048) throw new RangeError('Request too large'); }
  return JSON.parse(text);
}
/** Only an explicitly supplied local private receipt is exposed, through a fixed route. */
export async function readRetained(file) {
  if (!path.isAbsolute(file) || !(await stat(file)).isFile() || (await stat(file)).size > 1048576) throw new TypeError('Invalid private receipt');
  const raw = JSON.parse(await readFile(file, 'utf8'));
  if (raw.schema !== 'private-pubchem-data-cohort.v1' || !Array.isArray(raw.rows)) throw new TypeError('Unknown receipt');
  const cids = validateDataCids(raw.declaredCids), records = [];
  if (raw.rows.length !== cids.length) throw new TypeError('Incomplete receipt');
  for (const [index, row] of raw.rows.entries()) {
    const record = row.record;
    const embedded = [...(record?.sdf ?? '').matchAll(/^>[^\r\n]*<PUBCHEM_COMPOUND_CID>[^\r\n]*\r?\n([^\r\n]*)/gm)];
    if (row.cid !== cids[index] || !row.record || row.record.cid !== row.cid ||
      !['captured','reused-historical'].includes(row.status) ||
      ![2,3].includes(record.dimension) ||
      record.sourceUrl !== 'https://pubchem.ncbi.nlm.nih.gov/compound/' + row.cid ||
      record.retrievalUrl !== 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + row.cid + '/SDF?record_type=' + record.dimension + 'd' ||
      !Number.isFinite(Date.parse(record.retrievedAt)) ||
      embedded.length !== 1 || embedded[0][1].trim() !== row.cid ||
      await sha256Text(record.sdf) !== record.sha256) throw new TypeError('Retained record mismatch');
    records.push(row.record);
  }
  return { schemaVersion: 2, cids, records };
}
export function createPickerRouteHandler({ retained, search = searchChainACandidates, acquire = acquireSelectedChainACohort } = {}) {
  let active = false;
  return async (req, res) => {
    if (req.method === 'GET' && req.url === '/picker-capabilities') {
      json(res, { stageChainA: false }); return true;
    }
    if (req.method !== 'POST' || !['/search','/capture','/retained'].includes(req.url)) return false;
    const finish = (value, status = 200) => { json(res, value, status); return true; };
    const origin = 'http://' + req.headers.host;
    if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? '') || req.headers.origin !== origin ||
      !['/search','/capture','/retained'].includes(req.url)) return finish({ error: 'Route denied' }, 403);
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    try {
      const data = await body(req);
      if (active) return finish({ error: 'A request is already active' }, 409);
      if (req.url === '/retained') {
        if (!retained) return finish({ error: 'No private receipt configured' }, 404);
        return finish(retained);
      }
      active = true;
      try {
        if (req.url === '/search') {
          if (typeof data.query !== 'string' || data.query.length > 120) throw new TypeError('Invalid query');
          return finish(await search(data.query, abort.signal));
        }
        return finish(await acquire(validateDataCids(data.cids), abort.signal));
      } finally { active = false; }
    } catch (error) { if (!res.destroyed) json(res, { error: String(error.message).slice(0, 200) }, 400); return true; }
  };
}
export function createPickerServer(options = {}) {
  const route = createPickerRouteHandler(options);
  return createServer(async (req, res) => {
    if (!await route(req, res)) await staticHandler(req, res);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const retained = process.argv[3] ? await readRetained(process.argv[3]) : undefined;
  const server = createPickerServer({ retained });
  server.listen(port, '127.0.0.1', () => console.log('PubChem picker http://127.0.0.1:' + server.address().port + '/'));
}
