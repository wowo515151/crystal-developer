import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON, freeze, fail } from '../../imports/src/json.ts';
import type { HashText } from '../../ceramics/src/elastic.ts';
export const alnThermalSHA256 = '793663a4009b05ac2886f5f34be30be6c5fd1a6da86e4b1f6bda40261f5094ba';
export const alnThermalBytes = 1644;
interface Reference { id: string; version: string; source: Record<string,unknown>;
  parameters: { singleCrystalConductivityWPerMK:number; grayMeanFreePathNm:number; alpha:number; beta:number };
  implementationBounds: { grainSizeNm:[number,number]; porosity:[number,number]; temperatureCondition:string };
  examples: { grainSizeNm:number; porosity:number; reportedApproximateModelWPerMK:number; sameStudyMeasuredWPerMK:number }[] }
export async function evaluateAlnNanocrystallineThermal(text:string, raw:unknown, hash:HashText) {
  inspectJson(raw, { maxBytes: 256, maxDepth: 2, maxNodes: 5, maxProperties: 3 });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 3 ||
      !['grainSizeNm','porosity','temperatureCondition'].every(k => Object.hasOwn(raw,k))) fail('alnThermal.request');
  const { grainSizeNm, porosity, temperatureCondition } = raw as { grainSizeNm:number; porosity:number; temperatureCondition:string };
  if (!Number.isFinite(grainSizeNm) || !Number.isFinite(porosity)) fail('alnThermal.request', 'UNSUPPORTED_CAPABILITY');
  if (typeof text !== 'string' || new TextEncoder().encode(text).length !== alnThermalBytes ||
      await hash(text) !== alnThermalSHA256) fail('alnThermal.sourceIdentity');
  const reference = parseJSON(text) as Reference, bounds = reference.implementationBounds;
  if (temperatureCondition !== bounds.temperatureCondition || grainSizeNm < bounds.grainSizeNm[0] ||
      grainSizeNm > bounds.grainSizeNm[1] || porosity < bounds.porosity[0] || porosity > bounds.porosity[1])
    fail('alnThermal.domain', 'UNSUPPORTED_CAPABILITY');
  const p = reference.parameters;
  const denseWPerMK = p.singleCrystalConductivityWPerMK / (1 + p.grayMeanFreePathNm / (p.alpha * grainSizeNm));
  const porousWPerMK = denseWPerMK * (1 - p.beta * porosity);
  if (!Number.isFinite(denseWPerMK) || !Number.isFinite(porousWPerMK) || porousWPerMK <= 0) fail('alnThermal.numeric');
  const example = reference.examples.find(e => e.grainSizeNm === grainSizeNm && e.porosity === porosity);
  return freeze({ kind:'source-bound-aln-nanocrystalline-thermal', grainSizeNm, porosity, temperatureCondition,
    denseWPerMK, porousWPerMK, sameStudyComparison:example ?? null, source:reference.source,
    sourceId:reference.id, sourceVersion:reference.version, sourceSHA256:alnThermalSHA256,
    scope:'gray-model-numerical-screening-envelope', uncertainty:'unknown', specimenIdentity:'unknown',
    strength:'not-predicted', insulation:'not-predicted', scientificAdmission:false, experimentalValidation:false });
}
