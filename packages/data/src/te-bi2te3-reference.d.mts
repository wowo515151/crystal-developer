import type { TransportCurveInput } from '../../thermoelectric/src/types.ts';

export interface TeBi2Te3SourceSnapshot {
  readonly schemaVersion: 1;
  readonly source: Readonly<{
    readonly title: string; readonly authors: string; readonly journal: string; readonly volume: number;
    readonly articleNumber: string; readonly year: number; readonly doi: string; readonly url: string;
    readonly license: string; readonly licenseURL: string; readonly copyrightNotice: string; readonly attributionNotice: string;
  }>;
  readonly point: Readonly<{
    readonly material: string; readonly temperature: Readonly<{ readonly value: number; readonly unit: string }>;
    readonly direction: string;
    readonly seebeck: Readonly<{ readonly literal: string; readonly value: number; readonly uncertainty: number; readonly unit: string; readonly method: string; readonly locator: string }>;
    readonly conductivity: Readonly<{ readonly literal: string; readonly value: number; readonly uncertainty: number; readonly unit: string; readonly method: string; readonly locator: string }>;
    readonly thermal: Readonly<{ readonly literal: string; readonly value: number; readonly uncertainty: number; readonly unit: string; readonly method: string; readonly boundaryInterpretation: string; readonly locator: string }>;
    readonly reportedZT: Readonly<{ readonly literal: string; readonly value: number; readonly uncertainty: number; readonly unit: string; readonly status: string; readonly locator: string }>;
    readonly reportedPF: Readonly<{ readonly literal: string; readonly scope: string }>;
  }>;
  readonly limits: Readonly<{ readonly identity: string; readonly thermal: string; readonly uncertainty: string; readonly carrier: string; readonly range: string }>;
}

export const teBi2Te3SourceSnapshot: TeBi2Te3SourceSnapshot;
export const teBi2Te3SourceSnapshotJson: string;
export const teBi2Te3SourceSnapshotSha256: string;
export const teBi2Te3CurveInputs: readonly TransportCurveInput[];
