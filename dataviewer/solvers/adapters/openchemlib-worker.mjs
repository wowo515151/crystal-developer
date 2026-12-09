import * as OCL from '../../../assets/solvers/openchemlib.js';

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
    const forceFieldTable = event.data?.forceFieldTable === undefined ? 'MMFF94' : event.data.forceFieldTable;
    if (!FORCE_FIELD_TABLES.includes(forceFieldTable)) {
      throw new TypeError('forceFieldTable must be "MMFF94", "MMFF94s", or "MMFF94s+"; omit it to use MMFF94.');
    }
    await initialize();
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
