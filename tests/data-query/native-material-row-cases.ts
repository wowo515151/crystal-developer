import { validateNativeMaterialRow } from '../../packages/data/src/native-material-row.ts';
import { densityFixture } from '../properties/cases.ts';

/** Independent malformed-input checks for the native v1 row guard. */
export function runNativeMaterialRowCases(observe: (name: string) => void): void {
  const row = { id: 'fixture:row', subject: { kind: 'specimen', id: 'fixture:row' },
    phaseId: 'fixture:phase', compositionId: 'fixture:composition', formulaLabel: 'synthetic',
    form: { status: 'known', value: 'powder' }, properties: { zt: { status: 'unknown', reasons: ['missing'] },
      conditions: { temperature: { value: 500, unit: 'K' } }, observationIds: ['fixture:observation'] },
    inputHash: 'a'.repeat(64), catalogHash: 'b'.repeat(64), provenance: densityFixture().provenance };
  const check = (name: string, condition: boolean) => { if (!condition) throw new Error(name); observe(name); };
  check('native-row-valid', validateNativeMaterialRow(row));
  const bad: [string, unknown][] = [
    ['required', { ...row, id: undefined }], ['identifier', { ...row, id: 'bad/id' }],
    ['subject-kind', { ...row, subject: { ...row.subject, kind: 'composition' } }],
    ['subject-extra', { ...row, subject: { ...row.subject, extra: true } }],
    ['row-extra', { ...row, extra: true }], ['form-status', { ...row, form: { status: 'missing', reasons: ['x'] } }],
    ['form-extra', { ...row, form: { ...row.form, extra: true } }],
    ['number-status', { ...row, properties: { ...row.properties, zt: { status: 'known', value: null } } }],
    ['number-reasons', { ...row, properties: { ...row.properties, zt: { status: 'unknown', reasons: [] } } }],
    ['summary-extra', { ...row, properties: { ...row.properties, extra: true } }],
    ['condition-unit', { ...row, properties: { ...row.properties, conditions: { temperature: { value: 500, unit: 'Celsius' } } } }],
    ['condition-extra', { ...row, properties: { ...row.properties, conditions: { extra: true } } }],
    ['observation-id', { ...row, properties: { ...row.properties, observationIds: ['bad/id'] } }],
    ['hash-shape', { ...row, inputHash: 'A'.repeat(64) }], ['hash-length', { ...row, catalogHash: 'b'.repeat(63) }],
    ['provenance', { ...row, provenance: { ...row.provenance, review: 'invented' } }],
    ['oversize', { ...row, formulaLabel: 'x'.repeat(257) }],
    ['prototype', Object.assign(Object.create({ inherited: true }), row)],
  ];
  for (const [name, value] of bad) check('native-row-reject-' + name, !validateNativeMaterialRow(value));
  let reads = 0;
  const accessor = Object.defineProperty({ ...row }, 'id', { enumerable: true, get() { reads++; return 'fixture:row'; } });
  check('native-row-accessor-not-read', !validateNativeMaterialRow(accessor) && reads === 0);
}
