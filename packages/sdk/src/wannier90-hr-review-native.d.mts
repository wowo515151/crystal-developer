export function inspectWannier90HrNative(input: {
  text: string;
  binding: {
    sourceSHA256: string;
    siteOrder: string[];
    basisCentres: Array<{ index: number; siteId: string; centre: number[] }>;
    cellRows: number[][];
    method: string;
    spin: string;
    basisOrder: Array<{ index: number; siteId: string; centre: number[]; orbital: string }>;
    translationConvention: 'preweighted-expanded' | 'raw-degeneracy';
  };
  wsvec?: unknown;
}, signal?: AbortSignal): Promise<unknown>;
