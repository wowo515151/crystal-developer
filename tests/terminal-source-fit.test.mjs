import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import { reviewTerminalSourceFit } from '../packages/candidates/src/terminal-source-fit.ts';
import { assessMgoMagnesiteCalcinationContext } from '../packages/chains/src/mgo-magnesite-calcination-context.mjs';

const packBytes=readFileSync(new URL('../packages/candidates/reference/terminal-demo-v2.json',import.meta.url));
const pack=JSON.parse(packBytes), templatePackSHA256=createHash('sha256').update(packBytes).digest('hex');
assert.equal(templatePackSHA256,'33e0511bc98c1093087d2c4296c4456352bc1c7e66e116181a1285c55efdc201');

// Inert field projection of the authored demonstration. No proposal, balance or process service runs.
function fixture() {
  const template=structuredClone(pack.templates[0]), choice=template.choices[0], recipe=choice.recipe;
  const composition=choice.phaseBinding.conversionProduct.composition;
  const target=recipe.states.find(s=>s.id===choice.targetOutputStateId);
  const phase={id:target.identity.value.phaseId,compositionId:composition.id};
  const candidate={id:'candidate:control',geometryStatus:'hypothetical_unrelaxed',composition,phase};
  const intermediate=choice.phaseBinding.conversionProduct,finalSpeciesId='terminal:target:control';
  intermediate.speciesId='terminal:conversion:control';
  for (const state of recipe.states) {
    if(state.speciesId===choice.targetSpeciesId) state.speciesId=finalSpeciesId;
    if(state.speciesId==='demo:converted') state.speciesId=intermediate.speciesId;
  }
  const checks=Object.fromEntries(['dependency','reaction','phase','form','conditions'].map(k=>[k,{status:'unknown',reasons:[]}]));
  const h={id:'control',candidateId:candidate.id,templateId:template.id,choiceId:choice.id,templatePackSHA256,
    templatePackKind:'synthetic-fixture',evidenceKind:'generated-hypothesis',classification:'incomplete',analogs:template.analogs,
    conditionsStatus:'inferred-from-template',recipe,processAssessment:{outputStateId:target.id,checks},
    reaction:{id:recipe.steps[0].reactionId,direction:'forward',reactants:choice.reactants,
      products:[{kind:'material',species:{...intermediate,speciesId:finalSpeciesId,phaseId:phase.id},coefficient:'1'}],conditions:template.conditions},
    phaseBinding:{conversionSpeciesId:intermediate.speciesId,finalSpeciesId,transferStepIds:choice.phaseBinding.transferStepIds,
      status:'conditional-template-binding'},requiredOperationCheck:{required:choice.requiredOperations,missing:[]},
    precursorConnection:{status:'budget-not-evaluated',scope:'independent-precursor-routes-without-joint-stock-allocation'},
    unresolved:{kinetics:'unknown',phaseSelectivity:'unknown',formationEnergy:'unknown',completeCandidateRoute:'not-established'}};
  const decision={candidateId:h.candidateId,templateId:h.templateId,choiceId:h.choiceId,hypothesisId:h.id,disposition:'retained'};
  return {batch:{candidates:[candidate]},request:{requiredForm:'powder',candidateIds:[h.candidateId],templateIds:[h.templateId]},
    decisions:[decision],templatePackSHA256,hypotheses:[h]};
}
const view=(record,context='confined-kcl')=>reviewTerminalSourceFit(record,'control',context);
test('authored solution observation cannot promote the elemental demonstration',()=>{
  const value=fixture(),before=structuredClone(value);
  const row=view(value);
  assert.equal(row.source.source.doi,'10.1038/srep30856');
  assert.equal(row.source.observation.dwellSeconds,null);
  assert.equal(row.nominalComposition,'exact-reduced-formula-only');
  assert(row.reasons.includes('AQUEOUS_KCL_FEED_NOT_SHOWN'));
  assert(row.reasons.includes('SYNTHETIC_TEMPLATE_ONLY'));
  assert.deepEqual(row.path.map(s=>s.operation),['chemical-conversion','thermal-treatment']);
  assert.equal(row.sourceTransfer,false);
  assert.equal(row.acceptedCost,null);
  assert.deepEqual(value,before);
  assert(Object.isFrozen(row.source.observation));
});
test('ore, salt and film preserve source attribution and distinct gaps under nonmatching transfers',()=>{
  const value=fixture(),ore=view(value,'magnesite'),film=view(value,'electrodeposited-film');
  const {feedPhase,feedForm,productPhase,temperatureC,dwellSeconds,atmosphere}=ore.source.observation;
  const check=assessMgoMagnesiteCalcinationContext({feedPhase,feedForm,productPhase,temperatureC,dwellSeconds,atmosphere});
  assert.equal(check.source.doi,ore.source.source.doi);
  assert.equal(check.source.license,ore.source.source.license);
  assert.equal(check.mismatches.length,0);
  assert.equal(ore.source.limits.gasMeasurement,null);
  assert(ore.reasons.includes('CO2_COPRODUCT_NOT_BOUND'));
  assert(ore.reasons.includes('CARBONATE_FEED_NOT_BOUND'));
  assert.equal(film.source.source.doi,'10.1038/srep19129');
  assert.equal(film.source.point.temperature.value,300);
  assert(film.reasons.includes('SOURCE_FILM_ONLY'));
  for(const row of [ore,film]){
    assert.equal(row.status,'blocked');
    assert.equal(row.completeRoute,false);
    assert(row.missingEvidence.includes('kinetics'));
    assert(row.missingEvidence.includes('phase-selectivity'));
    assert(row.reasons.includes('NOMINAL_COMPOSITION_OUTSIDE_SOURCE'));
  }
});
test('off-path operations and alternate products do not satisfy the selected output',()=>{
  for(const [requiredForm,op] of [['film','growth'],['single-crystal','growth'],['dense-ceramic','densification']]){
    const f=fixture();f.request.requiredForm=requiredForm;
    f.hypotheses[0].recipe.steps.push({id:'unrelated',operation:op,inputs:[],outputs:[]});
    const row=view(f);
    assert(row.missing.includes(op));
    assert(row.reasons.includes('SELECTED_OUTPUT_FORM_MISMATCH_OR_UNKNOWN'));
    assert.equal(row.acceptedYield,null);
  }
  const f=fixture();f.hypotheses[0].recipe.states.at(-1).form.value='wafer';
  assert(view(f,'electrodeposited-film').reasons.includes('SOURCE_FILM_ONLY'));
  f.request.requiredForm='wafer';
  assert.throws(()=>view(f));
});
test('wrong choice joins, phase substitution, broken conversion and summary upgrades fail closed',()=>{
  for(const change of [h=>h.choiceId='different',h=>h.processAssessment.outputStateId='state:k',h=>h.recipe.states.at(-1).identity.value.phaseId='other',
    h=>h.phaseBinding.transferStepIds=[],h=>h.phaseBinding.finalSpeciesId='demo:target',h=>h.reaction.id='other',
    h=>h.reaction.products=[],h=>h.reaction.direction='reverse',h=>h.templatePackSHA256='0'.repeat(64),
    h=>h.recipe.steps[1].inputs[0].stateId='state:cl',h=>h.unresolved.kinetics='known']){
    const f=fixture();change(f.hypotheses[0]);assert.throws(()=>view(f));
  }
  const f=fixture();f.hypotheses.push(structuredClone(f.hypotheses[0]));assert.throws(()=>view(f));
  assert.throws(()=>view(fixture(),'unknown'));
});
