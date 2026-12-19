import { inspectNistSeebeckKnot } from './nist-srm3451-reference.ts';

// Separate calibration method. The documentary schema and its bindings are unchanged.
const temperatures = ["10.09","12.58","15.1","17.6","20.09","25.1","30.11","40.14","50.16","60.25","70.29","80.33","100.34","120.37","140.38","160.4","180.41","200.43","220.49","240.52","260.52","280.71","300.73","310.74","320.74","330.87","340.84","350.81","360.76","370.9","381.04","391"] as const;
const coefficients = Object.freeze({ A: 295, SA: -230.03, a: -2.2040e-1, b: 3.9706e-3, c: 7.2922e-6, d: -1.0864e-9 });
export const nistSrm3451CalibrationMethod = Object.freeze({
  id: 'nist-srm3451-certificate-fit', version: 1, certificateIssue: '2021-03-17',
  source: 'https://tsapps.nist.gov/srmext/certificates/3451.pdf',
  pdfSHA256: 'eea5776af218cd2c95aeffcf3bb3c865fbd5e5c86604428ad16eaa7cf0a2ffbf',
  identity: 'SRM 3451 certified batch mean', minK: 10.09, maxK: 390,
  certificateExpiration: '2031-09-01',
  certificationCondition: 'Valid within stated uncertainty when handled and stored as instructed; damage, contamination or modification nullifies certification.',
  certificationScope: 'The certificate does not certify the caller’s individual specimen or instrument.',
  individualSpecimenId: null, direction: null, tensorConvention: null,
  scope: 'certificate-calibration-interpolation-only',
  formula: 'SA + a*(T-A) + b*(T-A)^2 + c*(T-A)^3 + d*(T-A)^4',
  sourceReportedR2: '0.99994649'
});

/** The certificate fit applies only within the nominal and tabulated overlap. */
export function interpolateNistSrm3451(input: { value: number; unit: 'K' }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2
    || !Object.hasOwn(input, 'value') || !Object.hasOwn(input, 'unit') || input.unit !== 'K'
    || typeof input.value !== 'number' || !Number.isFinite(input.value)) {
    throw new TypeError('A finite temperature in K is required.');
  }
  const temperatureK = input.value;
  if (temperatureK < nistSrm3451CalibrationMethod.minK || temperatureK > nistSrm3451CalibrationMethod.maxK) {
    throw new RangeError('Temperature is outside the certificate calibration overlap.');
  }
  const { A, SA, a, b, c, d } = coefficients;
  const x = temperatureK - A;
  const seebeck = SA + x * (a + x * (b + x * (c + x * d)));
  // Ascending knots make an exact distance tie resolve to the lower temperature.
  let nearest = temperatures[0] as string;
  for (const candidate of temperatures) {
    if (temperatureK > (Number(candidate) + Number(nearest)) / 2) nearest = candidate;
  }
  const knot = inspectNistSeebeckKnot(nearest);
  if (knot.status !== 'known') throw new Error('Certificate knot unavailable.');
  return { method: { ...nistSrm3451CalibrationMethod }, temperatureK, seebeck, unit: 'uV/K' as const,
    uncertainty: { kind: 'source-nearby-expanded-approximation' as const, value: knot.expanded, unit: 'uV/K' as const,
      coverageFactor: 2, sourceTemperatureK: knot.temperatureK, tiePolicy: 'lower-temperature' as const,
      sourceKnot: knot },
    caveats: [...knot.caveats], interpretation: 'Source fit and nearby uncertainty approximation; no fitted-error distribution or independent validation.' };
}

