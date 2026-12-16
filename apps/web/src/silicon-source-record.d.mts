export interface SiliconSourceSample {
  readonly wavelengthNm: string;
  readonly alphaCmInverse: string;
  readonly relativeExpandedUncertaintyPercent: string;
}
export interface SiliconSourceRecord {
  readonly schema: 1;
  readonly id: string;
  readonly state: string;
  readonly source: {
    readonly title: string;
    readonly authors: readonly string[];
    readonly year: number;
    readonly citation: string;
    readonly doi: string;
    readonly url: string;
    readonly license: string;
    readonly licenseUrl: string;
    readonly location: string;
    readonly transcriptionDate: string;
    readonly changes: string;
    readonly copyright: string;
  };
  readonly context: {
    readonly material: string;
    readonly temperatureK: number;
    readonly response: string;
    readonly direction: string;
    readonly measurement: string;
    readonly alphaUnit: string;
    readonly wavelengthUnit: string;
    readonly uncertaintyUnit: string;
    readonly uncertaintyMeaning: string;
    readonly thickness: null;
    readonly doping: null;
    readonly uncertaintyCovariance: null;
    readonly fundamentalGapEV: null;
    readonly directAllowedGapEV: null;
  };
  readonly samples: readonly SiliconSourceSample[];
  readonly limitations: readonly string[];
}
export declare function inspectSiliconSourceRecord(value: unknown): SiliconSourceRecord;
export declare function getSiliconSourceRecord(): SiliconSourceRecord;
