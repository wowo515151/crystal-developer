import type { TransportCurveInput } from '../../thermoelectric/src/types.ts';

export const zhouSnSeSourceSnapshotSha256: string;
export const zhouSnSeSourceSnapshotJson: string;
export const zhouSnSeSourceSnapshot: Readonly<{
  schemaVersion: 1;
  source: Readonly<Record<string, unknown>>;
  electrical: Readonly<Record<string, unknown>>;
  thermalObservation: Readonly<Record<string, unknown>>;
  publishedPFPreview: Readonly<Record<string, unknown>>;
  limits: readonly string[];
}>;
export const zhouSnSeElectricalCurveInputs: readonly TransportCurveInput[];
