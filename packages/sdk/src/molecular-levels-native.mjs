import { canonical, copy, freeze, hash, id, object, text } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

function check(ok, code = 'VALIDATION_FAILED') {
  if (!ok) throw Object.assign(new Error('Molecular level evidence rejected.'), { code });
}
const digest = value => sha256Text(canonical(value));
const symbols = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr ' +
  'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn ' +
  'Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ');

function binding(source) {
  object(source, ['origin','recordId','recordSHA256','atoms','coordinateUnits','charge','multiplicity',
    'method','basis','runtime','electronScope']);
  check(['authored','retained'].includes(source.origin) && ['angstrom','bohr'].includes(source.coordinateUnits));
  id(source.recordId); hash(source.recordSHA256);
  text(source.method, 'method'); text(source.basis, 'basis');
  object(source.runtime, ['id','version','sha256']);
  id(source.runtime.id); text(source.runtime.version, 'version'); hash(source.runtime.sha256);
  check(Array.isArray(source.atoms) && source.atoms.length > 0 && source.atoms.length <= 512);
  let electrons = 0;
  for (const atom of source.atoms) {
    object(atom, ['element','position']);
    const Z = symbols.indexOf(atom.element) + 1;
    check(Z && Array.isArray(atom.position) && atom.position.length === 3 && atom.position.every(Number.isFinite));
    electrons += Z;
  }
  check(Number.isSafeInteger(source.charge) && Math.abs(source.charge) <= 512 &&
    Number.isSafeInteger(source.multiplicity) && source.multiplicity >= 1);
  electrons -= source.charge;
  const excess = source.multiplicity - 1;
  check(electrons > 0 && excess <= electrons && (electrons - excess) % 2 === 0, 'ELECTRON_COUNT');
  // A nuclear count cannot identify a pseudopotential's retained valence space.
  object(source.electronScope, ['kind','excludedCore']);
  const { kind, excludedCore } = source.electronScope;
  check(['all-electron','valence'].includes(kind) && Number.isSafeInteger(excludedCore) &&
    excludedCore >= 0 && excludedCore % 2 === 0 && (kind === 'valence' || excludedCore === 0) &&
    electrons > excludedCore && electrons - excludedCore >= excess, 'ELECTRON_COUNT');
  return electrons - excludedCore;
}

function summarize(channel, unit, reasons) {
  object(channel, ['sourceSpinChannel','capacity','energies','sourceOccupations']);
  const { sourceSpinChannel: spin, capacity, energies, sourceOccupations: occupations } = channel;
  check(['paired','alpha','beta'].includes(spin), 'UNSUPPORTED_CAPABILITY');
  check(capacity === (spin === 'paired' ? 2 : 1), 'SPIN_CAPACITY');
  check(Array.isArray(energies) && energies.length <= 4096 && energies.every(Number.isFinite));
  if (!energies.length) reasons.add('MISSING_LEVELS');
  if (occupations === null) reasons.add('MISSING_OCCUPATIONS');
  else check(Array.isArray(occupations) && occupations.length === energies.length);
  let total = 0, complete = true;
  const rows = energies.map((energy, i) => {
    const occupation = occupations === null ? null : occupations[i];
    if (occupation === null) { complete = false; reasons.add('MISSING_OCCUPATIONS'); }
    else {
      check(Number.isFinite(occupation) && occupation >= 0 && occupation <= capacity, 'SPIN_CAPACITY');
      total += occupation;
      if (occupation !== 0 && occupation !== capacity) reasons.add('FRACTIONAL_OCCUPATION');
    }
    return { index: i, energy, occupation };
  });
  return { spin, capacity, energyUnits: unit, rows, reportedElectrons: complete && rows.length ? total : null };
}

/** Inspect one supplied molecular level set. Caller declarations never grant operator or redistribution authority. */
export async function inspectMolecularLevels(raw, signal) {
  const active = () => check(!signal?.aborted, 'CANCELLED');
  active();
  const { selection, report } = object(copy(raw), ['selection','report']);
  const electrons = binding(selection);
  object(report, ['selection','kind','energyUnits','sourceEnergyReference','coverage','levels']);
  check(canonical(report.selection) === canonical(selection), 'STALE_STUDY');
  const { kind, energyUnits, sourceEnergyReference, coverage, levels } = report;
  check(kind === 'molecular-levels' && [null,'eV','Ha','J'].includes(energyUnits) &&
    [null,'vacuum','fermi','source-zero'].includes(sourceEnergyReference), 'UNSUPPORTED_CAPABILITY');
  check(['complete','partial','unknown'].includes(coverage) && Array.isArray(levels) && levels.length <= 2);
  const reasons = new Set();
  if (!energyUnits) reasons.add('MISSING_ENERGY_UNIT');
  if (!sourceEnergyReference) reasons.add('MISSING_ENERGY_REFERENCE');
  if (coverage !== 'complete') reasons.add('INCOMPLETE_COVERAGE');
  if (!levels.length) reasons.add('MISSING_LEVELS');
  if (selection.multiplicity !== 1) reasons.add('OPEN_SHELL');
  const channels = levels.map(channel => summarize(channel, energyUnits, reasons));
  const spins = new Set(channels.map(channel => channel.spin));
  check(spins.size === channels.length && (!spins.has('paired') || channels.length === 1), 'SPIN_CONFLICT');
  const paired = spins.has('paired');
  if (!paired && channels.length) {
    reasons.add('SPIN_RESOLVED');
    if (channels.length !== 2) reasons.add('MISSING_SPIN_CHANNEL');
  }
  if (paired && selection.multiplicity !== 1) reasons.add('SPIN_CONFLICT');
  for (const row of channels) {
    const expected = paired ? electrons : (electrons + (row.spin === 'alpha' ? 1 : -1) * (selection.multiplicity - 1)) / 2;
    if (row.reportedElectrons !== null && (row.reportedElectrons > expected ||
      (coverage === 'complete' && row.reportedElectrons !== expected))) reasons.add('ELECTRON_COUNT_MISMATCH');
  }
  let frontier = null;
  if (paired) {
    const rows = channels[0].rows;
    const filled = rows.filter(item => item.occupation === 2).sort((a,b) => b.energy - a.energy);
    const vacant = rows.filter(item => item.occupation === 0).sort((a,b) => a.energy - b.energy);
    const top = filled[0], next = vacant[0];
    if (!top || !next) reasons.add('FRONTIER_UNAVAILABLE');
    else {
      if (top.energy > next.energy) reasons.add('OCCUPATION_INVERSION');
      if (top.energy === next.energy || top.energy === filled[1]?.energy || next.energy === vacant[1]?.energy)
        reasons.add('DEGENERATE_FRONTIER');
      if (!reasons.size) frontier = { occupied: top, vacant: next, energyUnits, sourceEnergyReference };
    }
  }
  const selectionSHA256 = await digest(selection), reportSHA256 = await digest(report);
  active();
  return freeze({ kind: 'molecular-level-inspection', schemaVersion: 1, selection, selectionSHA256, reportSHA256,
    energyUnits, sourceEnergyReference, coverage, electrons, channels, reasons: [...reasons], frontier,
    trust: 'caller-supplied-unverified', executed: false, admission: 'none', rightsGranted: false, spatialField: false });
}
