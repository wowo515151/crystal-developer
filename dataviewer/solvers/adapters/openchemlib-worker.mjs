import * as OCL from '../../../assets/solvers/openchemlib.js';
import { runOpenChemLibEnsemble, statusCodeMeaning, validateEnsembleCount } from './openchemlib-ensemble-core.mjs';

const MAX_HEAVY_ATOMS = 60;
const MAX_EXPLICIT_ATOMS = 300;
const FORCE_FIELD_TABLES = Object.freeze(['MMFF94', 'MMFF94s', 'MMFF94s+']);
let resourcesReady;

async function initialize() {
  if (!resourcesReady) {
    const resourcesUrl = new URL('../../../assets/solvers/resources.json', import.meta.url).href;
    resourcesReady = OCL.Resources.registerFromUrl(resourcesUrl);
  }
  await resourcesReady;
}

function xyzFor(molecule, smiles, forceFieldTable) {
  const atoms = molecule.getAllAtoms();
  const safeNote = smiles.replace(/[\r\n]/gu, ' ');
  const rows = [String(atoms), `OpenChemLib ${forceFieldTable} minimization for ${safeNote}`];
  for (let atom = 0; atom < atoms; atom++) {
    const label = molecule.getAtomLabel(atom);
    const x = molecule.getAtomX(atom), y = molecule.getAtomY(atom), z = molecule.getAtomZ(atom);
    if (!/^[A-Z][a-z]?$/u.test(label) || ![x, y, z].every(Number.isFinite)) throw new Error(`Unsupported atom or invalid coordinate at atom ${atom + 1}.`);
    rows.push(`${label} ${x.toFixed(6)} ${y.toFixed(6)} ${z.toFixed(6)}`);
  }
  return rows.join('\n');
}

self.addEventListener('message', async event => {
  try {
    const { smiles, maxIterations } = event.data ?? {};
    const conformerCount = validateEnsembleCount(event.data?.conformerCount);
    const forceFieldTable = event.data?.forceFieldTable === undefined ? 'MMFF94' : event.data.forceFieldTable;
    if (!FORCE_FIELD_TABLES.includes(forceFieldTable)) {
      throw new TypeError('forceFieldTable must be "MMFF94", "MMFF94s", or "MMFF94s+"; omit it to use MMFF94.');
    }
    await initialize();
    if (conformerCount > 1) {
      const ensemble = runOpenChemLibEnsemble(OCL, { smiles, forceFieldTable, maxIterations, conformerCount });
      const statuses = ensemble.attempts.map(attempt => `${attempt.seed}:${attempt.status}`).join(', ');
      const successful = ensemble.attempts.filter(attempt => attempt.status === 'success');
      const selected = ensemble.selected;
      const conformerViews = successful.map(attempt => ({
        key: `seed-${attempt.seed}`,
        seed: attempt.seed,
        initialEnergy: attempt.initialEnergy,
        minimizedEnergy: attempt.minimizedEnergy,
        energyChange: attempt.energyChange,
        minimizerReturnCode: attempt.minimizerReturnCode,
        explicitAtomCount: attempt.explicitAtomCount,
        structure: { format: 'xyz', data: xyzFor(attempt.molecule, smiles, forceFieldTable),
          label: `Successful generated candidate (seed ${attempt.seed}; sampled set only)`, units: 'angstrom' },
      }));
      const selectedView = conformerViews.find(view => view.seed === selected.seed);
      const metrics = [
        { label: 'Conformer attempts', value: ensemble.attempts.length, units: 'attempts' },
        { label: 'Successful minimizations', value: successful.length, units: 'candidates' },
        { label: 'Selected conformer seed', value: selected.seed, units: 'fixed seed' },
        { label: 'Selected initial total energy', value: selected.initialEnergy, units: 'kcal/mol' },
        { label: 'Selected minimized total energy', value: selected.minimizedEnergy, units: 'kcal/mol' },
        { label: 'Selected energy change', value: selected.energyChange, units: 'kcal/mol' },
        { label: 'Selected minimizer return code', value: selected.minimizerReturnCode, units: '0 = success' },
        { label: 'Explicit atom count', value: selected.explicitAtomCount, units: 'atoms' },
      ];
      for (const attempt of ensemble.attempts) {
        metrics.push({ label: `Candidate seed ${attempt.seed} status code`, value: attempt.statusCode, units: statusCodeMeaning() });
        if (attempt.status === 'success') {
          metrics.push({ label: `Candidate seed ${attempt.seed} initial energy`, value: attempt.initialEnergy, units: 'kcal/mol' });
          metrics.push({ label: `Candidate seed ${attempt.seed} minimized energy`, value: attempt.minimizedEnergy, units: 'kcal/mol' });
          metrics.push({ label: `Candidate seed ${attempt.seed} energy change`, value: attempt.energyChange, units: 'kcal/mol' });
        }
        if (Number.isFinite(attempt.minimizerReturnCode)) {
          metrics.push({ label: `Candidate seed ${attempt.seed} minimizer return code`, value: attempt.minimizerReturnCode, units: '0 = success; nonzero = not converged' });
        }
      }
      self.postMessage({ ok: true, result: {
        summary: `OpenChemLib JS 9.26.0 ${forceFieldTable} bounded conformer ensemble used fixed seeds ${ensemble.attempts.map(attempt => attempt.seed).join(', ')}; ${successful.length} of ${ensemble.attempts.length} candidates converged. Attempt statuses: ${statuses}. Successful candidates are ranked by minimized force-field energy; generated candidates may duplicate one another and are not deduplicated. The default view is lowest only within this sample; other returned views are successful sampled candidates, not a global-minimum search.`,
        metrics,
        structure: { ...selectedView.structure, label: `Lowest minimized-energy generated candidate (seed ${selected.seed}; sampled set only)` },
        conformerViews,
        selectedConformerKey: selectedView.key,
        provenance: {
          engine: 'OpenChemLib JS', version: '9.26.0', license: 'BSD-3-Clause',
          source: 'https://github.com/cheminfo/openchemlib-js', method: `${forceFieldTable} minimization of a bounded conformer sample`,
          forceFieldTable, conformerSeeds: ensemble.attempts.map(attempt => attempt.seed).join(','),
          candidateStatuses: ensemble.attempts.map(attempt => `${attempt.seed}:${attempt.status}`).join(';'),
          candidateStatusCodeMeaning: statusCodeMeaning(), conformerCount, successfulCandidateCount: successful.length,
          maxIterationsPerCandidate: maxIterations, funcTol: 1e-6, gradTol: 1e-4,
          selectedSeed: selected.seed, selectedMinimizerReturnCode: selected.minimizerReturnCode,
          energyUnits: 'kcal/mol', coordinateUnits: 'angstrom',
          scope: 'Fixed seeds 1–4, at most four attempts, 24-heavy-atom cap, 1000 iterations per candidate. Generated candidates may not be unique; force-field energy ranking is sample-relative and establishes no global minimum or population.',
        },
      } });
      return;
    }
    const parsed = OCL.Molecule.fromSmiles(smiles);
    if (!parsed || parsed.getAllAtoms() === 0) throw new Error('OpenChemLib could not parse this SMILES string.');
    if (parsed.getAllAtoms() > MAX_HEAVY_ATOMS) throw new Error(`This input exceeds this page's ${MAX_HEAVY_ATOMS}-heavy-atom limit.`);
    const seed = 1;
    const molecule = new OCL.ConformerGenerator(seed).getOneConformerAsMolecule(parsed);
    if (!molecule) throw new Error('OpenChemLib could not generate a 3D conformer for this molecule.');
    if (molecule.getAllAtoms() > MAX_EXPLICIT_ATOMS) throw new Error(`This input exceeds this page's ${MAX_EXPLICIT_ATOMS}-explicit-atom limit.`);

    const field = new OCL.ForceFieldMMFF94(molecule, forceFieldTable);
    const initialEnergy = field.getTotalEnergy();
    const funcTol = 1e-6, gradTol = 1e-4;
    const convergenceCode = field.minimise({ maxIts: maxIterations, funcTol, gradTol });
    const minimizedEnergy = field.getTotalEnergy();
    if (![initialEnergy, minimizedEnergy].every(Number.isFinite)) throw new Error(`${forceFieldTable} returned a non-finite energy.`);
    if (convergenceCode !== 0) throw new Error(`${forceFieldTable} minimization did not converge (return code ${convergenceCode}). Increase the iteration limit or revise the input.`);

    self.postMessage({ ok: true, result: {
      summary: `OpenChemLib JS 9.26.0 ${forceFieldTable} minimization converged (return code 0) from one adaptive conformer generated with seed ${seed}, using maxIts=${maxIterations}, funcTol=${funcTol} and gradTol=${gradTol}. One starting conformer is minimized; no ensemble ranking or global-minimum search is performed.`,
      metrics: [
        { label: `Initial ${forceFieldTable} total energy`, value: initialEnergy, units: 'kcal/mol' },
        { label: `Minimized ${forceFieldTable} total energy`, value: minimizedEnergy, units: 'kcal/mol' },
        { label: 'Energy change', value: minimizedEnergy - initialEnergy, units: 'kcal/mol' },
        { label: 'Minimizer return code', value: convergenceCode, units: '0 = success' },
        { label: 'Explicit atom count', value: molecule.getAllAtoms(), units: 'atoms' },
      ],
      structure: { format: 'xyz', data: xyzFor(molecule, smiles, forceFieldTable), label: `Minimized ${forceFieldTable} geometry (XYZ)`, units: 'angstrom' },
      provenance: {
        engine: 'OpenChemLib JS', version: '9.26.0', license: 'BSD-3-Clause',
        source: 'https://github.com/cheminfo/openchemlib-js',
        method: `${forceFieldTable} molecular mechanics geometry minimization`,
        forceFieldTable,
        initialGeometry: 'ConformerGenerator.getOneConformerAsMolecule (adaptive-random torsion strategy)', conformerSeed: seed, maxIterations,
        funcTol, gradTol, minimizerReturnCode: convergenceCode,
        energyUnits: 'kcal/mol', coordinateUnits: 'angstrom',
        scope: 'One starting conformer; no ensemble ranking or global-minimum search; not an electronic-structure calculation.',
      },
    } });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
});




