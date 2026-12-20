import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { createFixedCoordinateChainB } from '../packages/chains/src/chain-b.ts';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const profile = json('solver-pipeline/hosted-chain-b-preparation/profile.json');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/hosted-chain-b-preparation.yml@refs/heads/main');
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

  const fixtures = json(path.join(cwd,'solver-pipeline/ocl-identity-reference/fixtures.json')).cases;
  const control = createFixedCoordinateChainB(OCL, entry => observations.push(entry));
  const raw = await control.execute(['water','methanol']);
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
  assert.equal(OCL.Molecule.cHelperNeighbours,1);
  for (const f of fixtures) {
    const entry={id:f.id}; cases.push(entry);
    try {
      const parsed=OCL.Molecule.fromMolfileWithAtomMap(molfile(f));
      const pm=Array.from(parsed.map), n=f.atoms.length;
      assert.ok(mapCheck(pm,n));
      const original=new OCL.Molecule(n,f.bonds.length);
      for(const a of f.atoms) { const i=original.addAtom(Z[a.element]); original.setAtomX(i,a.xyz[0]); original.setAtomY(i,a.xyz[1]); original.setAtomZ(i,a.xyz[2]); }
      for(const [a,b] of f.bonds) original.addBond(a,b,1);
      const xyz=f.atoms.map(a=>a.xyz), rotated=xyz.map(([x,y,z])=>[x,-y,-z]);
      const prepare=(label,m,map,expected) => {
        const phase={sourceToBefore:map}; entry[label]=phase;
        assert.equal(typeof m.ensureHelperArrays,'function');
        phase.before=snapshot(m); check(phase.before,f,map,expected);
        phase.currentToNew=Array.from(m.getHandleHydrogenMap());
        assert.ok(mapCheck(phase.currentToNew,n));
        phase.sourceToAfter=map.map(i=>phase.currentToNew[i]);
        m.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
        phase.after=snapshot(m); check(phase.after,f,phase.sourceToAfter,expected);
        return phase;
      };
      prepare('constructed',original,indices(n),xyz);
      prepare('parsed',parsed.molecule,pm,rotated);
      const first=new OCL.ForceFieldMMFF94(original,'MMFF94');
      const second=new OCL.ForceFieldMMFF94(parsed.molecule,'MMFF94');
      entry.constructedAfterField=snapshot(original); entry.parsedAfterField=snapshot(parsed.molecule);
      check(entry.constructedAfterField,f,entry.constructed.sourceToAfter,xyz);
      check(entry.parsedAfterField,f,entry.parsed.sourceToAfter,rotated);
      const a=first.getTotalEnergy(), b=second.getTotalEnergy();
      entry.energy=Number.isFinite(a)?a:null; entry.parserEnergy=Number.isFinite(b)?b:null;
      entry.consistent=Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8;
      entry.outcome=entry.consistent?'consistent':'energy-consistency-failed';
    } catch(error) { entry.outcome='diagnostic-failed'; entry.phase=Object.hasOwn(entry,'parsed')?'parsed-or-field':Object.hasOwn(entry,'constructed')?'constructed':'parse'; entry.reason=String(error.message).slice(0,200); }
  }
  result={control:raw,controlObservations:observations,variant:cases,asset,
    limits:'Diagnostic only; no field-position/type readback, no minimization or B admission.'};
  phase='cleanup';
  process.chdir(cwd); rmSync(root,{recursive:true}); root=undefined;
  console.log('HOSTED_CHAIN_B_PREPARATION_RESULT='+JSON.stringify({state:'observed',sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,cleanup:'owned-temp-removed',result}));
} catch(error) {
  process.chdir(cwd);
  if(root) { try { rmSync(root,{recursive:true}); } catch {} }
  console.log('HOSTED_CHAIN_B_PREPARATION_RESULT='+JSON.stringify({state:'unavailable',phase,
    sourceCommit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,
    reason:String(error.message).slice(0,300),result,observations}));
  process.exitCode=1;
}
