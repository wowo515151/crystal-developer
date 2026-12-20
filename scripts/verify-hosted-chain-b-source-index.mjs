import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { createFixedCoordinateChainB, createPreparedCoordinateChainB, inspectPreparedCoordinateChainB, inspectFixedCoordinateChainB } from '../packages/chains/src/chain-b.ts';
import { prepareOCLSourceIndices } from '../packages/chains/src/ocl-neighbour-preparation.ts';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const profile = json('solver-pipeline/hosted-chain-b-source-index/profile.json');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/hosted-chain-b-source-index.yml@refs/heads/main');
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
  root = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'chain-b-'));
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
  for (const f of asset.files) { const bytes = readFileSync(path.join(root,f.publishedPath));
    assert.equal(bytes.length,f.bytes); assert.equal(hash(bytes),expected[f.member]); }
  phase = 'execute';
  const resource = pathToFileURL(path.join(root,'assets/solvers/resources.json')).href;
  globalThis.fetch = async url => { assert.equal(String(url),resource); return new Response(readFileSync(path.join(root,'assets/solvers/resources.json'))); };
  const OCL = await import(pathToFileURL(path.join(root,'assets/solvers/openchemlib.js')).href);
  await OCL.Resources.registerFromUrl(resource);

  const Z = { H:1, C:6, O:8 };
  const cases = [];
  const indices = n => Array.from({length:n}, (_,i)=>i);
  const mapCheck = (map,n) => Array.isArray(map) && map.length===n && new Set(map).size===n &&
    map.every(x=>Number.isInteger(x) && x>=0 && x<n);
  const snapshot = m => {
    const atoms = indices(m.getAllAtoms()).map(i=>({ index:i, z:m.getAtomicNo(i), charge:m.getAtomCharge(i),
      mass:m.getAtomMass(i), radical:m.getAtomRadical(i), parity:m.getAtomParity(i),
      xyz:[m.getAtomX(i),m.getAtomY(i),m.getAtomZ(i)] }));
    const bonds = indices(m.getAllBonds()).map(i=>[m.getBondAtom(0,i),m.getBondAtom(1,i),m.getBondOrder(i),m.getBondParity(i)]);
    return {atoms,bonds};
  };
  const check = (s,f,map,xyz) => {
    assert.ok(mapCheck(map,f.atoms.length));
    assert.equal(s.atoms.length,f.atoms.length); assert.equal(s.bonds.length,f.bonds.length);
    for (const [i,j] of map.entries()) {
      const a=s.atoms[j]; assert.equal(a.z,Z[f.atoms[i].element]);
      assert.deepEqual([a.charge,a.mass,a.radical,a.parity],[0,0,0,0]);
      assert.ok(a.xyz.every((x,k)=>Number.isFinite(x) && Math.abs(x-xyz[i][k])<=1e-4));
    }
    for (const [a,b] of f.bonds) assert.ok(s.bonds.some(([x,y,o,p])=>o===1 && p===0 &&
      ((x===map[a] && y===map[b]) || (y===map[a] && x===map[b]))));
  };
  const molfile = f => {
    const lines=[f.id,'  CrystalDeveloper  3D','',
      String(f.atoms.length).padStart(3)+String(f.bonds.length).padStart(3)+'  0  0  0  0            999 V2000'];
    for(const a of f.atoms) lines.push(a.xyz.map(n=>n.toFixed(4).padStart(10)).join('')+' '+a.element.padEnd(3)+' 0  0  0  0  0  0  0  0  0  0  0  0');
    for(const [a,b] of f.bonds) lines.push(String(a+1).padStart(3)+String(b+1).padStart(3)+'  1  0  0  0  0');
    return lines.join('\n')+'\nM  END\n';
  };

  const fixture = json(path.join(cwd,'solver-pipeline/ocl-neighbour-preparation/fixture.json'));
  const original = json(path.join(cwd,'solver-pipeline/ocl-identity-reference/fixtures.json')).cases[1];
  const perm=fixture.newSourceToOriginal, inv=fixture.originalToNewSource;
  assert.ok(mapCheck(perm,6) && mapCheck(inv,6));
  assert.ok(perm.some((v,i)=>v!==inv[i]),'source permutation must discriminate direction');
  assert.ok(perm.every((v,i)=>inv[v]===i));
  assert.deepEqual(fixture.atoms,perm.map(i=>original.atoms[i]));
  assert.deepEqual(fixture.bonds,original.bonds.map(([a,b])=>[inv[a],inv[b]]));
  const control=await createFixedCoordinateChainB(OCL, entry=>observations.push(entry)).execute(['water','methanol']);
  result={control,controlObservations:observations};
  assert.deepEqual(control.results.map(x=>x.status),['failed','failed']);
  const prepObservations=[];
  const prepared=await createPreparedCoordinateChainB(OCL, entry=>prepObservations.push(entry)).execute(['water','methanol']);
  Object.assign(result,{prepared,preparedObservations:prepObservations});
  assert.deepEqual(prepared.results.map(x=>x.status),['succeeded','succeeded']);
  assert.equal((await inspectPreparedCoordinateChainB(JSON.parse(JSON.stringify(prepared)))).trust,'integrity-checked-untrusted');
  await assert.rejects(inspectFixedCoordinateChainB(JSON.parse(JSON.stringify(prepared))));
  const tampered=structuredClone(prepared);
  tampered.results[0].artifact.value.preparation.constructed.sourceToPrepared.reverse();
  await assert.rejects(inspectPreparedCoordinateChainB(tampered));
  const n=fixture.atoms.length, xyz=fixture.atoms.map(a=>a.xyz);
  const parsed=OCL.Molecule.fromMolfileWithAtomMap(molfile(fixture));
  const parsedMap=Array.from(parsed.map), rotated=xyz.map(([x,y,z])=>[x,-y,-z]);
  const receipt=prepareOCLSourceIndices(OCL,parsed.molecule,parsedMap,indices=>check(snapshot(parsed.molecule),fixture,indices,rotated));
  const actual=receipt.sourceToPrepared;
  const originalToPrepared=inv.map(i=>actual[i]);
  const after=snapshot(parsed.molecule);
  check(after,original,originalToPrepared,original.atoms.map(a=>[a.xyz[0],-a.xyz[1],-a.xyz[2]]));
  assert.deepEqual(perm.map(i=>originalToPrepared[i]),actual);
  const directionDiscriminated=perm.some((v,i)=>v!==inv[i]);
  Object.assign(result,{permutation:{newSourceToOriginal:perm,originalToNewSource:inv,receipt,
    originalToPrepared,after,directionDiscriminated}});
  assert.ok(directionDiscriminated,'declared source permutation must discriminate direction');
  assert.ok(actual.every((native,i)=>parsed.molecule.getAtomicNo(native)===Z[fixture.atoms[i].element]));
  phase='cleanup'; process.chdir(cwd); rmSync(root,{recursive:true}); root=undefined;
  console.log('HOSTED_CHAIN_B_SOURCE_INDEX_RESULT='+JSON.stringify({state:'passed',sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,cleanup:'owned-temp-removed',result,asset}));
} catch(error) {
  process.chdir(cwd); if(root) { try { rmSync(root,{recursive:true}); } catch {} }
  console.log('HOSTED_CHAIN_B_SOURCE_INDEX_RESULT='+JSON.stringify({state:'unavailable',phase,
    sourceCommit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,
    reason:String(error.message).slice(0,300),result,observations}));
  process.exitCode=1;
}
