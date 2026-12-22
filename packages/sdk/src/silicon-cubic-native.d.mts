import type { SiliconCubicRequest, inspectSiliconCubicReference } from '../../chains/src/silicon-cubic-service.ts';
export type { SiliconCubicDirection, SiliconCubicRequest } from '../../chains/src/silicon-cubic-service.ts';
export function inspectNativeSiliconCubicReference(request: SiliconCubicRequest, signal?: AbortSignal):
  ReturnType<typeof inspectSiliconCubicReference>;
