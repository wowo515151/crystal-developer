import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { createAutomationFacade } from './automation-facade-core.ts';
export * from './automation-common.ts';
export const { automationError, createAutomation, installAutomation } = createAutomationFacade(validators);
export type InPageAutomation = ReturnType<typeof createAutomation>;
declare global {
  interface Window { crystalDeveloper?: InPageAutomation }
}
