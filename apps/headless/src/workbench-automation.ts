import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { defaultRunBudget } from '../../../packages/runner/src/run-budget.ts';
import { createWorkbenchAutomation } from './workbench-automation-core.ts';
export type { AutomationHooks, AutomationSubmission } from './workbench-automation-core.ts';
export class WorkbenchAutomation extends createWorkbenchAutomation(validators, defaultRunBudget) {}
