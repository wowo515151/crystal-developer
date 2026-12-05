const SOURCE_COMMIT = 'c82e243ed7324d488d46ab55031cff3575680d55';
const CORE_IMPORT_ORDER = Object.freeze([
  'basis.js', 'basis631.js', 'linalg.js', 'integrals.js', 'eri.js', 'scf.js',
  'uhf.js', 'props.js', 'fci2.js', 'engine.js', 'optimize.js', 'vib.js',
]);
const RUNTIME_ROOT = new URL(`../../../assets/solvers/qft-${SOURCE_COMMIT}/`, self.location.href);
const ELEMENTS = Object.freeze({ H: 1, C: 6, N: 7, O: 8 });
self.App = self.App || {};
importScripts(...CORE_IMPORT_ORDER.map(file => new URL(`js/${file}`, RUNTIME_ROOT).href));

function validateRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Worker request must be a JSON object.');
  const allowed = new Set(['xyzText', 'charge', 'multiplicity', 'basis']);
  const keys = Object.keys(value);
  if (keys.length !== 4 || keys.some(key => !allowed.has(key))) throw new TypeError('Worker request must contain exactly xyzText, charge, multiplicity, and basis.');
  if (value.charge !== 0 || value.multiplicity !== 1 || value.basis !== 'STO-3G') throw new RangeError('This worker accepts neutral singlet RHF/STO-3G only.');
  if (typeof value.xyzText !== 'string' || value.xyzText.length > 2048) throw new TypeError('XYZ input is missing or exceeds its size limit.');
  const lines = value.xyzText.replace(/\r\n?/gu, '\n').trim().split('\n');
  const atomCount = Number(lines[0]?.trim());
  if (!Number.isSafeInteger(atomCount) || atomCount < 1 || atomCount > 8 || lines.length !== atomCount + 2) throw new RangeError('XYZ atom count must be between 1 and 8.');
  const atoms = lines.slice(2).map((line, index) => {
    const columns = line.trim().split(/\s+/u);
    const atomicNumber = ELEMENTS[columns[0]];
    if (columns.length !== 4 || !atomicNumber) throw new TypeError(`Unsupported element or XYZ row at atom ${index + 1}.`);
    const position = columns.slice(1).map(Number);
    if (!position.every(Number.isFinite) || position.some(coordinate => Math.abs(coordinate) > 10)) throw new RangeError('Coordinates must be finite and within ±10 Å.');
    return { element: columns[0], atomicNumber, position };
  });
  const electronCount = atoms.reduce((sum, atom) => sum + atom.atomicNumber, 0);
  if (electronCount < 2 || electronCount % 2 !== 0) throw new RangeError('Neutral singlet RHF requires an even electron count.');
  for (let left = 0; left < atoms.length; left++) for (let right = left + 1; right < atoms.length; right++) {
    const distance = Math.hypot(...atoms[left].position.map((coordinate, axis) => coordinate - atoms[right].position[axis]));
    if (distance < 0.4 || distance > 8) throw new RangeError('Every pair of atoms must be separated by 0.4–8 Å.');
  }
  const comment = lines[1].trim().slice(0, 120) || 'QFT RHF/STO-3G supplied single-point geometry';
  return { xyzText: [String(atomCount), comment, ...atoms.map(atom => `${atom.element} ${atom.position.map(value => value.toFixed(6)).join(' ')}`)].join('\n'), atomCount, electronCount };
}

function finiteScfField(scf, name) {
  const value = scf?.[name];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`RHF result field scf.${name} is missing or non-finite.`);
  return value;
}

self.addEventListener('message', async event => {
  const message = event.data;
  if (!message || message.type !== 'run' || !Number.isSafeInteger(message.id)) return;
  let phase = 'input-validation';
  try {
    const request = validateRequest(message.request);
    phase = 'engine-availability';
    if (typeof self.App?.engine?.compute !== 'function') throw new Error('Pinned App.engine.compute is unavailable.');
    let progressCallbacks = 0;
    phase = 'restricted-hartree-fock';
    const computed = await self.App.engine.compute(request.xyzText, 0, 1, 'STO-3G', () => { progressCallbacks = Math.min(progressCallbacks + 1, 1000); });
    phase = 'result-validation';
    const scf = computed?.scf;
    if (!scf || typeof scf !== 'object') throw new Error('Engine result did not contain an SCF object.');
    if (scf.converged !== true) throw new Error('RHF/STO-3G SCF did not converge.');
    if (!Number.isSafeInteger(scf.iterations) || scf.iterations < 1) throw new Error('RHF result iteration count is invalid.');
    const total = finiteScfField(scf, 'E');
    const electronic = finiteScfField(scf, 'Eelec');
    const nuclear = finiteScfField(scf, 'Enuc');
    if (Math.abs(total - (electronic + nuclear)) > 1e-8) throw new Error('RHF total energy does not equal electronic plus nuclear energy within 1e-8 Eh.');
    if (scf.nelec !== request.electronCount || scf.nocc !== request.electronCount / 2) throw new Error('RHF electron or occupied-orbital count disagrees with the validated neutral singlet input.');
    if (computed.mult !== 1 || computed.basisName !== 'STO-3G') throw new Error('Engine returned a different spin multiplicity or basis.');
    if (!Number.isSafeInteger(scf.nb) || scf.nb < 1) throw new Error('RHF basis-function count is invalid.');
    const result = {
      summary: `Restricted Hartree–Fock (RHF)/STO-3G converged in ${scf.iterations} SCF iterations. Reported energies are RHF single-point values at the supplied XYZ geometry; no geometry optimization was run. Additional engine outputs are not included or validated.`,
      metrics: [
        { label: 'RHF total energy (electronic + nuclear)', value: total, units: 'Eh' },
        { label: 'Electronic energy', value: electronic, units: 'Eh' },
        { label: 'Nuclear repulsion energy', value: nuclear, units: 'Eh' },
        { label: 'SCF iterations', value: scf.iterations, units: 'iterations' },
        { label: 'RHF convergence', value: 1, units: '1 = converged' },
        { label: 'Electron count', value: scf.nelec, units: 'electrons' },
        { label: 'Basis functions', value: scf.nb, units: 'functions' },
        { label: 'Progress callbacks', value: progressCallbacks, units: 'callbacks' },
      ],
      structure: { format: 'xyz', data: request.xyzText, label: 'Supplied input geometry (RHF single-point; not optimized)', units: 'angstrom' },
      provenance: {
        engine: 'Molecules through the lens of quantum field theory', sourceCommit: SOURCE_COMMIT, license: 'MIT',
        sourceRepository: 'https://github.com/W1neSkin/quantum-field-molecules', sourceApplication: 'https://w1neskin.github.io/quantum-field-molecules/',
        method: 'Restricted Hartree-Fock single-point calculation', basis: 'STO-3G', energyUnits: 'Eh', coordinateUnits: 'angstrom',
        charge: 0, multiplicity: 1, atomCount: request.atomCount, electronCount: request.electronCount,
        converged: true, iterations: scf.iterations, totalEnergyField: 'scf.E', electronicEnergyField: 'scf.Eelec', nuclearRepulsionField: 'scf.Enuc',
        decompositionResidualHartree: total - (electronic + nuclear), geometryOptimization: false, fciOutputReported: false,
      },
    };
    self.postMessage({ type: 'result', id: message.id, result });
  } catch (error) {
    const name = ['Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(error?.name) ? error.name : 'UnclassifiedError';
    const detail = String(error?.message || 'The QFT RHF worker failed.').replace(/[^A-Za-z0-9 _.,:;()/-]/gu, '?').slice(0, 240);
    self.postMessage({ type: 'error', id: message.id, phase, name, message: detail });
  }
});
