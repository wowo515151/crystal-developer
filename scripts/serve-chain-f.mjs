import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { CatalogueRegistry } from '../packages/data/src/catalogue.ts';
import { ownedCatalogueContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { inspectJson } from '../packages/contracts/src/json.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { ChainFService, chainFDefinition, chainFUnknowns, reopenChainFProject, reopenChainFComparison } from '../packages/chains/src/chain-f.ts';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => readFile(new URL('../' + file, import.meta.url));
const indexHtml = 'apps/web/chain-f/index.html';
export const chainFStaticFiles = Object.freeze([indexHtml, 'apps/web/chain-f/entry.mjs', 'apps/web/chain-f/view.mjs', 'apps/web/chain-e/style.css',
  'apps/web/chain-f/replay.mjs', 'apps/web/project-feedback.mjs', 'packages/chains/src/chain-f-controller.ts']);
const studyIds = ['synthetic:reference:pellet-a', 'synthetic:reference:pellet-b'];
const syntheticPin = Object.freeze({
  version: 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b',
  manifestSHA256: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec'
});
const limit = 2 * 1024 * 1024;
function check(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' });
}
function fields(value, names) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)), 'Unexpected request fields.');
}
export async function localCatalogue() {
  const index = JSON.parse(await read('packages/data/published-packs.json'));
  const published = index.packs.find(pack => pack.id === 'crystal:synthetic:curated-v1');
  check(published?.content === 'synthetic' && published.version === syntheticPin.version &&
    published.manifestSHA256 === syntheticPin.manifestSHA256 && /^packs\/synthetic_v1-[a-f0-9]{64}\/$/.test(published.basePath) &&
    published.manifestPath === 'manifest.json', 'Synthetic publication unavailable.');
  const prefix = 'apps/web/public/data-packs/' + published.basePath;
  const manifestBytes = await read(prefix + published.manifestPath);
  check(sha(manifestBytes) === published.manifestSHA256, 'Synthetic manifest mismatch.');
  const manifest = JSON.parse(manifestBytes);
  const allowed = new Set([published.manifestPath, ...manifest.shards.map(shard => shard.path)]);
  const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/' + published.basePath;
  const registry = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': {
    id: published.id, version: published.version, manifestSHA256: published.manifestSHA256,
    manifestPath: published.manifestPath, baseURL
  } }, {
    async fetch(url, maxBytes, signal) {
      check(!signal?.aborted && url.startsWith(baseURL), 'Local pack request rejected.');
      const relative = url.slice(baseURL.length);
      check(allowed.has(relative) && /^[A-Za-z0-9_./-]+$/.test(relative) &&
        relative.split('/').every(part => part && part !== '.' && part !== '..'), 'Local pack route rejected.');
      const bytes = await read(prefix + relative);
      check(bytes.length <= maxBytes, 'Local pack size exceeded.');
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    },
    sha256: async bytes => sha(bytes), hashText: async text => sha(text), now: () => performance.now(),
    yieldControl: async () => {}, createArithmetic: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic()
  }, ownedCatalogueContracts);
  return registry.open('tutorial-solid-state@1');
}
async function body(request) {
  check(request.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json', 'JSON required.');
  const declared = request.headers['content-length'];
  check(declared === undefined || (/^\d+$/.test(declared) && Number(declared) <= limit), 'Request too large.');
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length; check(size <= limit, 'Request too large.'); chunks.push(chunk);
  }
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const value = JSON.parse(raw);
  inspectJson(value, { maxBytes: limit, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
  return value;
}
export async function createChainFRouteHandler(getPort) {
  const service = new ChainFService(await localCatalogue());
  const sources = await Promise.all(studyIds.map(id => service.describe(id)));
  const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 4 });
  const handle = async (request, response) => {
    if (!['/chain-f/cases', '/chain-f/run', '/chain-f/inspect', '/chain-f/prepare-replay', '/chain-f/compare', '/chain-f/inspect-comparison'].includes(request.url)) return false;
    const controller = new AbortController();
    response.on('close', () => { if (!response.writableEnded) controller.abort(); });
    const json = (value, status = 200) => {
      sendLocalText(response, JSON.stringify(value), 'application/json; charset=utf-8', status); return true;
    };
    try {
      const port = getPort();
      const host = '127.0.0.1:' + port;
      check(request.headers.host === host, 'Local host required.');
      if (request.method === 'GET' && request.url === '/chain-f/cases')
        return json(sources.map(source => ({ source, unknowns: chainFUnknowns })));
      if (request.method !== 'POST' || !['/chain-f/run', '/chain-f/inspect', '/chain-f/prepare-replay', '/chain-f/compare', '/chain-f/inspect-comparison'].includes(request.url)) {
        response.writeHead(404); response.end(); return true;
      }
      check(request.headers.origin === 'http://' + host, 'Same-origin request required.');
      const value = await body(request);
      if (request.url === '/chain-f/prepare-replay') {
        fields(value, ['project']);
        const prepared = await scheduler.schedule(signal => service.prepareReplay(value.project, signal),
          { runId: 'chain-f-prepare-replay', signal: controller.signal, timeoutMs: 30000 });
        return json(prepared);
      }
      if (request.url === '/chain-f/compare') {
        const result = await scheduler.schedule(async signal => {
          const comparison = await service.compare(value, signal);
          const project = await service.exportComparison(comparison);
          const reopened = await reopenChainFComparison(project);
          return { trust: 'native-produced', evidence: reopened.evidence, project };
        }, { runId: 'chain-f-compare', signal: controller.signal, timeoutMs: 30000 });
        return json(result);
      }
      if (request.url === '/chain-f/inspect-comparison') {
        fields(value, ['project']);
        const reopened = await scheduler.schedule(() => reopenChainFComparison(value.project),
          { runId: 'chain-f-inspect-comparison', signal: controller.signal, timeoutMs: 30000 });
        return json({ trust: reopened.trust, evidence: reopened.evidence, project: value.project });
      }
      if (request.url === '/chain-f/run') {
        fields(value, ['studyId', 'unknowns']);
        const source = sources.find(item => item.studyId === value.studyId);
        check(source && Array.isArray(value.unknowns) && value.unknowns.every(key => chainFUnknowns.includes(key)), 'Invalid case.');
        const result = await scheduler.schedule(async signal => {
          const ref = await service.bind(source, value.unknowns);
          const run = await service.run(chainFDefinition(), { case: ref }, signal);
          const project = await service.exportProject(run);
          const reopened = await reopenChainFProject(project);
          return { trust: 'native-produced', evidence: reopened.evidence, project };
        }, { runId: 'chain-f-view', signal: controller.signal, timeoutMs: 30000 });
        return json(result);
      }
      fields(value, ['project']); check(typeof value.project === 'string' && value.project.length <= limit, 'Invalid project.');
      const reopened = await scheduler.schedule(() => reopenChainFProject(value.project),
        { runId: 'chain-f-inspect', signal: controller.signal, timeoutMs: 30000 });
      return json({ trust: reopened.trust, evidence: reopened.evidence, project: value.project });
    } catch (error) {
      if (!response.destroyed && !response.headersSent)
        return json({ error: { code: typeof error?.code === 'string' ? error.code : 'VALIDATION_FAILED',
          message: 'Request rejected or unavailable.' } }, error?.code === 'RESOURCE_LIMIT' ? 503 : 400);
      return true;
    }
  };
  return { handle, close: () => scheduler.close() };
}
export async function createChainFServer() {
  let server;
  const routes = await createChainFRouteHandler(() => server?.address()?.port);
  const staticHandler = createStaticModuleHandler(chainFStaticFiles, indexHtml);
  server = createServer(async (request, response) => {
    if (await routes.handle(request, response)) return;
    if (request.headers.host !== '127.0.0.1:' + server.address()?.port) {
      sendLocalText(response, 'Local host required.', 'text/plain; charset=utf-8', 400); return;
    }
    await staticHandler(request, response);
  });
  server.on('close', routes.close);
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = await createChainFServer();
  server.listen(port, '127.0.0.1', () => console.log('Chain F http://127.0.0.1:' + server.address().port + '/'));
}
