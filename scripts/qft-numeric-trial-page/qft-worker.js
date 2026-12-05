/* QFT_CORE_IMPORTS */

const MAX_XYZ = 2048;
function validateRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Request must be a JSON object.');
  const allowed = new Set(['xyzText', 'charge', 'multiplicity', 'basis']);
  if (Object.keys(value).some(key => !allowed.has(key)) || Object.keys(value).length !== 4) throw new TypeError('Request must contain only xyzText, charge, multiplicity, and basis.');
  if (value.charge !== 0 || value.multiplicity !== 1 || value.basis !== 'STO-3G') throw new TypeError('This trial accepts neutral singlet H2 with STO-3G only.');
  if (typeof value.xyzText !== 'string' || value.xyzText.length > MAX_XYZ) throw new TypeError('XYZ input must be a bounded string.');
  const lines = value.xyzText.replace(/\r\n?/gu, '\n').trim().split('\n');
  if (lines.length !== 4 || lines[0].trim() !== '2') throw new TypeError('XYZ input must contain exactly two hydrogen atoms.');
  const atoms = lines.slice(2).map(line => {
    const columns = line.trim().split(/\s+/u);
    if (columns.length !== 4 || columns[0] !== 'H') throw new TypeError('Only H2 coordinates are accepted.');
    const xyz = columns.slice(1).map(Number);
    if (!xyz.every(Number.isFinite) || xyz.some(number => Math.abs(number) > 5)) throw new TypeError('Coordinates must be finite and bounded.');
    return xyz;
  });
  const distance = Math.hypot(...atoms[0].map((number, index) => number - atoms[1][index]));
  if (distance < 0.5 || distance > 1.5) throw new TypeError('H–H distance must be between 0.5 Å and 1.5 Å.');
  return { xyzText: `${lines[0].trim()}\n${lines[1].slice(0, 120)}\n${lines[2].trim()}\n${lines[3].trim()}`, charge: 0, multiplicity: 1, basis: 'STO-3G', distanceAngstrom: distance };
}
function plainScalar(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return value.slice(0, 100);
  return undefined;
}
function scalarFields(value, prefix, limit = 64) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const fields = [];
  for (const key of Object.keys(value).slice(0, limit)) {
    if (!/^[A-Za-z_$][\w$.-]{0,63}$/u.test(key)) continue;
    const scalar = plainScalar(value[key]);
    if (scalar !== undefined) fields.push({ path: `${prefix}.${key}`, value: scalar, valueType: typeof scalar });
  }
  return fields;
}
function atomSummary(value) {
  if (!Array.isArray(value)) return { type: value === null ? 'null' : typeof value, count: null, records: [] };
  const records = value.slice(0, 4).map((atom, index) => {
    if (!atom || typeof atom !== 'object' || Array.isArray(atom)) return { index, value: plainScalar(atom) ?? null };
    const fields = {};
    for (const key of Object.keys(atom).slice(0, 16)) {
      if (!/^[A-Za-z_$][\w$.-]{0,63}$/u.test(key)) continue;
      const item = plainScalar(atom[key]);
      if (item !== undefined) fields[key] = item;
      else if (Array.isArray(atom[key]) && atom[key].length <= 8 && atom[key].every(part => plainScalar(part) !== undefined)) fields[key] = atom[key].map(plainScalar);
    }
    return { index, fields };
  });
  return { type: 'array', count: value.length, records };
}
function enumerableKeys(value) {
  if (!value || typeof value !== 'object') return [];
  return Object.keys(value).filter(key => /^[A-Za-z_$][\w$.-]{0,63}$/u.test(key)).slice(0, 64);
}

self.onmessage = async event => {
  const message = event.data;
  if (!message || message.type !== 'run' || !Number.isSafeInteger(message.id)) return;
  let phase = 'input-validation';
  try {
    const request = validateRequest(message.request);
    phase = 'engine-availability';
    const engine = self.App?.engine;
    if (!engine || typeof engine.compute !== 'function') throw new Error('Pinned engine did not expose App.engine.compute.');
    let progressCount = 0;
    phase = 'engine-compute';
    const raw = await engine.compute(request.xyzText, request.charge, request.multiplicity, request.basis, () => {
      progressCount++;
      if (progressCount <= 100) self.postMessage({ type: 'progress', id: message.id, count: progressCount });
    });
    phase = 'result-normalization';
    if (!raw || typeof raw !== 'object') throw new Error('The engine returned no result object.');
    const scf = raw.scf && typeof raw.scf === 'object' ? raw.scf : null;
    if (!scf) throw new Error('The engine result did not contain an SCF result object.');
    const scfValues = scalarFields(scf, 'scf');
    const reference = { distanceAngstrom: 0.735, rhfSto3gTotalEnergyHartree: -1.116998996754004, toleranceHartree: 2e-5 };
    const matchesReferenceGeometry = Math.abs(request.distanceAngstrom - reference.distanceAngstrom) <= 1e-10;
    const referenceMatches = matchesReferenceGeometry ? scfValues.filter(item => typeof item.value === 'number' && Math.abs(item.value - reference.rhfSto3gTotalEnergyHartree) <= reference.toleranceHartree) : [];
    const identifiedTotalEnergy = referenceMatches.length === 1
      ? { path: referenceMatches[0].path, value: referenceMatches[0].value, units: 'Eh', identification: 'unique field matching the independent RHF/STO-3G H2 total-energy reference within tolerance' }
      : null;
    const result = {
      method: 'App.engine.compute (RHF path exposed by pinned App.scf)',
      model: 'STO-3G neutral singlet H2 single-point calculation',
      charge: 0,
      multiplicity: 1,
      inputDistanceAngstrom: request.distanceAngstrom,
      inputGeometry: request.xyzText,
      progressCallbacks: progressCount,
      resultKeys: enumerableKeys(raw),
      scfKeys: enumerableKeys(scf),
      scfScalars: scfValues,
      resultScalars: scalarFields(raw, 'result'),
      atomData: atomSummary(raw.atoms),
      propsKeys: enumerableKeys(raw.props),
      identifiedTotalEnergy: identifiedTotalEnergy ? { ...identifiedTotalEnergy, quantity: 'RHF total energy including nuclear repulsion; distinct from an FCI energy' } : null,
      referenceCase: { applicable: matchesReferenceGeometry, ...reference, matchedFieldCount: referenceMatches.length },
      energyInterpretation: identifiedTotalEnergy ? identifiedTotalEnergy.identification : 'Typed SCF numeric fields are preserved by exact source path; RHF total-energy field is not yet identified.',
    };
    self.postMessage({ type: 'result', id: message.id, result });
  } catch (error) {
    const name = ['Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(error?.name) ? error.name : 'UnclassifiedError';
    const messageText = String(error?.message || 'No error message supplied').replace(/[^A-Za-z0-9 _.,:;()/-]/gu, '?').slice(0, 180);
    self.postMessage({ type: 'error', id: message.id, phase, name, message: messageText,
      category: phase === 'input-validation' ? 'INVALID_INPUT' : 'ENGINE_OR_RESULT_ERROR' });
  }
};
