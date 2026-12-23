import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';
import { createPickerRouteHandler } from './serve-pubchem-picker.mjs';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { validatePubChemIdentityCids } from '../packages/chains/src/pubchem-identity.ts';
import { preparePubChemMMFF94Selection } from '../packages/sdk/src/pubchem-solver-selection.mjs';

const files = ['apps/web/pubchem-mmff94/index.html', 'apps/web/pubchem-mmff94/entry.mjs',
  'apps/web/pubchem-picker/controller.mjs', 'apps/web/chain-a/style.css',
  'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'dataviewer/solvers/adapters/openchemlib-adapter.mjs',
  'dataviewer/solvers/adapters/openchemlib-input.mjs', 'dataviewer/solvers/adapters/openchemlib-single.mjs',
  'dataviewer/solvers/adapters/openchemlib-worker.mjs', 'dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs'];
const staticHandler = createStaticModuleHandler(files, files[0]);
const root = new URL('../', import.meta.url);
const assets = new Map([
  ['/assets/solvers/openchemlib.js', ['assets/solvers/openchemlib.js', 'text/javascript; charset=utf-8']],
  ['/assets/solvers/resources.json', ['assets/solvers/resources.json', 'application/json; charset=utf-8']]
]);
const json = (res, value, status = 200) => sendLocalText(res, JSON.stringify(value), 'application/json; charset=utf-8', status);

/** No solver assets are downloaded or installed by this host. */
export function createPubChemMMFF94Server({ search, acquire = acquirePubChemIdentityCapture } = {}) {
  const picker = createPickerRouteHandler({ search });
  let preparing = false;
  return createServer(async (req, res) => {
    if (req.method === 'GET' && assets.has(req.url)) {
      const [file, type] = assets.get(req.url);
      try { sendLocalText(res, await readFile(new URL(file, root)), type); }
      catch { res.writeHead(404); res.end(); }
      return;
    }
    if (req.method === 'GET' && req.url === '/runtime-status') {
      const present = await Promise.all([...assets.values()].map(([file]) => stat(new URL(file, root)).then(s => s.isFile(), () => false)));
      json(res, { provisioned: present.every(Boolean) }); return;
    }
    if (req.method === 'POST' && req.url === '/prepare') {
      const host = req.headers.host ?? '';
      if (!/^127\.0\.0\.1:\d+$/.test(host) || req.headers.origin !== 'http://' + host ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') {
        json(res, { error: 'Route denied' }, 403); return;
      }
      if (preparing) { json(res, { error: 'Preparation already active' }, 409); return; }
      const abort = new AbortController();
      res.on('close', () => { if (!res.writableEnded) abort.abort(); });
      preparing = true;
      try {
        let body = '';
        for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 256) throw Error('Request too large'); }
        const data = JSON.parse(body);
        if (!data || Object.keys(data).length !== 1) throw Error('Select one CID');
        const [cid] = validatePubChemIdentityCids([data.cid]);
        const capture = await acquire([cid], { signal: abort.signal });
        if (abort.signal.aborted) return;
        const selection = await preparePubChemMMFF94Selection(capture, cid);
        if (!res.destroyed) json(res, selection);
      } catch (error) {
        if (!res.destroyed) json(res, { error: String(error.message).slice(0, 200) }, 400);
      } finally { preparing = false; }
      return;
    }
    if (!await picker(req, res)) await staticHandler(req, res);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createPubChemMMFF94Server();
  server.listen(port, '127.0.0.1', () => console.log('PubChem MMFF94 http://127.0.0.1:' + server.address().port + '/'));
}
