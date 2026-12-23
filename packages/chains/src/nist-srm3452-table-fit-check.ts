import { compareNist3452Reference, nist3452SourceSHA256 } from './nist-srm3452-service.ts';
import { compareNist3452Calibration } from './nist-srm3452-calibration-service.ts';
import { sha256Text } from './sha256.ts';

// Half the table's 0.01 uV/K last digit, plus worst-case printed coefficient
// rounding at x=605 K: 0.5e-6 + 605*0.5e-7 + 605^2*0.5e-11.
// Round that bound upward to 0.00504 uV/K. This is not a physical uncertainty.
export const nist3452PrintedConsistencyTolerance = 0.00504;

/** Compare the two retained transcriptions of the same certificate at exact knots. */
export async function checkNist3452TableFitConsistency(text: string, signal?: AbortSignal) {
  const fail = (code: string): never => { throw Object.assign(Error('Certificate consistency check unavailable.'), {code}); };
  if (signal?.aborted) fail('CANCELLED');
  if (typeof text !== 'string' || text.length > 4096 || await sha256Text(text) !== nist3452SourceSHA256) fail('DATA_CORRUPT');
  const table = JSON.parse(text) as {rows:string[][]};
  if (!Array.isArray(table.rows) || table.rows.length !== 13) fail('DATA_CORRUPT');
  const rows = [];
  for (const row of table.rows) {
    if (signal?.aborted) fail('CANCELLED');
    const temperatureK = Number(row[0]), certified = Number(row[1]);
    const input = {materialId:'NIST-SRM-3452' as const, temperatureK, observedMicroVPerK:certified, expandedUncertainty:null};
    const exact = await compareNist3452Reference(text, input, signal);
    const fit = await compareNist3452Calibration(input, signal);
    if (exact.status !== 'compared' || fit.status !== 'compared') throw Object.assign(Error('Invalid certificate knot.'), {code:'DATA_CORRUPT'});
    const knot = fit.reference.uncertainty.sourceKnot;
    const sameTable = knot.temperatureK === exact.reference.temperatureK && knot.certified === exact.reference.certified &&
      knot.typeA === exact.reference.typeA && knot.typeB === exact.reference.typeB &&
      knot.combined === exact.reference.combined && knot.expanded === exact.reference.expanded;
    const difference = Math.abs(fit.reference.seebeck - exact.reference.certified);
    rows.push({temperatureK, certified:exact.reference, fittedMicroVPerK:fit.reference.seebeck,
      differenceMicroVPerK:difference, sameTable, withinPrintedRounding:sameTable && difference <= nist3452PrintedConsistencyTolerance});
  }
  if (signal?.aborted) fail('CANCELLED');
  return {sourceSHA256:nist3452SourceSHA256, scope:'same-certificate-software-consistency' as const,
    toleranceMicroVPerK:nist3452PrintedConsistencyTolerance, rows,
    consistent:rows.every(row => row.withinPrintedRounding), independentValidation:false as const,
    scientificAdmission:false as const, specimenIdentity:'unverified' as const};
}
