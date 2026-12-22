/** NIST SRM 3452 certificate, equation 1 and Table 1. Values transcribed as published. */
export const nist3452Source = Object.freeze({
  id: 'NIST-SRM-3452', url: 'https://tsapps.nist.gov/srmext/certificates/3452.pdf',
  issue: '2021-02-04', expires: '2030-09-01', locator: 'Equation 1 and Table 1, pages 2–3',
  material: 'p-type boron-doped polycrystalline Si80Ge20',
  certification: 'Conditional on proper handling and storage; nullified by damage, contamination or modification.',
  rights: 'NIST certificate factual transcription, attribution retained; no third-party text or images.',
  scope: 'six-artifact batch mean; caller specimen identity is unverified',
});

// K, certified, Type A, Type B, combined and expanded uncertainty (all µV/K).
const rows = [
  [295,116.25,1.24,1.33,1.82,3.63], [350,128.87,1.34,1.48,1.99,3.99],
  [400,139.88,1.44,1.60,2.16,4.31], [450,150.46,1.55,1.72,2.32,4.63],
  [500,160.59,1.66,1.84,2.48,4.95], [550,170.29,1.77,1.95,2.63,5.26],
  [600,179.54,1.88,2.05,2.78,5.57], [650,188.36,1.99,2.15,2.93,5.86],
  [700,196.74,2.11,2.24,3.08,6.15], [750,204.68,2.22,2.33,3.22,6.44],
  [800,212.18,2.34,2.41,3.36,6.72], [850,219.24,2.46,2.48,3.49,6.99],
  [900,225.87,2.58,2.55,3.63,7.26],
].map(row => Object.freeze(row));

export const nist3452Method = Object.freeze({ minK: 295, maxK: 900, expansionK: 295,
  intercept: 116.246764, linear: 0.2343158, quadratic: -0.00008781594,
  unit: 'uV/K', coverageFactor: 2 });

/** The source permits interpolation within the certificate range. Uncertainty is approximate. */
export function interpolateNistSrm3452(temperatureK: number) {
  if (!Number.isFinite(temperatureK) || temperatureK < 295 || temperatureK > 900) return null;
  const x = temperatureK - 295;
  const nearest = rows.reduce((best, row) => Math.abs(row[0] - temperatureK) < Math.abs(best[0] - temperatureK) ? row : best);
  return { seebeck: 116.246764 + 0.2343158*x - 0.00008781594*x*x, unit: 'uV/K',
    uncertainty: { kind: 'source-nearby-expanded-approximation', coverageFactor: 2, value: nearest[5],
      sourceKnot: { temperatureK: nearest[0], certified: nearest[1], typeA: nearest[2], typeB: nearest[3], combined: nearest[4], expanded: nearest[5] } } };
}
