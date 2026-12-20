import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { createCapturedOpenChemLibService } from '../packages/chains/src/chain-b-captured-source.ts';
import { canonical } from '../packages/imports/src/json.ts';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const structuredHash = value => hash(canonical(value));
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const profile = json('solver-pipeline/hosted-chain-b-captured/profile.json');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/hosted-chain-b-captured.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/u);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.match(process.env.PROBE_ID || '', /^[a-f0-9-]{36}$/u);
assert.equal(execFileSync('git', ['rev-parse','HEAD'], {encoding:'utf8'}).trim(), process.env.EXPECTED_SHA);
assert.equal(profile.version, 1);
for (const file of profile.files) {
  assert.equal(hash(readFileSync(file.path)), file.sha256, file.path);
  assert.equal(execFileSync('git', ['rev-parse', `HEAD:${file.path}`], {encoding:'utf8'}).trim(), file.gitBlob);
}
const spec = json('solver-pipeline/packages.json').packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0'); assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, {'package/dist/openchemlib.js':'openchemlib.js', 'package/dist/resources.json':'resources.json', 'package/LICENSE':'openchemlib-LICENSE.txt'});
let phase = 'stage', root, cwd = process.cwd(), result;
const observations = [];
try {
  root = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'chain-b-captured-'));
  writeFileSync(path.join(root,'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(root,'manifest.json'), JSON.stringify({schema:1,packages:[spec]}));
  process.chdir(root);
  const staged = await stageSolverPackages(root, 'manifest.json');
  assert.equal(staged.packages.length, 1);
  const asset = staged.packages[0];
  assert.equal(asset.archiveSHA256, 'e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2');
  const expected = {'package/dist/openchemlib.js':'2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
    'package/dist/resources.json':'d2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14',
    'package/LICENSE':'38dc3aed3def8cc4dd15ac879daa4af9b0d71af86fef82611ca1752497c6f464'};
  assert.equal(asset.files.length, 3);
  for (const f of asset.files) {
    const bytes = readFileSync(path.join(root,f.publishedPath));
    assert.equal(bytes.length, f.bytes); assert.equal(hash(bytes), expected[f.member]);
  }
  phase = 'execute';
  const resource = pathToFileURL(path.join(root,'assets/solvers/resources.json')).href;
  globalThis.fetch = async url => {
    assert.equal(String(url),resource);
    return new Response(readFileSync(path.join(root,'assets/solvers/resources.json')));
  };
  const OCL = await import(pathToFileURL(path.join(root,'assets/solvers/openchemlib.js')).href);
  await OCL.Resources.registerFromUrl(resource);
  const fixtures = json(path.join(cwd,'tests/fixtures/rdkit-descriptors-reference.json')).cases.slice(0,2);
  assert.deepEqual(fixtures.map(f => f.id), ['rdkit-water-v2000','rdkit-methane-v2000']);
  const capture = (fixture, cid) => {
    const sdf = fixture.input.molBlock + '> <PUBCHEM_COMPOUND_CID>\n' + cid + '\n\n$$$$\n';
    return {cid, sourceUrl:'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
      retrievalUrl:'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=3d',
      retrievedAt:'2026-12-20T00:00:00Z', rights:'Authored fixture only; not retrieved from PubChem.',
      representation:'PubChem SDF text returned by maintained client', dimension:3,
      identityCheck:'Embedded CID matches the requested CID.', sdf, sha256:hash(sdf)};
  };
  const service = createCapturedOpenChemLibService(OCL);
  const options = {forceFieldTable:'MMFF94', maxIterations:1000, conformerCount:2};
  const evidence = [];
  for (let i=0;i<fixtures.length;i++) {
    const source = capture(fixtures[i], String(i+1));
    const handle = await service.prepare(source);
    await assert.rejects(() => service.prepare({...source, sha256:'0'.repeat(64)}));
    await assert.rejects(() => service.run({receipt:handle.receipt}, options));
    const abort = new AbortController(); abort.abort();
    await assert.rejects(() => service.run(handle, options, abort.signal));
    await assert.rejects(() => service.run(handle, {...options, conformerCount:5}));
    const result = await service.run(handle, options);
    const value = result.outputs[0].artifact?.value;
    assert.ok(value, 'Missing bounded diagnostic artifact');
    assert.equal(result.outputs[0].artifact.sha256, structuredHash(value));
    assert.equal(value.captureSHA256, source.sha256);
    assert.equal(value.attempts.length,2);
    assert.deepEqual(value.attempts.map(a=>a.seed),[1,2]);
    const successful = value.attempts.filter(a=>a.status==='success');
    for (const a of successful) {
      assert.equal(a.sourceToNative.length,fixtures[i].atomCount);
      assert.equal(new Set(a.sourceToNative).size,fixtures[i].atomCount);
      assert.equal(a.coordinatesAngstrom.length,fixtures[i].atomCount);
      assert.ok(a.coordinatesAngstrom.every(p=>p.length===3 && p.every(Number.isFinite)));
      assert.ok(a.generated.initialCoordinates.length===fixtures[i].atomCount);
      assert.ok(a.generated.energyDifference<=1e-8 && Number.isFinite(a.generated.energyRecheck));
      assert.match(a.candidateSHA256,/^[0-9a-f]{64}$/);
      const { candidateSHA256, ...candidate } = a;
      assert.equal(candidateSHA256, structuredHash({captureSHA256:value.captureSHA256,
        molBlockSHA256:value.molBlockSHA256, graphSHA256:value.graphSHA256, method:value.method,
        frame:value.frame, engine:value.engine, parameters:options, attempt:candidate}));
    }
    if (successful.length) {
      assert.equal(value.outcome,'sampled-candidates');
      assert.equal(value.selectedSeed,[...successful].sort((a,b)=>a.minimizedEnergy-b.minimizedEnergy || a.seed-b.seed)[0].seed);
    } else {
      assert.equal(value.outcome,'unavailable-no-admissible-candidate'); assert.equal(value.selectedSeed,null);
    }
    observations.push({fixture:fixtures[i].id, outcome:value.outcome, attempts:value.attempts.map(a=>({
      seed:a.seed,status:a.status, mappingRejection:a.mappingRejection ?? null,
      candidateSHA256:a.candidateSHA256 ?? null, energyDifference:a.generated?.energyDifference ?? null
    }))});
    evidence.push({fixture:fixtures[i].id, capture:source, preparation:handle.receipt, result});
  }
  // Reduced V2000 identity features are rejected, not silently stripped. These
  // authored records do not claim support for charge, isotope, stereo or maps.
  const negative = [];
  const originalLines = fixtures[0].input.molBlock.split('\n');
  for (const [kind, lineIndex, offset, replacement] of [
    ['charge',4,36,'  3'], ['isotope',4,36,'  1'],
    ['atom-stereo',4,42,'  1'], ['atom-map',4,60,'  1'],
    ['bond-stereo',4+fixtures[0].atomCount,9,'  1']
  ]) {
    const lines = [...originalLines];
    lines[lineIndex] = lines[lineIndex].slice(0,offset) + replacement + lines[lineIndex].slice(offset+replacement.length);
    const source = capture({input:{molBlock:lines.join('\n')}}, '1');
    await assert.rejects(() => service.prepare(source), /unsupported|reduced/u);
    negative.push(kind);
  }
  // Test-only fault injection after the real generator: remove one source tag.
  const damagedRuntime = {...OCL, ConformerGenerator:class {
    constructor(seed) { const generator = new OCL.ConformerGenerator(seed);
      this.getOneConformerAsMolecule = m => {
        const generated = generator.getOneConformerAsMolecule(m);
        if (generated) generated.setAtomMapNo(0,0);
        return generated;
      };
    }
  }};
  const damaged = createCapturedOpenChemLibService(damagedRuntime);
  const badHandle = await damaged.prepare(capture(fixtures[0], '1'));
  const bad = (await damaged.run(badHandle, options)).outputs[0].artifact?.value;
  assert.ok(bad);
  assert.equal(bad.outcome,'unavailable-no-admissible-candidate');
  assert.equal(bad.selectedSeed,null);
  assert.ok(bad.attempts.every(a=>a.status!=='success' && !a.coordinatesAngstrom));
  assert.ok(bad.attempts.some(a=>a.mappingRejection), 'Injected tag loss was not exercised');
  const summary = {observations, negative, evidence, faultInjectedResult:bad,
    faultInjectedPreparation:badHandle.receipt, faultInjectedAttempts:bad.attempts.map(a=>({seed:a.seed,status:a.status,
    mappingRejection:a.mappingRejection ?? null})), allFixturesHaveCandidate:observations.every(x=>x.outcome==='sampled-candidates')};
  phase='cleanup'; process.chdir(cwd); rmSync(root,{recursive:true}); root=undefined;
  console.log('HOSTED_CHAIN_B_CAPTURED_RESULT='+JSON.stringify({state:'observed',sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,cleanup:'owned-temp-removed',asset,summary}));
} catch(error) {
  process.chdir(cwd); if(root) { try { rmSync(root,{recursive:true}); } catch {} }
  console.log('HOSTED_CHAIN_B_CAPTURED_RESULT='+JSON.stringify({state:'unavailable',phase,
    sourceCommit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,
    reason:String(error.message).slice(0,300),observations}));
  process.exitCode=1;
}
