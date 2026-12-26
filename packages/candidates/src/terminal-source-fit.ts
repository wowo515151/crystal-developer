import type { TerminalDecision, TerminalHypothesis, TerminalRequest } from './terminal-hypotheses.ts';
import type { ProposalBatch } from './proposals.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { freeze } from '../../imports/src/json.ts';
import { teBi2Te3SourceSnapshot, teBi2Te3SourceSnapshotSha256 } from '../../data/src/te-bi2te3-reference.mjs';
import magnesite from '../reference/mgo-magnesite-calcination-analog.json' with { type:'json' };
import salt from '../reference/kcl-confined-evaporation-analog.json' with { type:'json' };

type TerminalView = {
  readonly batch: Pick<ProposalBatch,'candidates'>;
  readonly request: Pick<TerminalRequest,'requiredForm'|'candidateIds'|'templateIds'>;
  readonly decisions: readonly TerminalDecision[];
  readonly hypotheses: readonly TerminalHypothesis[];
  readonly templatePackSHA256: string;
};
type Context = 'magnesite' | 'confined-kcl' | 'electrodeposited-film';
const film=teBi2Te3SourceSnapshot;
const sources=freeze({
  magnesite:{record:magnesite,ratio:{Mg:1,O:1},form:null},
  'confined-kcl':{record:salt,ratio:{K:1,Cl:1},form:null},
  'electrodeposited-film':{record:{source:film.source,point:{material:film.point.material,
    temperature:film.point.temperature,direction:film.point.direction},limits:film.limits,
    snapshotSHA256:teBi2Te3SourceSnapshotSha256},ratio:{Bi:2,Te:3},form:'film'}
} as const);

function guard(valid:unknown):asserts valid {
  if (!valid) throw new TypeError('Terminal context cannot be joined.');
}

// Read already assessed outcomes. This projection has no issuance or admission authority.
export function reviewTerminalSourceFit(terminal:TerminalView,hypothesisId:string,context:Context) {
  guard(typeof context==='string' && Object.hasOwn(sources,context) && typeof hypothesisId==='string' &&
    terminal.hypotheses.length<=16 && terminal.batch.candidates.length<=128 && terminal.decisions.length<=64);
  const hits=terminal.hypotheses.filter(item=>item.id===hypothesisId);
  guard(hits.length===1);
  const h=hits[0];
  const retained=terminal.decisions.filter(d=>d.hypothesisId===hypothesisId);
  guard(retained.length===1 && retained[0].disposition==='retained' &&
    retained[0].candidateId===h.candidateId && retained[0].choiceId===h.choiceId &&
    retained[0].templateId===h.templateId && terminal.request.candidateIds.includes(h.candidateId) &&
    terminal.request.templateIds.includes(h.templateId));
  guard(h.templatePackSHA256===terminal.templatePackSHA256 && /^[a-f0-9]{64}$/.test(h.templatePackSHA256) &&
    h.evidenceKind==='generated-hypothesis' && h.classification==='incomplete');
  const candidates=terminal.batch.candidates.filter(c=>c.id===h.candidateId);
  guard(candidates.length===1);
  const candidate=candidates[0], {recipe,processAssessment,phaseBinding,reaction}=h;
  inspectJson(h.recipe,{maxBytes:1048576,maxDepth:40,maxNodes:40000});
  inspectJson(h.analogs,{maxBytes:1048576,maxDepth:40,maxNodes:40000});
  inspectJson(h.processAssessment,{maxBytes:1048576,maxDepth:40,maxNodes:40000});
  const {outputStateId,checks}=processAssessment;
  const {requiredForm}=terminal.request;
  const source=sources[context];
  inspectJson(candidate.composition,{maxBytes:131072,maxDepth:24,maxNodes:4096});
  inspectJson(reaction,{maxBytes:1048576,maxDepth:40,maxNodes:40000});
  guard(h.precursorConnection.scope==='independent-precursor-routes-without-joint-stock-allocation' &&
    h.unresolved.completeCandidateRoute==='not-established' && h.unresolved.kinetics==='unknown' &&
    h.unresolved.phaseSelectivity==='unknown' && h.unresolved.formationEnergy==='unknown');
  guard(['powder','film','single-crystal','dense-ceramic'].includes(requiredForm) &&
    candidate.id.startsWith('candidate:') && candidate.geometryStatus==='hypothetical_unrelaxed' &&
    candidate.composition.elements.length<=118 && reaction.reactants.length>0 && reaction.reactants.length<=8 &&
    reaction.products.length<=8 && h.conditionsStatus==='inferred-from-template');
  guard(recipe.steps.length<=8 && recipe.states.length<=64 && recipe.outputs.includes(outputStateId));
  const states=new Map(recipe.states.map(s=>[s.id,s]));
  const target=states.get(outputStateId);
  guard(states.size===recipe.states.length && target && target.identity.status==='known' &&
    target.identity.value.compositionId===candidate.composition.id &&
    candidate.phase.compositionId===candidate.composition.id && target.identity.value.phaseId===candidate.phase.id &&
    target.speciesId==='terminal:target:'+candidate.id.slice('candidate:'.length));
  const conversionId=phaseBinding?.conversionSpeciesId??target.speciesId;
  const conversions=recipe.steps.filter(s=>s.reactionId===reaction.id);
  const products=reaction.products.filter(term=>term.kind==='material' && term.species.speciesId===conversionId);
  guard(conversions.length===1 && conversions[0].operation==='chemical-conversion' &&
    products.length===1 && products[0].kind==='material' && products[0].species.composition.id===candidate.composition.id);
  const conversion=conversions[0];
  const start=conversion.outputs.filter(p=>states.get(p.stateId)?.speciesId===conversionId);
  guard(start.length===1 && reaction.direction==='forward');
  let current=start[0].stateId;
  const path=[conversion];
  if (phaseBinding) {
    guard(phaseBinding.finalSpeciesId===target.speciesId && phaseBinding.transferStepIds.length<=7);
    for (const key of phaseBinding.transferStepIds) {
      const step=recipe.steps.find(s=>s.id===key);
      guard(step && !path.includes(step) && !step.reactionId && step.inputs.length===1 &&
        step.outputs.length===1 && step.inputs[0].stateId===current);
      current=step.outputs[0].stateId;
      const state=states.get(current);
      guard(state?.identity.status==='known' && state.identity.value.compositionId===candidate.composition.id &&
        (state.speciesId===conversionId || state.speciesId===target.speciesId));
      path.push(step);
    }
  }
  guard(current===outputStateId && recipe.steps.filter(s=>s.reactionId).length===1 && path.every(step=>step.outputs.every(port=>
    recipe.steps.filter(s=>s.outputs.some(out=>out.stateId===port.stateId)).length===1)));
  guard(phaseBinding || products[0].species.phaseId===candidate.phase.id);
  guard(!phaseBinding || (conversionId.startsWith('terminal:conversion:') &&
    phaseBinding.transferStepIds.length>0 && phaseBinding.status==='conditional-template-binding'));
  const operations=new Set(path.map(s=>s.operation));
  const required=new Set(h.requiredOperationCheck.required);
  if (requiredForm==='film' || requiredForm==='single-crystal') required.add('growth');
  if (requiredForm==='dense-ceramic') required.add('densification');
  const missing=[...required].filter(op=>!operations.has(op) || h.requiredOperationCheck.missing.includes(op));
  const elements=candidate.composition.elements;
  const ratio:Readonly<Record<string,number>>=source.ratio;
  // Only reduced integer records are in scope. No formula normalization or inference.
  const formula=elements.length===Object.keys(ratio).length &&
    new Set(elements.map(e=>e.element)).size===elements.length &&
    elements.every(e=>Object.hasOwn(ratio,e.element) && e.amount===String(ratio[e.element]));
  const form=target.form.status==='known'?target.form.value:null;
  const reasons:string[]=[];
  if (h.templatePackKind==='synthetic-fixture') reasons.push('SYNTHETIC_TEMPLATE_ONLY');
  if (context==='magnesite' && !reaction.reactants.some(t=>t.kind==='material' &&
      t.species.composition.elements.length===3 && new Set(t.species.composition.elements.map(e=>e.element)).size===3 &&
      t.species.composition.elements.every(e=>
        ['Mg:1','C:1','O:3'].includes(e.element+':'+e.amount))))
    reasons.push('CARBONATE_FEED_NOT_BOUND');
  const feed=reaction.reactants[0];
  const fromSolution=reaction.reactants.length===1 && feed.kind==='material' &&
    feed.species.state.status==='known' && ['solution','aqueous'].includes(feed.species.state.value) &&
    feed.species.composition.elements.length===2 &&
    feed.species.composition.elements.some(e=>e.element==='K' && e.amount==='1') &&
    feed.species.composition.elements.some(e=>e.element==='Cl' && e.amount==='1');
  if (context==='confined-kcl' && !fromSolution)
    reasons.push('AQUEOUS_KCL_FEED_NOT_SHOWN');
  if (context==='magnesite' && !reaction.products.some(t=>t.kind==='material' &&
      t.species.state.status==='known' && t.species.state.value==='gas' &&
      t.species.composition.elements.length===2 &&
      t.species.composition.elements.some(e=>e.element==='C' && e.amount==='1') &&
      t.species.composition.elements.some(e=>e.element==='O' && e.amount==='2')))
    reasons.push('CO2_COPRODUCT_NOT_BOUND');
  if (!formula) reasons.push('NOMINAL_COMPOSITION_OUTSIDE_SOURCE');
  if (!form || form!==requiredForm) reasons.push('SELECTED_OUTPUT_FORM_MISMATCH_OR_UNKNOWN');
  if (source.form===null) reasons.push('SOURCE_DOES_NOT_SPECIFY_REQUESTED_PRODUCT_FORM');
  else if (form!==source.form || requiredForm!==source.form) reasons.push('SOURCE_FILM_ONLY');
  for (const name of ['dependency','reaction','phase','form','conditions'] as const) {
    if (checks[name].status!=='pass') reasons.push(name+':'+checks[name].status);
  }
  if (missing.length) reasons.push('MISSING_SELECTED_PATH_OPERATION');
  return freeze(structuredClone({context,source:source.record,hypothesisId,candidateId:h.candidateId,
    templateId:h.templateId,choiceId:h.choiceId,templatePackSHA256:h.templatePackSHA256,analogs:h.analogs,
    requestedForm:requiredForm,outputStateId,outputForm:form,candidatePhaseId:candidate.phase.id,
    phaseBinding:phaseBinding??null,conversionId,reactionId:reaction.id,requiredReactants:reaction.reactants,
    products:reaction.products,conservation:h.conservation,processChecks:checks,
    path:path.map(s=>({stepId:s.id,operation:s.operation,conditions:s.conditions,elapsedSeconds:s.elapsedSeconds})),required:[...required],missing,
    precursorDemands:h.precursorConnection.exactDemands,templateConditions:reaction.conditions,
    routeScope:h.precursorConnection.scope,precursorStatus:h.precursorConnection.status,
    nominalComposition:formula?'exact-reduced-formula-only':'unresolved',conditionsStatus:h.conditionsStatus,
    sourceRouteGap:context==='magnesite'?'MIXED_ORE_AND_INFERRED_CO2_ONLY':
      context==='confined-kcl'?'SOLUTION_EVAPORATION_NOT_ELEMENTAL_CONVERSION':'FILM_PROPERTY_POINT_NOT_A_DEPOSITION_RECIPE',
    phaseEvidence:'candidate-phase-unverified',unresolved:h.unresolved,
    missingEvidence:['reaction-specific-conditions','kinetics','formation-energy','phase-selectivity','accepted-yield',
      ...(context==='magnesite'?['atmosphere','gas-measurement']:context==='confined-kcl'?
        ['solution-production','dwell-time','independent-phase-measurement']:['deposition-conditions','unique-specimen'])],
    reasons,status:reasons.length?'blocked':'context-only',sourceTransfer:false,completeRoute:false,
    evidenceAuthority:'supplied-view-only',candidateAdmission:false,terminalTemplateAdmission:false,
    acceptedYield:null,acceptedCost:null,physicalQualification:false}));
}
