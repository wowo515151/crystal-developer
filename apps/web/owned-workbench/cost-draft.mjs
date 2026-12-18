import { createBlankMgoCostScenarioCases, mgoCostCategories } from '../../../packages/data/src/mgo-process-reference.ts';

export const basisFields = Object.freeze([
  ['routeScope', 'Route scope'], ['batchInputMaterial', 'Batch input material'],
  ['batchInputQuantity', 'Batch input quantity'], ['batchInputUnit', 'Batch input unit'],
  ['productForm', 'Product form'], ['productGrade', 'Product grade'], ['qualityBasis', 'Quality basis'],
  ['scaleBasis', 'Scale basis'], ['utilizationBasis', 'Utilization basis'],
  ['yieldBasis', 'Yield basis'], ['energyBasis', 'Energy basis'],
]);
export const nonEnergyCategories = Object.freeze(mgoCostCategories.filter(category => category !== 'energy'));
export const variants = Object.freeze(['low', 'base', 'high']);

/** Construct an unassumed input from the explicitly selected, validated project references. */
export function createCostDraft(projectId, selections) {
  if (selections.length !== 2 || selections.some(value => !value.route || !value.price)) {
    throw new Error('Save and select both route and price references');
  }
  const reference = value => ({ id: value.id, bindingSHA256: value.bindingSHA256 });
  const unknown = () => ({ status: 'unknown', rationale: '' });
  const cases = createBlankMgoCostScenarioCases().map((scenario, index) => ({
    id: scenario.id, scenario, routeReference: reference(selections[index].route), equipmentCapitalAllocationBasis: unknown(),
    energyBenchmarkUse: { sourceReference: reference(selections[index].price), currencyMapping: unknown(),
      periodApplicability: unknown(), locationApplicability: unknown(),
      assumedEnergyKwh: { low: unknown(), base: unknown(), high: unknown() } },
  }));
  return { projectId, currency: null, priceDate: null, location: null, rationale: '', cases };
}

/** Translate explicit form entries only. Empty values remain unknown; the native validator checks declarations. */
export function applyCostForm(draft, fields) {
  const get = key => String(fields[key] ?? '').trim();
  const declaration = (key, rationaleKey = key + '.reason') => {
    const value = get(key), rationale = get(rationaleKey);
    return value ? { status: 'user-assumption', value, rationale } : { status: 'unknown', rationale };
  };
  draft.currency = get('currency') || null;
  draft.priceDate = get('priceDate') || null;
  draft.location = get('location') || null;
  draft.rationale = get('rationale');
  for (const [index, item] of draft.cases.entries()) {
    const prefix = index ? 'b.' : 'a.', key = suffix => prefix + suffix;
    item.scenario.label = get(key('label')) || item.scenario.label;
    item.scenario.assumptionsNote = get(key('note'));
    for (const [field] of basisFields) item.scenario.basis[field] = declaration(key('basis.' + field));
    const annual = key('annual.'), status = get(annual + 'status'), rationale = get(annual + 'reason');
    item.scenario.basis.annualOutput = status === 'user-assumption'
      ? { status, quantity: get(annual + 'quantity'), unit: get(annual + 'unit'), rationale }
      : { status: status || 'unknown', rationale };
    item.scenario.assumedAcceptedOutputKg = declaration(key('output'));
    item.equipmentCapitalAllocationBasis = declaration(key('capital'));
    for (const category of nonEnergyCategories) for (const variant of variants) {
      item.scenario.costs[category][variant] = declaration(key('cost.' + category + '.' + variant), key('cost.' + category + '.reason'));
    }
    const use = item.energyBenchmarkUse, mapping = key('mapping.'), cents = get(mapping + 'cents');
    use.currencyMapping = cents
      ? { status: 'user-assumption', targetCurrency: draft.currency ?? '', sourceCentsPerCurrencyUnit: cents, rationale: get(mapping + 'reason') }
      : { status: 'unknown', rationale: get(mapping + 'reason') };
    use.periodApplicability = declaration(key('period'));
    use.locationApplicability = declaration(key('location'));
    for (const variant of variants) {
      const amount = key('energy.' + variant), quantity = get(amount);
      use.assumedEnergyKwh[variant] = quantity
        ? { status: 'user-assumption', quantity, unit: 'kWh', rationale: get(key('energy.reason')) }
        : { status: 'unknown', rationale: get(key('energy.reason')) };
    }
  }
  return draft;
}
