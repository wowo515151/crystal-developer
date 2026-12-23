import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { FinancialArithmetic } from '../../../packages/economics/src/decimal.ts';
import { validateMgoCostWorksheetHistory } from '../../../packages/data/src/mgo-process-reference.ts';
import type { assessR1Product } from './r1-process.ts';

/** Describe the already assessed, saved flow against the current worksheet history.
 * The caller owns same-project revision and route validation. No cost is calculated.
 */
export function describeMgoFlowCostHandoff(assessed: {
  readonly record: JsonRecord; readonly result: ReturnType<typeof assessR1Product>;
  readonly projectId: string; readonly revision: number;
}, records: readonly JsonRecord[], arithmetic: FinancialArithmetic) {
  const route = assessed.record.routeReference as unknown as {id:string; bindingSHA256:string};
  const history = validateMgoCostWorksheetHistory(records, arithmetic);
  const matching = history.valid ? history.worksheets.filter(row => row.routeReferenceId === route.id) : [];
  const worksheet = matching.at(-1); // Latest validated worksheet is documentary context only.
  const target = assessed.result.flow.targets.length === 1 ? assessed.result.flow.targets[0] : undefined;
  const checks = target ? Object.fromEntries(Object.entries(target.checks).map(([key, check]) => [key, check.status])) : {};
  const missing = ['measured-accepted-mass-and-grade', 'cost-to-accepted-output-mapping', 'qualified-complete-cost'];
  if (!history.valid) missing.push('invalid-worksheet-history');
  else if (!worksheet) missing.push('route-bound-worksheet');
  if (!target || !target.acceptedMass) missing.push('modeled-accepted-mass');
  for (const [key, status] of Object.entries(checks)) if (status !== 'pass') missing.push('flow-' + key);
  return {
    projectId:assessed.projectId, revision:assessed.revision, flowInputId:assessed.record.id,
    flowBindingSHA256:assessed.record.bindingSHA256, routeId:route.id, routeBindingSHA256:route.bindingSHA256,
    worksheetId:worksheet?.id ?? null, worksheetVersion:worksheet?.version ?? null, targetId:target?.id ?? null,
    modeledAllocation:target?.acceptedMass ?? null, targetChecks:checks,
    status:'abstained' as const, measuredAcceptedMass:null, costPerAcceptedKg:null, financiallyRankable:false as const,
    missing, limitations:['Flow quantities are conditional on declared inputs and do not establish a measured product specimen.',
      'The worksheet contains user assumptions and does not establish a complete cost or accepted product denominator.'],
  };
}
