import { rankCandidates } from '../../ranking/src/ranking.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';
import { FinancialArithmetic } from '../../economics/src/decimal.ts';
import { EconomicsEngine } from '../../economics/src/evaluate.ts';

// Fixed native services. Supplied observations remain caller data, not admitted evidence.
export function rankNativeCandidates(request, signal) {
  return rankCandidates(request, { contracts: ownedCatalogueContracts,
    createMoney: () => new FinancialArithmetic(), createRational: () => new RationalArithmetic(),
    economics: new EconomicsEngine(ownedCatalogueContracts), signal });
}
