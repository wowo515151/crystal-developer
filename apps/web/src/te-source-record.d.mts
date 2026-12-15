export interface TeSourcePoint {
  readonly sourceRow: number;
  readonly temperatureCell: string;
  readonly valueCell: string;
  readonly temperatureRaw: string;
  readonly valueRaw: string;
}
export interface TeSourceSeries {
  readonly id: 'conductivity' | 'resistivity' | 'seebeck' | 'thermalConductivityUnspecified';
  readonly quantityLabel: string;
  readonly sourceLabel: string;
  readonly sourceHeaderUnit: string;
  readonly sourceUnit: string;
  readonly temperatureHeader: 'T [K]';
  readonly points: readonly TeSourcePoint[];
}
export interface TeSourceRecord {
  readonly schemaVersion: 1;
  readonly recordId: 'teMatDb:sample-index:13' | 'teMatDb:sample-index:16';
  readonly identity: { readonly sampleIndex: '13' | '16'; readonly sheet: '#00013' | '#00016'; readonly linkage: 'dataset-index-only' | 'source-local-index-and-figure-trace'; readonly physicalSpecimenId: null };
  readonly sampleContext: { readonly label: string; readonly composition?: string; readonly primaryPaperDOI: string; readonly scope: string };
  readonly source: { readonly dataset: string; readonly author: string; readonly year: number; readonly version: string; readonly datasetDOI: string; readonly primaryPaperDOI: string; readonly license: string; readonly attribution: string; readonly repositoryURL: string; readonly versionedFileURL: string; readonly rawFileURL: string; readonly workbookBytes: number; readonly workbookSHA256: string; readonly selectedRange: string };
  readonly quality: { readonly status: 'source-preview-unqualified'; readonly scientificAdmission: false; readonly physicalSpecimenMatched: false; readonly thermalBasis: 'unclassified'; readonly reportedZTIncluded: false };
  readonly series: readonly TeSourceSeries[];
}
export declare class TeSourcePreviewError extends Error { readonly code: string }
export declare const TE_SOURCE_RECORD_SHA256: string;
export declare const TE_SOURCE_RECORD_SHA256_BY_SAMPLE: Readonly<Record<'13' | '16', string>>;
export declare function parseTeSourceRecord(jsonText: string): Readonly<TeSourceRecord>;
export declare function loadTeSourceRecord(options?: { readonly sampleIndex?: '13' | '16'; readonly signal?: AbortSignal; readonly fetchImpl?: typeof fetch }): Promise<Readonly<TeSourceRecord>>;
