const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
};

const SOURCE_SNAPSHOT_SHA256 = '803889019ad135f126abc434004419fb821454e8d5f31643382ae2b3f4012e26';
const snapshotJson = `{"schemaVersion":1,"source":{"title":"Anisotropic Effects on the Thermoelectric Properties of Highly Oriented Electrodeposited Bi2Te3 Films","authors":"Cristina V. Manzano et al.","journal":"Scientific Reports","volume":6,"articleNumber":"19129","year":2016,"doi":"10.1038/srep19129","url":"https://www.nature.com/articles/srep19129","license":"CC BY 4.0","licenseURL":"https://creativecommons.org/licenses/by/4.0/","copyrightNotice":"© 2016 Macmillan Publishers Limited; article license stated as CC BY 4.0","attributionNotice":"Adapted factual reference from Manzano et al.; changes include exact native unit normalization and conditional nominal arithmetic. The authors do not endorse this project."},"point":{"material":"Highly oriented [110] electrodeposited Bi2Te3 film class","temperature":{"value":300,"unit":"K"},"direction":"out-of-plane, perpendicular to substrate","seebeck":{"literal":"approximately −50 ± 5 μV/K","value":-50,"uncertainty":5,"unit":"uV/K","method":"Seebeck microprobe directional estimate; potentially mixed transport","locator":"printed pp. 4–6"},"conductivity":{"literal":"(3.2 ± 0.4) × 10−1 (μΩ·m)−1","value":0.32,"uncertainty":0.04,"unit":"(μΩ·m)−1","method":"four-probe out-of-plane measurement with contact/spreading finite-element correction","locator":"printed pp. 4–6"},"thermal":{"literal":"2.3 ± 0.2 W/m·K","value":2.3,"uncertainty":0.2,"unit":"W/(m*K)","method":"photoacoustic experimental effective unsplit thermal conductivity","boundaryInterpretation":"Conditional zero-applied-current inference from optical heating/acoustic detection; not the authors' open-circuit wording","locator":"printed pp. 4–6"},"reportedZT":{"literal":"(10.4 ± 2.6) × 10−2 at 300 K","value":0.104,"uncertainty":0.026,"unit":"1","status":"authors' calculated result, not a measurement of ZT","locator":"printed pp. 4–6"},"reportedPF":{"literal":"800 ± 189 μW/m·K² at room temperature","scope":"room-temperature context only; not treated as an independent 300 K validation"}},"limits":{"identity":"Source-local film-class association only; no unique physical film/coupon claim.","thermal":"Source calls this thermal conductivity without an electronic/lattice split; accepted as effective total for its reported ZT under this reviewed scope.","uncertainty":"Reported input uncertainties retained in original units and normalized native provenance. No new PF/ZT uncertainty propagation or independence assumption.","carrier":"Negative Seebeck indicates n-type behavior; carrier concentration and named doping model remain unknown.","range":"One 300 K point only; no operating range or device-efficiency claim."}}`;

export const teBi2Te3SourceSnapshot = deepFreeze(JSON.parse(snapshotJson));
export const teBi2Te3SourceSnapshotJson = snapshotJson;
export const teBi2Te3SourceSnapshotSha256 = SOURCE_SNAPSHOT_SHA256;

const identity = {
  source: { id: '10.1038/srep19129', version: 'manzano-2016-curated-facts-v1', sha256: SOURCE_SNAPSHOT_SHA256, origin: 'declared-source' },
  paperId: '10.1038/srep19129',
  specimenId: 'source-local:10.1038/srep19129:Bi2Te3:300K:out-of-plane:[110]-film-class',
};
const context = {
  direction: 'out-of-plane, perpendicular to substrate',
  tensorConvention: 'direction-resolved longitudinal scalar; source reports out-of-plane transport; no tensor inversion or isotropy',
  carrierType: 'n', carrierConcentration: null, dopingModel: null,
  form: 'highly oriented electrodeposited Bi2Te3 thin-film class',
  measurementBasis: 'source-local-out-of-plane-[110]-film-class-association:10.1038/srep19129:300K',
};
const measured = { kind: 'measured', tauSeconds: null, modelId: null };
const thermalMethod = { id: 'manzano-2016-photoacoustic-out-of-plane-effective-kappa', version: 'doi:10.1038/srep19129; PA optical/acoustic multilayer method; effective unsplit conductivity; conditional zero-applied-current inference' };

export const teBi2Te3CurveInputs = deepFreeze([
  {
    schemaVersion: 1, id: '10.1038-srep19129-Bi2Te3-out-of-plane-S', quantity: 'seebeck', unit: 'uV/K', temperatureUnit: 'K',
    identity, context,
    method: { id: 'manzano-2016-seebeck-microprobe-out-of-plane', version: 'doi:10.1038/srep19129; commercial Seebeck microprobe; directional estimate; source cautions possible mixed-direction transport' },
    relaxation: measured, electricalBoundary: null, interpolation: 'none',
    uncertainty: { kind: 'reported', minus: 5, plus: 5, unit: 'uV/K' },
    samples: [{ temperature: 300, value: -50 }],
  },
  {
    schemaVersion: 1, id: '10.1038-srep19129-Bi2Te3-out-of-plane-sigma', quantity: 'conductivity', unit: '(μΩ·m)−1', temperatureUnit: 'K',
    identity, context,
    method: { id: 'manzano-2016-four-probe-out-of-plane-conductivity', version: 'doi:10.1038/srep19129; four-probe station; 3D finite-element correction for contact resistance and current spreading; no solver executed here' },
    relaxation: measured, electricalBoundary: null, interpolation: 'none',
    uncertainty: { kind: 'reported', minus: 0.04, plus: 0.04, unit: '(μΩ·m)−1' },
    samples: [{ temperature: 300, value: 0.32 }],
  },
  {
    schemaVersion: 1, id: '10.1038-srep19129-Bi2Te3-out-of-plane-kappa-total', quantity: 'kappa-total', unit: 'W/(m*K)', temperatureUnit: 'K',
    identity, context, method: thermalMethod,
    relaxation: measured, electricalBoundary: 'open-circuit', interpolation: 'none',
    uncertainty: { kind: 'reported', minus: 0.2, plus: 0.2, unit: 'W/(m*K)' },
    samples: [{ temperature: 300, value: 2.3 }],
  },
]);
