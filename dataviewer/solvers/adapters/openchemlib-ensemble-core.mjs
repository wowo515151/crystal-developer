export const ENSEMBLE_SEEDS = Object.freeze([1, 2, 3, 4]);
export const MAX_ENSEMBLE_HEAVY_ATOMS = 24;
export const MAX_ENSEMBLE_ITERATIONS = 1000;
export const MAX_ENSEMBLE_EXPLICIT_ATOMS = 300;

const STATUS = Object.freeze({
  success: 1,
  conformerUnavailable: 2,
  minimizationDidNotConverge: 3,
  invalidInitialEnergy: 4,
  invalidMinimizedEnergy: 5,
  runtimeError: 6,
  invalidEnergyChange: 7,
});

export function validateEnsembleCount(value) {
  const count = value === undefined ? 1 : value;
  if (!Number.isInteger(count) || count < 1 || count > ENSEMBLE_SEEDS.length) {
    throw new RangeError(`conformerCount must be an integer from 1 to ${ENSEMBLE_SEEDS.length}.`);
  }
  return count;
}

function countHeavyAtoms(molecule) {
  let count = 0;
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    const label = molecule.getAtomLabel(atom);
    if (typeof label !== 'string') throw new TypeError('OpenChemLib returned an invalid atom label.');
    if (!['H', 'D', 'T'].includes(label)) count++;
  }
  return count;
}

export function runOpenChemLibEnsemble(OCL, { smiles, forceFieldTable, maxIterations, conformerCount }) {
  if (typeof OCL?.Molecule?.fromSmiles !== 'function') throw new TypeError('OpenChemLib ensemble runtime API is unavailable.');
  return runEnsemble(OCL, { forceFieldTable, maxIterations, conformerCount },
    () => OCL.Molecule.fromSmiles(smiles));
}

/** Internal host-only direct-molecule route. The host supplies fresh verified copies and
 * checks actual identity after conformer generation and minimization. */
export function runOpenChemLibMappedEnsemble(OCL, parameters, createMolecule, verifyMolecule) {
  if (typeof createMolecule !== 'function' || typeof verifyMolecule !== 'function')
    throw new TypeError('Host molecule preparation and verification required.');
  return runEnsemble(OCL, parameters, createMolecule, verifyMolecule, true);
}

function runEnsemble(OCL, { forceFieldTable, maxIterations, conformerCount }, createMolecule, verifyMolecule, retainUnavailable = false) {
  if (!OCL || typeof OCL.ConformerGenerator !== 'function' || typeof OCL.ForceFieldMMFF94 !== 'function') {
    throw new TypeError('OpenChemLib ensemble runtime API is unavailable.');
  }
  const count = validateEnsembleCount(conformerCount);
  if (count < 2) throw new RangeError('Ensemble calculation requires conformerCount from 2 to 4.');
  if (!Number.isInteger(maxIterations) || maxIterations < 50 || maxIterations > MAX_ENSEMBLE_ITERATIONS) {
    throw new RangeError(`For conformer ensembles, maxIterations must be an integer from 50 to ${MAX_ENSEMBLE_ITERATIONS} per candidate.`);
  }
  const parsed = createMolecule();
  if (!parsed || parsed.getAllAtoms() === 0) throw new Error('OpenChemLib could not parse this SMILES string.');
  const heavyAtomCount = countHeavyAtoms(parsed);
  if (heavyAtomCount > MAX_ENSEMBLE_HEAVY_ATOMS) {
    throw new RangeError(`Conformer ensembles are limited to ${MAX_ENSEMBLE_HEAVY_ATOMS} heavy atoms.`);
  }

  const attempts = [];
  for (const seed of ENSEMBLE_SEEDS.slice(0, count)) {
    const attempt = { seed, statusCode: STATUS.runtimeError, status: 'runtime-error', molecule: null,
      initialEnergy: null, minimizedEnergy: null, energyChange: null, minimizerReturnCode: null };
    try {
      const molecule = createMolecule();
      if (!molecule || molecule.getAllAtoms() === 0) throw new Error('SMILES parse failed.');
      if (countHeavyAtoms(molecule) > MAX_ENSEMBLE_HEAVY_ATOMS) throw new Error('Heavy atom cap exceeded.');
      const conformer = new OCL.ConformerGenerator(seed).getOneConformerAsMolecule(molecule);
      if (!conformer) {
        attempt.statusCode = STATUS.conformerUnavailable;
        attempt.status = 'conformer-unavailable';
        attempts.push(attempt);
        continue;
      }
      verifyMolecule?.(conformer, molecule, seed, 'generated');
      const explicitAtomCount = conformer.getAllAtoms();
      if (!Number.isSafeInteger(explicitAtomCount) || explicitAtomCount < 1 || explicitAtomCount > MAX_ENSEMBLE_EXPLICIT_ATOMS) {
        throw new Error('Explicit atom cap exceeded.');
      }
      const field = new OCL.ForceFieldMMFF94(conformer, forceFieldTable);
      verifyMolecule?.(conformer, molecule, seed, 'field-created');
      attempt.initialEnergy = field.getTotalEnergy();
      if (!Number.isFinite(attempt.initialEnergy)) {
        attempt.statusCode = STATUS.invalidInitialEnergy;
        attempt.status = 'nonfinite-initial-energy';
        attempts.push(attempt);
        continue;
      }
      attempt.minimizerReturnCode = field.minimise({ maxIts: maxIterations, funcTol: 1e-6, gradTol: 1e-4 });
      if (attempt.minimizerReturnCode !== 0) {
        attempt.statusCode = STATUS.minimizationDidNotConverge;
        attempt.status = 'minimization-did-not-converge';
        attempts.push(attempt);
        continue;
      }
      attempt.minimizedEnergy = field.getTotalEnergy();
      if (!Number.isFinite(attempt.minimizedEnergy)) {
        attempt.statusCode = STATUS.invalidMinimizedEnergy;
        attempt.status = 'nonfinite-minimized-energy';
        attempts.push(attempt);
        continue;
      }
      attempt.energyChange = attempt.minimizedEnergy - attempt.initialEnergy;
      if (!Number.isFinite(attempt.energyChange)) {
        attempt.energyChange = null;
        attempt.statusCode = STATUS.invalidEnergyChange;
        attempt.status = 'nonfinite-energy-change';
        attempts.push(attempt);
        continue;
      }
      verifyMolecule?.(conformer, molecule, seed, 'minimized', attempt.minimizedEnergy);
      attempt.statusCode = STATUS.success;
      attempt.status = 'success';
      attempt.molecule = conformer;
      attempt.explicitAtomCount = explicitAtomCount;
    } catch {
      attempt.statusCode = STATUS.runtimeError;
      attempt.status = 'runtime-error';
    }
    attempts.push(attempt);
  }
  const successful = attempts.filter(attempt => attempt.statusCode === STATUS.success)
    .sort((a, b) => a.minimizedEnergy - b.minimizedEnergy || a.seed - b.seed);
  if (!successful.length && !retainUnavailable) {
    const statuses = attempts.map(attempt => `${attempt.seed}:${attempt.status}`).join(', ');
    throw new Error(`No conformer candidate minimized successfully. Attempt statuses: ${statuses}.`);
  }
  return { attempts, selected: successful[0], heavyAtomCount, conformerCount: count };
}

export function statusCodeMeaning() {
  return '1=ok;2=no conformer;3=no convergence;4/5=nonfinite E;6=error;7=nonfinite dE';
}




