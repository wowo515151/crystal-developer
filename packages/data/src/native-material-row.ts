import type { MaterialRow } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { validateOwnedProvenance } from '../../projects/src/owned-project-contracts.ts';

const units = new Set(['angstrom','m','nm','um','cm','kg','g','mol','mmol','K','degC','delta_K','delta_degC',
  'Pa','kPa','MPa','GPa','kg/m3','g/cm3','J','eV','J/atom','eV/atom','S/m','S/cm','V/K','uV/K','W/(m*K)',
  'Hz','kHz','1/m3','1/cm3','1/m','1/cm','1']);
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const shape = (v: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) =>
  required.every(k => Object.hasOwn(v, k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k));
const text = (v: unknown, max: number): v is string => {
  if (typeof v !== 'string' || !v.length || v.length > max * 2) return false;
  return [...v].length <= max;
};
const id = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(v);
const hash = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const reasons = (v: unknown, max: number) => Array.isArray(v) && v.length >= 1 && v.length <= 64 && v.every(x => text(x, max));
function unknownString(v: unknown): boolean {
  return object(v) && (v.status === 'known' ? shape(v, ['status','value']) && text(v.value,256)
    : v.status === 'unknown' && shape(v, ['status','reasons']) && reasons(v.reasons,2048));
}
function unknownNumber(v: unknown): boolean {
  return object(v) && (v.status === 'known' ? shape(v, ['status','value']) && typeof v.value === 'number' && Number.isFinite(v.value)
    : ['missing','unknown','inapplicable'].includes(v.status as string) && shape(v, ['status','reasons']) && reasons(v.reasons,512));
}
function quantity(v: unknown): boolean {
  return object(v) && shape(v, ['value','unit'], ['basis']) && typeof v.value === 'number' && Number.isFinite(v.value)
    && typeof v.unit === 'string' && units.has(v.unit) && (!Object.hasOwn(v,'basis') || text(v.basis,256));
}
function conditions(v: unknown): boolean {
  if (!object(v)) return false;
  const quantities = ['temperature','pressure','frequency','carrierConcentration','strain'];
  const labels = ['direction','tensorConvention','doping','carrierType','form','measurementMethod','contribution','electricalBoundary'];
  return shape(v, [], [...quantities,...labels]) && Object.entries(v).every(([k,x]) =>
    quantities.includes(k) ? quantity(x) : text(x,256));
}
function summary(v: unknown): boolean {
  return object(v) && shape(v, ['zt','conditions','observationIds']) && unknownNumber(v.zt) && conditions(v.conditions)
    && Array.isArray(v.observationIds) && v.observationIds.length <= 128 && v.observationIds.every(id);
}
/** Native bounded validation of the v1 MaterialRow shape. This does not establish scientific truth. */
export function validateNativeMaterialRow(v: unknown): v is MaterialRow {
  try {
    inspectJson(v, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
    return object(v) && shape(v, ['id','subject','phaseId','compositionId','formulaLabel','form','properties','inputHash','catalogHash','provenance'], ['specimenId','structureId'])
      && id(v.id) && object(v.subject) && shape(v.subject, ['kind','id']) && ['phase','structure','specimen'].includes(v.subject.kind as string)
      && id(v.subject.id) && id(v.phaseId) && id(v.compositionId) && text(v.formulaLabel,256) && unknownString(v.form)
      && (!Object.hasOwn(v,'specimenId') || id(v.specimenId)) && (!Object.hasOwn(v,'structureId') || id(v.structureId))
      && summary(v.properties) && hash(v.inputHash) && hash(v.catalogHash) && validateOwnedProvenance(v.provenance);
  } catch { return false; }
}
