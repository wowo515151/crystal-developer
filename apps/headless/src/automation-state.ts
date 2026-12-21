import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { createAutomationLedger } from './automation-ledger-core.ts';
export class AutomationLedger extends createAutomationLedger(validators) {}
