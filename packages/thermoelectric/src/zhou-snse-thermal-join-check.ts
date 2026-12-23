import { zhouSnSeSourceSnapshot, zhouSnSeSourceSnapshotJson, zhouSnSeSourceSnapshotSha256 } from '../../data/src/te-zhou-snse-reference.mjs';
import { sha256Text } from '../../chains/src/sha256.ts';

const reviewedSHA256 = '4dbbb1e2f9157bc793c49dbd0af265427e67f03c0dc2d89651974892db3449f3';

/** Explain the retained thermal exclusion without admitting a new transport curve. */
export async function inspectZhouSnSeThermalJoin() {
  if (zhouSnSeSourceSnapshotSha256 !== reviewedSHA256 || await sha256Text(zhouSnSeSourceSnapshotJson) !== reviewedSHA256)
    throw Object.assign(Error('Retained source identity mismatch.'), {code:'DATA_CORRUPT'});
  const {electrical, thermalObservation:thermal, source} = zhouSnSeSourceSnapshot;
  const temperatures = (cells: {temperatureText:string}[]) => new Set(cells.map(cell => Number(cell.temperatureText)));
  const seebeck = temperatures(electrical.seebeck.cells), conductivity = temperatures(electrical.conductivity.cells);
  const thermalTemperatures = temperatures(thermal.cells);
  const exactCommonTemperatures = [...seebeck].filter(t => conductivity.has(t) && thermalTemperatures.has(t));
  const conditions = {
    sourceClass:electrical.class === thermal.class ? 'same-declared-class' : 'different-declared-class',
    physicalSpecimen:'not-established',
    thermalBoundary:thermal.boundary === null ? 'unknown' : 'declared',
    temperature:'exact-common-knots-' + exactCommonTemperatures.length,
  };
  const reasons = ['PHYSICAL_SPECIMEN_JOIN_NOT_ESTABLISHED', 'THERMAL_BOUNDARY_NOT_ESTABLISHED'];
  if (!exactCommonTemperatures.length) reasons.push('NO_COMMON_EXACT_TEMPERATURE');
  return Object.freeze({sourceSHA256:reviewedSHA256, doi:source.doi, license:source.license,
    conditions:Object.freeze(conditions), exactCommonTemperatureCount:exactCommonTemperatures.length,
    status:'abstained' as const, reasons:Object.freeze(reasons), zt:null, scientificAdmission:false as const});
}
