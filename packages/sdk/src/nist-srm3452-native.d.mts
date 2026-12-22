import type { Nist3452Request, compareNist3452Reference } from '../../chains/src/nist-srm3452-service.ts';
export type { Nist3452Request } from '../../chains/src/nist-srm3452-service.ts';
export function compareNativeNist3452(request: Nist3452Request, signal?: AbortSignal): ReturnType<typeof compareNist3452Reference>;
