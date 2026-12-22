import type { Nist3451CalibrationRequest, compareNist3451Calibration } from '../../chains/src/nist-srm3451-calibration-service.ts';
export type { Nist3451CalibrationRequest } from '../../chains/src/nist-srm3451-calibration-service.ts';
export function compareNist3451Calibration(request: Nist3451CalibrationRequest, signal?: AbortSignal): ReturnType<typeof compareNist3451Calibration>;
