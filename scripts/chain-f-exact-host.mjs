// Native-only exact replay host. Install the observer before loading the fixed
// scientific graph. Portable capsules are integrity evidence, never code authority.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, relative, resolve, sep } from 'node:path';

const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const sha = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const check = (ok, code) => { if (!ok) throw Object.assign(Error(code), { code }); };
const edges = new Map(), loaded = new Map();
const hostAtLoad = sha(readFileSync(fileURLToPath(import.meta.url)));
const executableAtLoad = sha(readFileSync(process.execPath));
let observer, host;
function install() {
  if (observer) return;
  observer = registerHooks({
    resolve(specifier, context, next) {
      const result = next(specifier, context);
      if (context.parentURL) {
        const children = edges.get(context.parentURL) ?? new Set();
        children.add(result.url); edges.set(context.parentURL, children);
      }
      return result;
    },
    load(url, context, next) {
      const result = next(url, context);
      loaded.set(url, url.startsWith('file:') ? sha(readFileSync(fileURLToPath(url))) : null);
      return result;
    }
  });
}
function fileIdentity(url) {
  check(url.startsWith('file:'), 'RUNTIME_GRAPH_UNSUPPORTED');
  const path = realpathSync(fileURLToPath(url)), rel = relative(root, path);
  check(rel && rel !== '..' && !rel.startsWith('..' + sep) && !rel.includes(':') && statSync(path).isFile(), 'RUNTIME_GRAPH_OUTSIDE_ROOT');
  return { path: rel.split(sep).join('/'), sha256: sha(readFileSync(path)) };
}
function observeRuntime(includeChainA = false) {
  const roots = ['scripts/serve-chain-f.mjs','packages/chains/src/chain-f-service.ts','apps/web/chain-f/replay.mjs',
    'scripts/chain-d-exact-adapter.mjs'];
  if (includeChainA) roots.push('scripts/chain-a-exact-adapter.mjs');
  const visited = new Set(), files = [], builtins = new Set();
  function visit(url) {
    if (visited.has(url)) return;
    visited.add(url);
    if (url.startsWith('node:')) { builtins.add(url); return; }
    check(loaded.has(url), 'RUNTIME_GRAPH_NOT_OBSERVED');
    const file = fileIdentity(url);
    check(file.sha256 === loaded.get(url), 'RUNTIME_SOURCE_CHANGED');
    files.push(file);
    for (const child of edges.get(url) ?? []) visit(child);
  }
  for (const path of roots) visit(pathToFileURL(resolve(root, path)).href);
  // The host is loaded before the observer; bind its actual bytes explicitly.
  const hostFile = fileIdentity(import.meta.url);
  check(hostFile.sha256 === hostAtLoad, 'RUNTIME_SOURCE_CHANGED');
  files.push(hostFile);
  files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  check(new Set(files.map(file => file.path)).size === files.length, 'RUNTIME_GRAPH_DUPLICATE');
  const identity = { protocol: 'chain-f-native-runtime@1', node: process.version, platform: process.platform,
    arch: process.arch, executableSHA256: executableAtLoad,
    execArgv: [...process.execArgv], builtins: [...builtins].sort(), files };
  return { ...identity, sha256: sha(canonical(identity)) };
}
function parseCapsule(text) {
  check(typeof text === 'string' && Buffer.byteLength(text, 'utf8') <= 2097152, 'CAPSULE_LIMIT');
  let value; try { value = JSON.parse(text); } catch { check(false, 'CAPSULE_INVALID'); }
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === 'binding,kind,project,sha256' &&
    value.kind === 'chain-f-exact-capsule@1' && typeof value.project === 'string' &&
    value.binding && typeof value.binding === 'object' && /^[a-f0-9]{64}$/.test(value.sha256), 'CAPSULE_INVALID');
  const { sha256, ...body } = value;
  check(sha(canonical(body)) === sha256, 'CAPSULE_DIGEST');
  return value;
}
/** The same fixed host is used by the loopback view, command console and CLI.
 * Missing observations or changed identities fail closed. No imported code runs. */
export async function createExactChainFHost() {
  if (host) return host;
  install();
  host = (async () => {
    const { localCatalogue } = await import('./serve-chain-f.mjs');
    const { ChainFService } = await import('../packages/chains/src/chain-f.ts');
    const { createBoundChainFReplayClient } = await import('../packages/chains/src/chain-f-service.ts');
    const { NativeScheduler } = await import('../packages/runner/src/scheduler.ts');
    const replay = await import('../apps/web/chain-f/replay.mjs');
    const { createChainDExactAdapter } = await import('./chain-d-exact-adapter.mjs');
    const { createChainAExactAdapter } = await import('./chain-a-exact-adapter.mjs');
    const acquired = createChainAExactAdapter(observeRuntime);
    const model = createChainDExactAdapter(observeRuntime);
    const client = createBoundChainFReplayClient(new ChainFService(await localCatalogue()));
    const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 4 });
    const binding = async (project, signal) => {
      const declared = await client.prepareReplay(project, signal);
      check(['synthetic:reference:pellet-a','synthetic:reference:pellet-b'].includes(declared.source.studyId), 'STUDY_UNAVAILABLE');
      const runtime = observeRuntime();
      return { protocol: 'chain-f-exact-binding@1', declared, runtime,
        comparisonPolicy: { kind: 'canonical-declared-values@1', numericAbsoluteTolerance: 0, numericRelativeTolerance: 0 },
        model: 'none-declared', importedAuthority: false, scientificQualification: false };
    };
    const seal = async (project, signal) => {
      const body = { kind: 'chain-f-exact-capsule@1', project, binding: await binding(project, signal) };
      return JSON.stringify({ ...body, sha256: sha(canonical(body)) });
    };
    const prepare = async (capsule, signal) => {
      const saved = parseCapsule(capsule);
      const current = await binding(saved.project, signal);
      check(canonical(current) === canonical(saved.binding), 'VERSION_UNAVAILABLE');
      const preview = await replay.prepareChainFReplay(client, saved.project, signal);
      return { protocol: 'chain-f-exact-preview@1', capsuleSHA256: sha(capsule), projectSHA256: preview.projectSHA256,
        bindingSHA256: sha(canonical(current)), declared: preview, importedAuthority: false };
    };
    const recalculate = async (capsule, preview, signal) => {
      const current = await prepare(capsule, signal);
      check(canonical(current) === canonical(preview) && !signal?.aborted, 'PREVIEW_CHANGED');
      const saved = parseCapsule(capsule);
      const result = await replay.runChainFReplay(client, saved.project, current.declared, signal);
      const next = await seal(result.project, signal);
      check(canonical(parseCapsule(next).binding) === canonical(saved.binding) && !signal?.aborted, 'VERSION_CHANGED_DURING_RUN');
      return { ...result, capsule: next, comparison: { ...result.comparison,
        kind: 'chain-f-exact-recalculation@1', runtimeIdentity: 'observed-native-graph-and-executable',
        parentCapsuleSHA256: current.capsuleSHA256, bindingSHA256: current.bindingSHA256 } };
    };
    const create = async (studyId, unknowns, signal) => {
      check(['synthetic:reference:pellet-a','synthetic:reference:pellet-b'].includes(studyId) && Array.isArray(unknowns), 'STUDY_UNAVAILABLE');
      const before = observeRuntime();
      const result = await client.run(studyId, unknowns, signal);
      const capsule = await seal(result.project, signal);
      check(canonical(before) === canonical(parseCapsule(capsule).binding.runtime) && !signal?.aborted, 'VERSION_CHANGED_DURING_RUN');
      return { ...result, capsule };
    };
    // Closed console operations share exactly the same preparation/dispatch path.
    const execute = async (command, signal) => {
      check(command && typeof command === 'object' && !Array.isArray(command), 'COMMAND_INVALID');
      const keys = Object.keys(command).sort().join(',');
      if (command.method === 'create' && keys === 'method,studyId,unknowns') return create(command.studyId, command.unknowns, signal);
      if (command.method === 'prepare' && keys === 'capsule,method') return prepare(command.capsule, signal);
      if (command.method === 'recalculate' && keys === 'capsule,method,preview') return recalculate(command.capsule, command.preview, signal);
      if (command.method === 'create-model' && keys === 'method,request') return model.create(command.request, signal);
      if (command.method === 'prepare-model' && keys === 'capsule,method') return model.prepare(command.capsule, signal);
      if (command.method === 'recalculate-model' && keys === 'capsule,method,preview') return model.recalculate(command.capsule, command.preview, signal);
      if (command.method === 'create-a' && keys === 'method,project') return acquired.create(command.project, signal);
      if (command.method === 'prepare-a' && keys === 'capsule,method') return acquired.prepare(command.capsule, signal);
      if (command.method === 'recalculate-a' && keys === 'capsule,method,preview') return acquired.recalculate(command.capsule, command.preview, signal);
      check(false, 'COMMAND_INVALID');
    };
    const dispatch = (command, signal) => scheduler.schedule(active => execute(command, active),
      { runId: 'chain-f-exact-command', signal, timeoutMs: 30000 });
    return Object.freeze({ dispatch, close: () => scheduler.close() });
  })();
  return host;
}
