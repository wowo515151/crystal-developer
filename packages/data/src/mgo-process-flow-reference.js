                                                                    
import { inspectJson } from '../../contracts/src/json.js';
                                                                                           
                                                                                    
import { canonicalPackJson } from './pack.js';
import { mgoDolomiteRouteReferenceId, mgoLiteratureRouteReferenceIds, verifyMgoLiteratureRouteReference } from './mgo-process-reference.js';

export const mgoProcessFlowInputKind = 'mgo-process-flow-input';
export const mgoProcessFlowLimitBytes = 2 * 1024 * 1024;
const mgoProcessFlowMaxReviewDeclarations = 512;

                                             
                                                                    
                                                  
 
                                                                                                                              
                                        
                              
                                                                                            
                                                                                                      
                                                                                                      
                                                                                      
 

function fail(message        )        { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); }
function object(value         )                                   { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
function exact(value                         , keys                   )       {
  if (Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail('Process-flow JSON has unknown or missing fields.');
}
function boundedText(value         , max        )                          {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail('Process-flow text is missing or exceeds its bound.');
}
function sha256Text(value         )                          { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail('Process-flow source digest is invalid.'); }
function list(value         , max        , min = 0)                             {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail('Process-flow collection is outside its bound.');
}
function formula(speciesValue         )                     {
  if (!object(speciesValue) || !object(speciesValue.composition) || !Array.isArray(speciesValue.composition.elements)) return undefined;
  const elements = speciesValue.composition.elements;
  if (!elements.length || elements.length > 8) return undefined;
  const pairs           = [];
  for (const item of elements) {
    if (!object(item) || typeof item.element !== 'string' || !/^[A-Z][a-z]?$/.test(item.element)
      || typeof item.amount !== 'string' || !/^(?:[1-9][0-9]{0,2}|[1-9][0-9]{0,2}\/[1-9][0-9]{0,2})$/.test(item.amount)) return undefined;
    pairs.push(`${item.element}:${item.amount}`);
  }
  if (new Set(pairs.map(item => item.split(':')[0])).size !== pairs.length) return undefined;
  return pairs.sort().join('|');
}
function reviewDeclarations(value         )                                                               {
  const declarations                                    = [];
  const add = (path        , item         ) => {
    if (typeof item === 'string' && item.length > 2048) fail('An imported declaration is too long to review safely.');
    if (path.length > 512) fail('An imported declaration path exceeds its review bound.');
    if (declarations.length >= mgoProcessFlowMaxReviewDeclarations) fail('The scenario has too many individual declarations for a bounded review.');
    declarations.push({ path, value: item === null ? 'null' : String(item) });
  };
  const visit = (item         , path        )       => {
    if (Array.isArray(item)) {
      if (!item.length) { add(path, '(none declared)'); return; }
      item.forEach((child, index) => visit(child, `${path}[${index}]`));
      return;
    }
    if (object(item)) {
      if (item.status === 'unknown' && Array.isArray(item.reasons)) {
        add(`${path}.status`, 'unknown');
        item.reasons.forEach((reason, index) => add(`${path}.reasons[${index}]`, reason));
        for (const [key, child] of Object.entries(item)) if (key !== 'status' && key !== 'reasons') visit(child, `${path}.${key}`);
        return;
      }
      const keys = Object.keys(item).sort();
      if (!keys.length) { add(path, '(no declarations)'); return; }
      for (const key of keys) visit(item[key], `${path}.${key}`);
      return;
    }
    add(path, item);
  };
  if (!object(value) || !Object.hasOwn(value, 'scenario') || !Object.hasOwn(value, 'context')) fail('A complete model input is required for review.');
  visit(value.scenario, 'scenario');
  visit(value.context, 'context');
  if (!object(value.context) || !Array.isArray(value.context.molarMasses) || value.context.molarMasses.length === 0) {
    add('context.molarMasses.status', 'unknown');
    add('context.molarMasses.reason', 'No compatible molar-mass model was declared; product mass remains unknown.');
  }
  return Object.freeze(declarations.map(item => Object.freeze(item)));
}
const formulaMgOH2 = 'H:2|Mg:1|O:2';
const formulaMgO = 'Mg:1|O:1';
const formulaH2O = 'H:2|O:1';
function speciesTerm(value         )                                                            {
  if (!object(value) || value.kind !== 'material' || !object(value.species) || typeof value.coefficient !== 'string' || value.coefficient !== '1') {
    fail('Only the explicitly declared one-to-one Mg(OH)2 calcination reaction is in this bounded model.');
  }
  if (value.supply !== undefined) fail('The bounded closed formula-level calcination profile does not accept reservoir supply terms.');
  return { species: value.species, coefficient: value.coefficient };
}
function checkScenario(value         )                                                                     {
  inspectJson(value, { maxBytes: mgoProcessFlowLimitBytes, maxDepth: 40, maxNodes: 80_000, maxArrayLength: 2048, maxProperties: 64 });
  if (!object(value)) fail('A material-flow scenario object is required.');
  exact(value, ['id', 'stocks', 'operations', 'targets']);
  if (typeof value.id !== 'string' || !value.id.trim() || value.id.length > 160
    || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]*$/.test(value.id)) fail('Scenario identity must follow the bounded native process identifier grammar.');
  list(value.stocks, 1, 1); list(value.operations, 1, 1); list(value.targets, 1, 1);
  const operation = value.operations[0];
  if (!object(operation) || !object(operation.recipe) || !object(operation.reaction)) fail('The model requires one explicit thermal-treatment operation and reaction.');
  if (!Array.isArray(operation.recipe.steps) || operation.recipe.steps.length !== 1 || !object(operation.recipe.steps[0])
    || operation.recipe.steps[0].operation !== 'thermal-treatment') fail('Exactly one thermal-treatment recipe step is required; other operations/regimes are not imported by this bounded feature.');
  const reaction = operation.reaction                           ;
  if (reaction.direction !== 'forward' || reaction.phaseSpecificity !== 'unresolved') fail('The model must remain a forward, unresolved-phase formula-level reaction.');
  list(reaction.reactants, 1, 1); list(reaction.products, 2, 2);
  const inputTerm = speciesTerm(reaction.reactants[0]);
  if (formula(inputTerm.species) !== formulaMgOH2) fail('The single feed species must have the explicit Mg(OH)2 elemental composition.');
  const productTerms = reaction.products.map(speciesTerm);
  const oxideTerms = productTerms.filter(term => formula(term.species) === formulaMgO);
  const waterTerms = productTerms.filter(term => formula(term.species) === formulaH2O);
  if (oxideTerms.length !== 1 || waterTerms.length !== 1 || productTerms.some(term => formula(term.species) !== formulaMgO && formula(term.species) !== formulaH2O)) {
    fail('Products must be one explicit MgO composition and one explicit H2O composition.');
  }
  const speciesRows = [inputTerm.species, ...productTerms.map(term => term.species)];
  const ids = speciesRows.map(species => species.speciesId);
  if (ids.some(id => typeof id !== 'string') || new Set(ids).size !== 3 || speciesRows.some(species => species.phaseId !== undefined)) {
    fail('Reaction species IDs must be distinct and may not assert a phase identity.');
  }
  const stocks = value.stocks[0], targets = value.targets[0];
  if (!object(stocks) || !object(stocks.species) || formula(stocks.species) !== formulaMgOH2 || !object(targets) || !object(targets.spec)) {
    fail('The sole stock must be the Mg(OH)2 feed and the sole target must be the MgO product.');
  }
  const oxideSpecies = oxideTerms[0].species;
  if (!object(targets.spec.target) || targets.spec.target.compositionId !== (object(oxideSpecies.composition) ? oxideSpecies.composition.id : undefined)
    || targets.spec.target.phaseId !== undefined || targets.spec.target.phaseMatchPolicy !== 'composition_only') {
    fail('The target must bind only the explicit MgO composition, with phase identity unresolved.');
  }
  if (!Array.isArray(operation.outputs) || operation.outputs.length !== 2 || !Array.isArray(targets.withdrawals) || targets.withdrawals.length !== 1) {
    fail('The bounded scenario requires the two reaction products and one explicit requested-output allocation.');
  }
  const oxideId = oxideSpecies.speciesId;
  list(operation.recipe.states, 256, 1);
  const recipeStates = operation.recipe.states;
  for (const recipeState of recipeStates) {
    if (!object(recipeState) || !object(recipeState.identity)) fail('Every recipe state needs a bounded process identity.');
    if (recipeState.identity.status === 'known' && object(recipeState.identity.value) && Object.hasOwn(recipeState.identity.value, 'phaseId')) {
      fail('The bounded formula-level model cannot assert a phase on any recipe state.');
    }
  }
  const oxideState = Array.isArray(recipeStates)
    ? recipeStates.find(state => object(state) && state.speciesId === oxideId) : undefined;
  if (!object(oxideState) || !object(oxideState.identity)) {
    fail('The modeled oxide product may not assert a physical phase identity.');
  }
  const oxideStateId = oxideState.id;
  const oxideOutput = operation.outputs.find(output => object(output) && output.stateId === oxideStateId);
  if (!object(oxideOutput) || !object(targets.withdrawals[0]) || targets.withdrawals[0].lotId !== oxideOutput.lotId) {
    fail('The requested target must point to the MgO product lot.');
  }
  const recipeStep = operation.recipe.steps[0]                           ;
  if (!object(recipeStep.fractions) || !['conversion', 'recovery', 'acceptance', 'purity'].every(key => object(recipeStep.fractions[key])
    && ['known', 'unknown'].includes(String((recipeStep.fractions[key]                           ).status)))) {
    fail('Every process fraction must be explicit as a known user model or unknown.');
  }
  const feed = Array.isArray(operation.feeds) && object(operation.feeds[0]) ? operation.feeds[0].amount : undefined;
  const targetAmount = object(targets.withdrawals[0]) ? targets.withdrawals[0].amount : undefined;
  if (!object(feed) || typeof feed.value !== 'string' || typeof feed.unit !== 'string' || typeof feed.basis !== 'string'
    || !object(targetAmount) || typeof targetAmount.value !== 'string' || typeof targetAmount.unit !== 'string' || typeof targetAmount.basis !== 'string') {
    fail('The feed and requested-output quantities need explicit decimal strings, units, and bases.');
  }
  const summary                        = {
    scenarioId: value.id,
    input: { value: feed.value, unit: feed.unit, basis: feed.basis },
    requestedOutput: { value: targetAmount.value, unit: targetAmount.unit, basis: targetAmount.basis },
    fractions: {
      conversion: (recipeStep.fractions.conversion                           ).status                       ,
      recovery: (recipeStep.fractions.recovery                           ).status                       ,
      acceptance: (recipeStep.fractions.acceptance                           ).status                       ,
    },
  };
  return { scenario: JSON.parse(JSON.stringify(value))                        , summary };
}

function checkContext(value         )                             {
  if (!object(value)) fail('An explicit serializable process context is required.');
  const keys = Object.keys(value).sort().join(',');
  if (keys !== 'equipment' && keys !== 'equipment,molarMasses') fail('Process context fields do not match the bounded contract.');
  const equipment = value.equipment;
  if (!object(equipment) || (equipment.status !== 'known' && equipment.status !== 'unknown')) fail('Equipment context must be explicit as known or unknown.');
  if (equipment.status === 'unknown') {
    if (!Array.isArray(equipment.reasons) || !equipment.reasons.length || equipment.reasons.some(reason => typeof reason !== 'string' || !reason.trim())) fail('Unknown equipment context needs a reason.');
  } else if (!Array.isArray(equipment.value) || equipment.value.length > 32) fail('Known equipment context must be a bounded list.');
  if (value.molarMasses !== undefined) list(value.molarMasses, 16);
  return JSON.parse(JSON.stringify(value))                              ;
}

export function validateMgoProcessFlowDraft(value         )                                                                                   {
  inspectJson(value, { maxBytes: mgoProcessFlowLimitBytes, maxDepth: 40, maxNodes: 80_000, maxArrayLength: 2048, maxProperties: 64 });
  if (!object(value)) fail('A process-flow input file must contain one object.');
  exact(value, ['scenario', 'context']);
  const checked = checkScenario(value.scenario);
  const context = checkContext(value.context);
  return { draft: { scenario: checked.scenario, context }, summary: { ...checked.summary, declarations: reviewDeclarations(value) } };
}

function inputId(routeId        , scenarioId        )         { return `mgo-process-flow:${routeId}:${scenarioId}`; }
function recordBody(projectId        , route            , draft                     )             {
  return {
    kind: mgoProcessFlowInputKind,
    version: 1,
    id: inputId(String(route.id), draft.scenario.id),
    projectId,
    routeReference: { id: route.id, bindingSHA256: route.bindingSHA256 },
    scenario: draft.scenario                         ,
    context: draft.context                         ,
  };
}

export async function sealMgoProcessFlowInput(projectId        , route            , draftInput         ,
  hashText                                   )                      {
  boundedText(projectId, 200);
  if (!mgoLiteratureRouteReferenceIds.includes(String(route.id)                                                 )) fail('Unknown documentary MgO route identity.');
  if (!await verifyMgoLiteratureRouteReference(route, hashText)) fail('The selected documentary MgO route failed source-bound validation.');
  const { draft } = validateMgoProcessFlowDraft(draftInput);
  const body = recordBody(projectId, route, draft);
  return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
}

export async function verifyMgoProcessFlowInput(value         , hashText                                   )                   {
  try {
    inspectJson(value, { maxBytes: mgoProcessFlowLimitBytes, maxDepth: 40, maxNodes: 80_000, maxArrayLength: 2048, maxProperties: 64 });
    if (!object(value)) return false;
    exact(value, ['kind', 'version', 'id', 'projectId', 'routeReference', 'scenario', 'context', 'bindingSHA256']);
    if (value.kind !== mgoProcessFlowInputKind || value.version !== 1 || typeof value.projectId !== 'string'
      || !object(value.routeReference) || typeof value.routeReference.id !== 'string' || typeof value.routeReference.bindingSHA256 !== 'string'
      || typeof value.bindingSHA256 !== 'string') return false;
    boundedText(value.projectId, 200);
    if (!mgoLiteratureRouteReferenceIds.includes(value.routeReference.id                                                 )) return false;
    sha256Text(value.routeReference.bindingSHA256); sha256Text(value.bindingSHA256);
    const { draft } = validateMgoProcessFlowDraft({ scenario: value.scenario, context: value.context });
    if (value.id !== inputId(value.routeReference.id, draft.scenario.id)) return false;
    const { bindingSHA256: _digest, ...body } = value;
    return await hashText(canonicalPackJson(body)) === value.bindingSHA256;
  } catch { return false; }
}

export async function resolveMgoProcessFlowInputs(authoredRecords                       , projectId        ,
  routes                       , hashText                                   )                                                                                              {
  const candidates = authoredRecords.map((value, index) => ({ value, index })).filter(item => item.value.kind === mgoProcessFlowInputKind);
  const ids = candidates.map(item => typeof item.value.id === 'string' ? item.value.id : 'invalid');
  const duplicates = new Set(ids.filter((id, index) => ids.indexOf(id) !== index));
  const inputs               = [], issues               = [];
  for (const { value, index } of candidates) {
    const issue = (reason        ) => issues.push({ kind: mgoProcessFlowInputKind, position: index, id: typeof value.id === 'string' ? value.id.slice(0, 200) : 'invalid', status: 'invalid', reason });
    if (!await verifyMgoProcessFlowInput(value, hashText)) { issue('Saved process-flow input failed its bounded schema or immutable digest validation; original bytes remain unchanged.'); continue; }
    if (duplicates.has(String(value.id))) { issue('Duplicate process-flow input identity; original bytes remain unchanged.'); continue; }
    if (value.projectId !== projectId) { issue('This copied input is bound to another project; it remains inert and requires an explicit new save.'); continue; }
    const ref = value.routeReference                           ;
    const matching = routes.filter(route => route.id === ref.id && route.bindingSHA256 === ref.bindingSHA256);
    if (matching.length !== 1 || !await verifyMgoLiteratureRouteReference(matching[0], hashText)) { issue('The exact current-project documentary route binding is missing or invalid.'); continue; }
    inputs.push(value);
  }
  return { inputs: Object.freeze(inputs), issues: Object.freeze(issues) };
}

export async function planMgoProcessFlowInputAppend(authoredRecords                       , projectId        ,
  route            , draftInput         , hashText                                   )                                                                      {
  const proposed = await sealMgoProcessFlowInput(projectId, route, draftInput, hashText);
  const priorSameId = authoredRecords.filter(value => value.kind === mgoProcessFlowInputKind && value.id === proposed.id);
  if (priorSameId.length > 1) fail('Duplicate saved process-flow input identity; no record was changed.');
  if (priorSameId.length === 1) {
    if (!await verifyMgoProcessFlowInput(priorSameId[0], hashText) || canonicalPackJson(priorSameId[0]) !== canonicalPackJson(proposed)) {
      fail('A different or invalid process-flow input already uses this identity; original bytes were preserved. Use a new scenario identity.');
    }
    return { record: priorSameId[0], created: false };
  }
  return { record: proposed, created: true };
}
