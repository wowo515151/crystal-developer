import * as OCL from '../../../assets/solvers/openchemlib.js';
import { runOpenChemLibSingle, openChemLibXyz as xyzFor } from './openchemlib-single.mjs';
import { runOpenChemLibEnsemble, statusCodeMeaning, validateEnsembleCount } from './openchemlib-ensemble-core.mjs';

const FORCE_FIELD_TABLES = Object.freeze(['MMFF94', 'MMFF94s', 'MMFF94s+']);
let resourcesReady;

async function initialize() {
  if (!resourcesReady) {
    const resourcesUrl = new URL('../../../assets/solvers/resources.json', import.meta.url).href;
    resourcesReady = OCL.Resources.registerFromUrl(resourcesUrl);
  }
  await resourcesReady;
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
    self.postMessage({ ok: true, result: runOpenChemLibSingle(OCL, { smiles, maxIterations, forceFieldTable }) });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
});




