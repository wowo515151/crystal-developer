import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { generateNativeContracts } from './generate-contracts-native.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const profile = JSON.parse(readFileSync(path.join(root, 'solver-pipeline/hosted-chain-a-acquisition-command/profile.json')));
const expected = process.env.EXPECTED_SHA ?? '';
let phase = 'IDENTITY';
const check = value => { if (!value) throw Error(phase); };
let hook, temporary, validator;
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
    process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1');
  const pins = new Map();
  for (const file of [...profile.files, ...profile.assets]) {
    check(/^[A-Za-z0-9_./-]+$/.test(file.path) && !file.path.split('/').includes('..') &&
      !pins.has(file.path) && !file.path.startsWith('apps/web/sdk-r1-browser/') &&
      file.path !== 'scripts/check-sdk-r1-browser.mjs' && sha(readFileSync(path.join(root, file.path))) === file.sha256);
    pins.set(file.path, file.sha256);
  }
  check(pins.has('apps/headless/commands/chain-a-acquire.mjs') && pins.has('scripts/verify-chain-a-acquisition-command.mjs'));
  phase = 'GENERATED_CONTRACTS';
  const files = generateNativeContracts();
  temporary = mkdtempSync(path.join(tmpdir(), 'chain-a-command-'));
  validator = path.join(temporary, 'validators.mjs');
  writeFileSync(validator, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
  const loaded = new Set();
  hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith('node:')) return next(specifier, context);
      check(specifier.startsWith('.') || specifier.startsWith('file:'));
      const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
      if (target === path.join(root, 'packages/contracts/generated/validators.mjs'))
        return { url: pathToFileURL(validator).href, shortCircuit: true };
      check(target.startsWith(root + path.sep));
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url === pathToFileURL(validator).href) check(sha(readFileSync(validator)) === sha(files['packages/contracts/generated/validators.mjs']));
      else if (url.startsWith('file:')) {
        const target = fileURLToPath(url), relative = path.relative(root, target).replaceAll('\\', '/');
        check(pins.get(relative) === sha(readFileSync(target))); loaded.add(relative);
      }
      return next(url, context);
    }
  });
  phase = 'INPUT_GUARD';
  const command = 'apps/headless/commands/chain-a-acquire.mjs';
  const run = input => spawnSync(process.execPath, ['--experimental-strip-types', '--import',
    './scripts/chain-a-acquire-network-guard.mjs', command], { cwd: root, input: JSON.stringify(input),
    encoding: 'utf8', timeout: 70000, maxBuffer: 2500000, env: { PATH: process.env.PATH ?? '' } });
  const invalid = run({ cids: ['180'], selectedCID: '887' });
  check(invalid.status === 1 && invalid.stdout === '' && invalid.stderr.trim() === 'CHAIN_A_ACQUIRE_REJECTED VALIDATION_FAILED');
  phase = 'ACQUISITION';
  const acquired = run({ cids: ['180','887','2519'], selectedCID: '180' });
  check(acquired.status === 0 && !acquired.error && acquired.stderr === '');
  const result = JSON.parse(acquired.stdout), capture = result.study.capture;
  phase = 'COHORT';
  assert.deepEqual(capture.cids, ['180','887','2519']);
  assert.deepEqual(result.study.rows.map(row => row.cid), capture.cids);
  check(result.study.counts.requested === 3 && result.study.counts.scientificallyQualified === 0 &&
    result.study.selection.cid === '180' && result.study.rows[0].status === 'succeeded');
  phase = 'CONSUMERS';
  const local = p => import(pathToFileURL(path.join(root, p)).href);
  const [{ createR1NativeRun }, { r1Contracts }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { ChainAController }, { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
    { runDeclaredChainA, inspectDeclaredChainAProject }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'), local('packages/artifacts/src/store.ts'),
    local('packages/runner/src/run-controller.ts'), local('packages/chains/src/chain-a-controller.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
    local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'), local('packages/chains/src/chain-a-service.ts')]);
  const request = { capture, selectedCID: '180' }, hash = async value => sha(value);
  const direct = await runDeclaredChainA(request);
  assert.deepEqual(direct.study, result.study);
  const controller = new ChainAController(); check(await controller.run(capture)); controller.select('180');
  assert.deepEqual(controller.state.study, result.study);
  const reopened = await inspectDeclaredChainAProject({ project: result.project });
  check(reopened.trust === 'integrity-checked-untrusted' && reopened.sourceCaptureTrust === 'caller-supplied-unverified');
  assert.deepEqual(reopened.study, result.study);
  const source = { documentId: 'doc:chain-a-command', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const store = new ArtifactStore({ projectId: 'project:chain-a-command', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:chain-a-command';
  const services = { contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    hashText: hash, now: () => performance.now(), yieldControl: async () => {} };
  const native = createR1NativeRun({ runId, source, input, budget: defaultRunBudget, store, services,
    signal: new AbortController().signal, emitLog: () => { throw Error('Unexpected log'); } });
  const broker = native.createBroker(token);
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(req, complete, signal) { check(!signal.aborted); void broker.dispatch(JSON.parse(JSON.stringify(req)))
      .then(response => complete(JSON.parse(JSON.stringify(response)))); } });
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid ? bridge.rejectAttempt(name, new BridgeFault(JSON.parse(payload).code, 'Invalid guest data.'))
      : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:chain-a-command',
    sourceCommit: expected, sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run', bindings: [], registry: r1Contracts.registry },
    hash, runChainA: runDeclaredChainA, inspectChainAProject: inspectDeclaredChainAProject,
    compile: () => { throw Error('Unexpected compile'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, args) => automation.dispatch(method, args) });
  const guest = async (method, args) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(args)))));
  for (const value of [await guest('runChainA', request), await agent.runChainA(request)]) {
    check(value.sourceCaptureTrust === 'caller-supplied-unverified' && value.scientificallyQualified === 0);
    assert.deepEqual(value.study, result.study);
    const inspection = await guest('inspectChainAProject', { project: value.project });
    check(inspection.trust === 'integrity-checked-untrusted');
    assert.deepEqual(inspection.study, result.study);
  }
  assert.deepEqual((await agent.inspectChainAProject({ project: result.project })).study, result.study);
  await native.finish('succeeded'); bridge.close(); broker.close();
  phase = 'PASS';
  console.log(JSON.stringify({ phase, requested: 3, counts: result.study.counts, selectedCID: '180',
    captureSHA256: result.study.captureSHA256, projectSHA256: sha(result.project),
    generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']), loadedFirstPartyModules: loaded.size,
    scope: 'finite supplied point distances; unverified capture; no scientific qualification' }));
} catch {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + phase + '\n');
  console.error('CHAIN_A_COMMAND_PHASE ' + phase); process.exitCode = 1;
} finally {
  hook?.deregister();
  if (validator) unlinkSync(validator);
  if (temporary) rmdirSync(temporary);
}
