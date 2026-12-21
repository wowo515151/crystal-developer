import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { AutomationFault, type AutomationSession } from './automation-common.ts';
import { createAutomationFacade } from './automation-facade-core.ts';
export * from './automation-common.ts';
export const { automationError, createAutomation } = createAutomationFacade(validators);
export type InPageAutomation = ReturnType<typeof createAutomation>;
declare global {
  interface Window { crystalDeveloper?: InPageAutomation }
}

export function installAutomation(target: Window, session: AutomationSession): () => void {
  if (Object.hasOwn(target, 'crystalDeveloper')) throw new AutomationFault('REVISION_CONFLICT', 'A local automation session is already installed.');
  const api = createAutomation(session);
  Object.defineProperty(target, 'crystalDeveloper', { value: api, configurable: true, enumerable: true, writable: false });
  return () => {
    if (target.crystalDeveloper === api) delete target.crystalDeveloper;
  };
}
