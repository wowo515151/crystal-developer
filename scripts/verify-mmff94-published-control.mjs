import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from './stage-solver-packages.mjs';

// Fixed before evaluating the implementation. This is an implementation screen,
// not a physical accuracy tolerance. No geometry optimization is performed.
const protocol = Object.freeze({ molecule: 'CO01A', table: 'MMFF94',
  toleranceKcalMol: 0.05, geometry: 'published MOL2 coordinates, unchanged',
  metric: 'absolute difference from OPTIMOL single-point energy',
  scope: 'one formaldehyde implementation control only' });
const base = 'https://server.ccl.net/cca/data/MMFF94/ver.98.05.22/';
const hash = value => createHash('sha256').update(value).digest('hex');
const check = (condition, code) => { if (!condition) throw Error(code); };
const phases = new Set(['IDENTITY','DATA_FETCH','DATA_FORMAT','PACKAGE','ENGINE','EVALUATION','CLEANUP']);
async function data(name, limit) {
  const response = await fetch(base + name, { redirect:'error', credentials:'omit', signal:AbortSignal.timeout(30000) });
  check(response.ok && response.body, 'DATA_FETCH');
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read(); if (done) break;
      size += value.length; check(size <= limit, 'DATA_FETCH'); chunks.push(value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
  const bytes = Buffer.concat(chunks); check(bytes.length > 0, 'DATA_FETCH'); return bytes;
}
function parseControl(molBytes, energyBytes) {
  const blocks = molBytes.toString('utf8').split('@<TRIPOS>MOLECULE');
  const selected = blocks.filter(b => b.trimStart().split(/\r?\n/,1)[0].trim() === protocol.molecule);
  check(selected.length === 1, 'DATA_FORMAT');
  const block = selected[0], atomPart = block.split('@<TRIPOS>ATOM'), bondPart = atomPart[1]?.split('@<TRIPOS>BOND');
  check(atomPart.length === 2 && bondPart?.length === 2, 'DATA_FORMAT');
  const rows = s => s.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(x=>x.split(/\s+/));
  const atoms = rows(bondPart[0]).map(r => {
    check(r.length >= 6 && /^\d+$/.test(r[0]) && /^(?:C\.2|O\.2|H)$/i.test(r[5]), 'DATA_FORMAT');
    const xyz = r.slice(2,5).map(Number); check(xyz.every(Number.isFinite), 'DATA_FORMAT');
    return { id:Number(r[0]), element:r[5].split('.')[0].toUpperCase(), xyz };
  });
  const bonds = rows(bondPart[1].split('@<TRIPOS>')[0]).map(r => {
    check(r.length >= 4 && /^\d+$/.test(r[1]) && /^\d+$/.test(r[2]) && /^[12]$/.test(r[3]), 'DATA_FORMAT');
    return { a:Number(r[1]), b:Number(r[2]), order:Number(r[3]) };
  });
  check(atoms.length === 4 && new Set(atoms.map(a=>a.id)).size === 4 &&
    atoms.every((a,i)=>a.id === i+1) && atoms.map(a=>a.element).sort().join('') === 'CHHO' && bonds.length === 3,
    'DATA_FORMAT');
  const element = id => atoms.find(a=>a.id===id)?.element;
  check(bonds.every(b=>element(b.a) && element(b.b) && b.a !== b.b &&
    ((b.order===2 && [element(b.a),element(b.b)].sort().join('')==='CO') ||
     (b.order===1 && [element(b.a),element(b.b)].sort().join('')==='CH'))) &&
    bonds.filter(b=>b.order===2).length===1 && new Set(bonds.map(b=>[b.a,b.b].sort().join(':'))).size===3,
    'DATA_FORMAT');
  const energies = energyBytes.toString('utf8').split(/\r?\n/).map(x=>x.trim().split(/\s+/))
    .filter(r=>r[0]===protocol.molecule);
  check(energies.length===1 && energies[0].length>=3, 'DATA_FORMAT');
  const reference = energies[0].slice(1,3).map(Number);
  check(reference.every(Number.isFinite), 'DATA_FORMAT');
  return {atoms,bonds,reference};
}

check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA || '') && process.env.GITHUB_SHA===process.env.EXPECTED_SHA &&
  process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' && !!process.env.GITHUB_OUTPUT, 'IDENTITY');
let phase='DATA_FETCH', temp, cwd=process.cwd(), report;
try {
  const [mol, energies] = await Promise.all([data('MMFF94_dative.mol2', 3*1024*1024), data('MMFF94.energies', 256*1024)]);
  phase='DATA_FORMAT'; const control = parseControl(mol, energies);
  phase='PACKAGE';
  const spec = JSON.parse(readFileSync('solver-pipeline/packages.json','utf8')).packages.find(p=>p.name==='openchemlib');
  check(spec?.version==='9.26.0' && spec.license==='BSD-3-Clause' &&
    spec.integrity==='sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==' &&
    spec.url==='https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz', 'PACKAGE');
  temp=mkdtempSync(join(process.env.RUNNER_TEMP,'mmff94-control-'));
  writeFileSync(join(temp,'manifest.json'), JSON.stringify({schema:1,packages:[spec]}), {flag:'wx'});
  process.chdir(temp);
  const staged=await stageSolverPackages(temp, 'manifest.json');
  check(staged.packages[0].archiveSHA256==='e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2', 'PACKAGE');
  phase='ENGINE';
  const resource=pathToFileURL(join(temp,'assets/solvers/resources.json')).href;
  globalThis.fetch=async url=>{ check(String(url)===resource,'ENGINE'); return new Response(readFileSync(join(temp,'assets/solvers/resources.json'))); };
  const OCL=await import(pathToFileURL(join(temp,'assets/solvers/openchemlib.js')).href);
  await OCL.Resources.registerFromUrl(resource);
  const molNative=new OCL.Molecule(control.atoms.length, control.bonds.length), mapping=[];
  for (const a of control.atoms) {
    const i=molNative.addAtom({C:6,O:8,H:1}[a.element]); mapping.push(i);
    molNative.setAtomX(i,a.xyz[0]); molNative.setAtomY(i,a.xyz[1]); molNative.setAtomZ(i,a.xyz[2]);
  }
  for (const b of control.bonds) molNative.addOrChangeBond(mapping[b.a-1],mapping[b.b-1],
    b.order===1 ? OCL.Molecule.cBondTypeSingle : OCL.Molecule.cBondTypeDouble);
  check(molNative.getAllAtoms()===4 && molNative.getAllBonds()===3 && mapping.every((i,j)=>
    molNative.getAtomicNo(i)==={C:6,O:8,H:1}[control.atoms[j].element] && molNative.getAtomCharge(i)===0 &&
    [molNative.getAtomX(i),molNative.getAtomY(i),molNative.getAtomZ(i)].every((x,k)=>x===control.atoms[j].xyz[k])) &&
    control.bonds.every(b=>molNative.getBondOrder(molNative.getBond(mapping[b.a-1],mapping[b.b-1]))===b.order), 'ENGINE');
  phase='EVALUATION';
  const energy=new OCL.ForceFieldMMFF94(molNative,protocol.table).getTotalEnergy();
  check(Number.isFinite(energy), 'EVALUATION');
  const delta=Math.abs(energy-control.reference[0]);
  report={protocol, geometrySHA256:hash(JSON.stringify(control.atoms.map(a=>[a.element,...a.xyz]).concat(control.bonds))),
    structureFileSHA256:hash(mol), energyFileSHA256:hash(energies), archiveSHA256:staged.packages[0].archiveSHA256,
    energy, optimol:control.reference[0], batchmin:control.reference[1], absoluteDifference:delta,
    screenPassed:delta<=protocol.toleranceKcalMol, attempted:1, evaluated:1 };
} catch (error) {
  const code=phases.has(error?.message) ? error.message : phase;
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase='+code+'\n'); process.exitCode=1;
} finally { process.chdir(cwd); if(temp) rmSync(temp,{recursive:true,force:true}); }
if (report) {
  // Only bounded derived results and identities leave the hosted runner.
    appendFileSync(process.env.GITHUB_OUTPUT, 'phase=COMPLETE\n'+[
      ['geometry',report.geometrySHA256],['structure',report.structureFileSHA256],
      ['energies',report.energyFileSHA256],['archive',report.archiveSHA256],
      ['metrics',[report.energy,report.optimol,report.batchmin,report.absoluteDifference,report.screenPassed].join(',')]
    ].map(([key,value])=>key+'='+value+'\n').join(''));
}
