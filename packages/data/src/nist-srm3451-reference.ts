import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { canonicalPackJson } from './pack.ts';

// NIST SRM 3451 certificate Table 1, issue 17 March 2021.
// Decimal strings preserve the printed values, including source inconsistencies.
const rows: readonly (readonly string[])[] = [
  [
    "10.09",
    "-20.83",
    "0.39",
    "0.18",
    "0.43",
    "0.85",
    "0.021"
  ],
  [
    "12.58",
    "-22.98",
    "0.47",
    "0.2",
    "0.52",
    "1.03",
    "0.022"
  ],
  [
    "15.1",
    "-24.56",
    "0.41",
    "0.22",
    "0.47",
    "0.93",
    "0.019"
  ],
  [
    "17.6",
    "-25.95",
    "0.42",
    "0.23",
    "0.48",
    "0.96",
    "0.018"
  ],
  [
    "20.09",
    "-27.3",
    "0.25",
    "0.24",
    "0.35",
    "0.71",
    "0.013"
  ],
  [
    "25.1",
    "-29.79",
    "0.35",
    "0.27",
    "0.44",
    "0.88",
    "0.015"
  ],
  [
    "30.11",
    "-33.36",
    "0.17",
    "0.30",
    "0.35",
    "0.7",
    "0.010"
  ],
  [
    "40.14",
    "-40.42",
    "0.27",
    "0.37",
    "0.46",
    "0.92",
    "0.011"
  ],
  [
    "50.16",
    "-48.01",
    "0.39",
    "0.44",
    "0.59",
    "1.18",
    "0.012"
  ],
  [
    "60.25",
    "-56.26",
    "0.60",
    "0.52",
    "0.80",
    "1.60",
    "0.014"
  ],
  [
    "70.29",
    "-65.28",
    "0.93",
    "0.61",
    "1.11",
    "2.22",
    "0.017"
  ],
  [
    "80.33",
    "-74.1",
    "0.94",
    "0.69",
    "1.17",
    "2.34",
    "0.016"
  ],
  [
    "100.34",
    "-92.79",
    "1.30",
    "0.88",
    "1.57",
    "3.13",
    "0.017"
  ],
  [
    "120.37",
    "-111.6",
    "1.69",
    "1.06",
    "1.99",
    "3.99",
    "0.018"
  ],
  [
    "140.38",
    "-129.6",
    "1.95",
    "1.23",
    "2.31",
    "4.61",
    "0.018"
  ],
  [
    "160.4",
    "-147.22",
    "2.21",
    "1.39",
    "2.61",
    "5.22",
    "0.018"
  ],
  [
    "180.41",
    "-163.81",
    "2.41",
    "1.53",
    "2.85",
    "5.70",
    "0.017"
  ],
  [
    "200.43",
    "-179.4",
    "2.61",
    "1.65",
    "3.09",
    "6.19",
    "0.017"
  ],
  [
    "220.49",
    "-193.96",
    "2.71",
    "1.76",
    "3.23",
    "6.46",
    "0.017"
  ],
  [
    "240.52",
    "-206.22",
    "2.73",
    "1.84",
    "3.03",
    "6.59",
    "0.016"
  ],
  [
    "260.52",
    "-217.26",
    "2.73",
    "1.91",
    "3.33",
    "6.66",
    "0.015"
  ],
  [
    "280.71",
    "-226.11",
    "2.64",
    "1.95",
    "3.28",
    "6.56",
    "0.015"
  ],
  [
    "300.73",
    "-231.36",
    "2.43",
    "1.98",
    "3.13",
    "6.26",
    "0.014"
  ],
  [
    "310.74",
    "-232.82",
    "2.27",
    "1.98",
    "3.01",
    "6.03",
    "0.013"
  ],
  [
    "320.74",
    "-233.48",
    "2.08",
    "1.98",
    "2.87",
    "5.75",
    "0.012"
  ],
  [
    "330.87",
    "-232.99",
    "1.81",
    "1.98",
    "2.68",
    "5.37",
    "0.012"
  ],
  [
    "340.84",
    "-231.45",
    "1.55",
    "1.98",
    "2.51",
    "5.02",
    "0.011"
  ],
  [
    "350.81",
    "-228.93",
    "1.26",
    "1.97",
    "2.34",
    "4.67",
    "0.010"
  ],
  [
    "360.76",
    "-225.28",
    "1.03",
    "1.96",
    "2.21",
    "4.42",
    "0.010"
  ],
  [
    "370.9",
    "-220.43",
    "0.80",
    "1.94",
    "2.10",
    "4.21",
    "0.010"
  ],
  [
    "381.04",
    "-214.58",
    "0.79",
    "1.93",
    "2.08",
    "4.16",
    "0.010"
  ],
  [
    "391",
    "-208.17",
    "0.90",
    "1.92",
    "2.12",
    "4.23",
    "0.010"
  ]
];

export const nistSeebeckReferenceKind = 'nist-srm3451-seebeck-reference';
const referenceId = 'nist:srm3451:2021-03-17';
const pdfSHA256 = 'eea5776af218cd2c95aeffcf3bb3c865fbd5e5c86604428ad16eaa7cf0a2ffbf';
const projectIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/;
const digestPattern = /^[a-f0-9]{64}$/;
type HashText = (text: string) => Promise<string>;
function sourceCaveats() {
  return [
    'At 240.52 K the printed combined uncertainty is 3.03 and expanded uncertainty is 6.59 uV/K; these are inconsistent with the stated RSS and k=2 formulas. Values retained as printed.',
    'Printed CV values are positive while Sm is negative and footnote (c) states sigma/Sm; convention unresolved.',
    'Table includes 391 K while the nominal certificate title states 10 to 390 K.',
    'No interpolation, extrapolation, crystallographic direction or individual specimen identity is asserted.',
    'Seebeck only. No conductivity, thermal conductivity, ZT, device or model validation is established.'
  ];
}

/** Documentary batch reference. It cannot issue a native transport curve. */
function body(projectId: string): JsonRecord {
  if (!projectIdPattern.test(projectId)) throw new Error('Invalid project identity');
  return {
    schema: 1, kind: nistSeebeckReferenceKind, id: referenceId, projectId,
    source: { publisher: 'National Institute of Standards and Technology, U.S. Department of Commerce',
      title: 'SRM 3451 Low-Temperature Seebeck Coefficient Standard', issueDate: '2021-03-17',
      originalIssueDate: '2011-10-13', url: 'https://tsapps.nist.gov/srmext/certificates/3451.pdf',
      pdfSHA256, table: 'Table 1, page 4', transcriptionDate: '2026-12-19',
      transcription: 'Decimal strings transcribed from the certificate; source values unchanged.' },
    material: { identity: 'SRM 3451 certified batch mean', composition: 'Bi2Te3+x',
      compositionBasis: 'Nonstoichiometric, Te-rich, Bi/Te approximately 2/3', carrierType: 'n',
      form: 'Bar-shaped artifact', artifactCount: 10, measurementDatasetCount: 15,
      direction: null, tensorConvention: null, individualSpecimenId: null },
    certification: { nominalRangeK: ['10', '390'], tableRangeK: ['10.09', '391'],
      expires: '2031-09-01', condition: 'Valid within stated uncertainty when handled and stored as instructed; damage, contamination or modification nullifies certification.',
      method: 'Differential steady-state DC PPMS; vacuum below 1e-5 Pa; delta T <= 0.01 T; unconstrained voltage-gradient slope.',
      coverageFactor: 2, expandedUncertaintyBasis: 'k times combined standard uncertainty, normal distribution assumption' },
    columns: ['temperature_K', 'seebeck_uV_per_K', 'type_A_uV_per_K', 'type_B_uV_per_K',
      'combined_standard_uV_per_K', 'expanded_uV_per_K', 'coefficient_of_variation'],
    rows: rows.map(row => [...row]),
    caveats: sourceCaveats(),
    rights: { acknowledgment: 'National Institute of Standards and Technology, U.S. Department of Commerce',
      policy: 'https://www.nist.gov/open/license', copyrightPolicy: 'https://www.nist.gov/copyrights-disclaimers',
      notice: 'NIST-created data provided AS IS without warranty. NIST disclaims liability for use or results. Foreign rights and third-party material may apply; NIST grants worldwide reuse of its non-SRD data subject to acknowledgment and applicable terms. Transcription changes format only. No NIST endorsement implied.' },
    scope: 'documentary-seebeck-only'
  };
}

export function inspectNistSeebeckKnot(temperatureK: string) {
  const row = rows.find(point => point[0] === temperatureK);
  return row ? { status: 'known' as const, temperatureK: row[0], seebeck: row[1], typeA: row[2],
    typeB: row[3], combined: row[4], expanded: row[5], coefficientOfVariation: row[6],
    unit: 'uV/K', coverageFactor: 2,
    reference: { id: referenceId, pdfSHA256, table: 'Table 1, page 4', identity: 'SRM 3451 certified batch mean' },
    caveats: sourceCaveats(),
    rowFlags: row[0] === '240.52' ? ['PRINTED_UNCERTAINTY_INCONSISTENCY'] : row[0] === '391' ? ['OUTSIDE_NOMINAL_TITLE_RANGE'] : []
  } : { status: 'unknown' as const, reason: 'EXACT_CERTIFICATE_KNOT_REQUIRED' };
}

export async function sealNistSeebeckReference(projectId: string, hashText: HashText): Promise<JsonRecord> {
  const data = body(projectId);
  const bindingSHA256 = await hashText(canonicalPackJson(data));
  if (!digestPattern.test(bindingSHA256)) throw new Error('Invalid hash service result');
  return { ...data, bindingSHA256 };
}

/** Rebuild from the reviewed source, so resealing altered data cannot authorize it. */
export async function verifyNistSeebeckReference(value: unknown, projectId: string, hashText: HashText): Promise<boolean> {
  try {
    return canonicalPackJson(value) === canonicalPackJson(await sealNistSeebeckReference(projectId, hashText));
  } catch { return false; }
}

export async function resolveNistSeebeckReferences(records: readonly JsonRecord[], projectId: string, hashText: HashText) {
  const candidates = records.filter(record => record.kind === nistSeebeckReferenceKind);
  if (!candidates.length) return { references: [] as JsonRecord[], issues: [] as string[] };
  if (candidates.length !== 1 || !await verifyNistSeebeckReference(candidates[0], projectId, hashText)) {
    return { references: [] as JsonRecord[], issues: ['Invalid, duplicate or foreign-project NIST reference; preserved without repair.'] };
  }
  return { references: [JSON.parse(JSON.stringify(candidates[0])) as JsonRecord], issues: [] as string[] };
}

export async function planNistSeebeckReferenceAppend(records: readonly JsonRecord[], projectId: string, hashText: HashText) {
  const resolved = await resolveNistSeebeckReferences(records, projectId, hashText);
  if (resolved.issues.length) throw new Error(resolved.issues[0]);
  if (resolved.references.length) return { created: false, reference: resolved.references[0] };
  return { created: true, reference: await sealNistSeebeckReference(projectId, hashText) };
}

