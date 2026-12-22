import type { compareSnSeSource as Compare } from '../../chains/src/snse-source-comparison.ts';
import type { SnSeSource } from '../../chains/src/snse-source-comparison.ts';
export function compareSnSeSource(source: SnSeSource, temperatureK: number, signal?: AbortSignal): ReturnType<typeof Compare>;
