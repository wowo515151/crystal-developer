import type { Composition, Phase, Provenance, SourceRef } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { normalizeComposition } from '../../core/src/composition.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import { validatePropertyRecord, type PropertyRecord } from '../../core/src/properties.ts';
import type { LiteratureContracts } from './literature-reference.ts';
import adoptedPins from '../../../reference-pipeline/adopted-pins.json' with { type: 'json' };
import facts from '../../../reference-pipeline/facts.json' with { type: 'json' };

export class PropertyReferenceError extends Error {
  readonly code = 'DATA_CORRUPT';
  constructor() { super('Reviewed property reference binding failed'); this.name = 'PropertyReferenceError'; }
}

type ReportedMeltingFact = Extract<(typeof facts.records)[number], { reported: object }>;

export interface NativePropertyReference {
  readonly schema: 1;
  readonly id: string;
  readonly kind: 'source-qualified-historical-property';
  readonly source: SourceRef;
  readonly factsSHA256: string;
  readonly composition: Composition;
  readonly phase: Phase;
  readonly property: PropertyRecord;
  readonly reported: ReportedMeltingFact;
  readonly pressureDerivation: {
    readonly input: { readonly value: '6.5e-5'; readonly unit: 'Torr'; readonly qualifier: 'approximate' };
    readonly model: 'conventional-torr-101325-Pa-per-760-Torr';
    readonly version: '1';
    readonly referenceURL: string;
    readonly output: { readonly value: number; readonly unit: 'Pa'; readonly qualifier: 'derived-approximate' };
    readonly uncertainty: 'not-quantified';
  };
  readonly limitations: readonly string[];
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const data = value as Record<string, unknown>;
    return '{' + Object.keys(data).sort().map(key => JSON.stringify(key) + ':' + canonical(data[key])).join(',') + '}';
  }
  return JSON.stringify(value) as string;
}

function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function inspect(value: unknown): void {
  inspectJson(value, { maxBytes: 131072, maxNodes: 12000, maxDepth: 24, maxArrayLength: 256, maxProperties: 64 });
}

/** Exact adopted byte receipt, not an arbitrary caller-authored pin or rights flag. */
export function buildPropertyReference(pin: unknown, contracts: LiteratureContracts, createArithmetic: () => RationalArithmetic): NativePropertyReference {
  inspect(pin);
  if (canonical(pin) !== canonical(adoptedPins)) throw new PropertyReferenceError();
  const binding = adoptedPins.sources.find(source => source.id === 'reference:alumina-melting:jres071A038');
  const reported = facts.records.find((record): record is ReportedMeltingFact =>
    record.reported !== undefined && record.id === 'reference:alumina:vacuum-tungsten-melting-1967');
  if (!binding || !reported || binding.facts.sha256 !== adoptedPins.sourceHashes['reference-pipeline/facts.json']) throw new PropertyReferenceError();
  const source: SourceRef = {
    id: binding.id, url: binding.source.url, doi: binding.source.doi,
    originalRecord: 'Abstract; IPTS-1948; vacuum/tungsten apparatus; Table 7 and maximum-error discussion, pages 331-332',
    snapshotVersion: 'pdf-sha256:' + binding.source.sha256,
    snapshotHash: binding.source.sha256, license: binding.rights.kind, retrievedAt: binding.source.retrievedAt,
  };
  const provenance: Provenance = {
    origin: 'experimental', extraction: 'manually_transcribed', review: 'reviewed_source', phaseMatch: 'unresolved',
    sources: [source], methodId: 'reference:nbs1967:vacuum-tungsten-pyrometry', methodVersion: '1', inputIds: [],
    limitations: [
      'Aggregate source-reported alpha-alumina; no individual specimen, structure or modern phase-identity transfer is established.',
      'Historical IPTS-1948 coordinate; no modern Celsius, Kelvin or ITS-90 correction is implemented.',
      'The estimated overall maximum error is not a standard deviation or confidence interval.',
      binding.rights.attribution,
    ],
  };
  const composition = normalizeComposition({
    id: 'reference:nbs1967:composition:alumina', kind: 'composition', formulaLabel: 'Al2O3',
    basis: 'source nominal formula unit', basisStatus: 'exact',
    elements: [{ element: 'Al', amount: '2' }, { element: 'O', amount: '3' }], provenance,
  }, contracts, createArithmetic());
  const phase: Phase = {
    id: 'reference:nbs1967:phase:aggregate-alpha-alumina', kind: 'phase', compositionId: composition.id,
    formulaLabel: 'Al2O3', structureIds: [], label: 'Source aggregate alpha-alumina under vacuum in tungsten; no individual specimen', provenance,
  };
  if (!contracts.validatePhase(phase)) throw new PropertyReferenceError();

  // NIST pressure table: 1 atm = 101325 Pa = 760 Torr. The source pressure is
  // approximate; using a conventional conversion never makes it an exact measurement.
  const pressurePa = 0.000065 * 101325 / 760;
  const measurementMethod = 'IPTS-1948; vacuum; tungsten; recording photoelectric spectral pyrometry; blackbody enclosure; induction furnace';
  const property = validatePropertyRecord({
    id: 'reference:nbs1967:melting:vacuum-tungsten', subject: { kind: 'phase', id: phase.id },
    propertyId: 'melting_temperature', unit: 'degC_IPTS1948',
    conditions: { pressure: { value: pressurePa, unit: 'Pa', basis: 'derived approximate chamber pressure from reported 6.5e-5 Torr' }, measurementMethod },
    method: { id: provenance.methodId, version: provenance.methodVersion },
    value: { kind: 'scalar', value: { status: 'known', value: 2051 } },
    uncertainty: { kind: 'reported', minus: 6, plus: 6, unit: 'delta_degC_IPTS1948', sourceIds: [source.id],
      description: 'Source-estimated overall maximum error +/-6 IPTS-1948 Celsius intervals; confidence level and standard deviation unspecified. Separate precision <1.5 is not substituted.' },
    provenance, applicability: { requiredConditions: ['pressure', 'measurementMethod'], limitations: [
      'Only this historical source aggregate, approximate vacuum pressure and full tungsten/pyrometry method context are represented.',
      'No generalization to air, other containers or another historical/modern temperature scale.',
      'Pressure uncertainty is not quantified; matching nominal context does not establish exact operating-pressure precision.',
    ] },
  }, contracts);
  return freeze({
    schema: 1, id: reported.id, kind: 'source-qualified-historical-property', source, factsSHA256: binding.facts.sha256,
    composition, phase, property, reported: copy(reported),
    pressureDerivation: {
      input: { value: '6.5e-5', unit: 'Torr', qualifier: 'approximate' },
      model: 'conventional-torr-101325-Pa-per-760-Torr', version: '1',
      referenceURL: 'https://www.nist.gov/pml/owm/metric-si/unit-conversion/pressure-and-gas-flow-unit-conversions',
      output: { value: pressurePa, unit: 'Pa', qualifier: 'derived-approximate' }, uncertainty: 'not-quantified',
    },
    limitations: [...provenance.limitations, 'No native producer, pack registration, specimen or public protocol is issued by this module.'],
  });
}

/** Rebuild and compare facts rather than accepting a caller's claimed review status. */
export function readPropertyReference(value: unknown, pin: unknown, contracts: LiteratureContracts, createArithmetic: () => RationalArithmetic): NativePropertyReference {
  inspect(value);
  const expected = buildPropertyReference(pin, contracts, createArithmetic);
  if (canonical(value) !== canonical(expected)) throw new PropertyReferenceError();
  return expected;
}
