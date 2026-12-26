// Inert, one-way view of retained evidence. A consistent digest does not
// authenticate the submitter or create a run, model, replay or resume handle.
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';

const generated = 'generated-discovery-campaign@1';
const histogram = ['synthetic-finite-point-chain-a@1', 'acquired-finite-point-chain-a@1'];
const models = { photovoltaic: 'pv', thermoelectric: 'te', ceramic: 'ceramic' };
const digest = value => sha256Text(canonical(value));
const equal = (a, b) => canonical(a) === canonical(b);
const pin = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const check = ok => { if (!ok) throw Object.assign(Error('Campaign claims do not reconcile.'), { code: 'INVALID_COVERAGE' }); };
function active(signal) {
  if (signal?.aborted) throw Object.assign(Error('Cancelled.'), { code: 'CANCELLED' });
}
function token(name) {
  check(typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,159}$/.test(name));
  return name;
}
const code = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,119}$/.test(value) ? value : 'REASON_NOT_CODED';
function count(rows, field) {
  const table = new Map();
  for (const row of rows) table.set(row[field], (table.get(row[field]) ?? 0) + 1);
  return Object.fromEntries(table);
}
function oneToOne(rows) {
  check(Array.isArray(rows));
  const map = new Map(rows.map(row => [token(row.id),row]));
  check(map.size === rows.length);
  return map;
}
function summarize(rows) {
  const completed = rows.filter(r => r.completed).length;
  return { requested: rows.length, retrieved: rows.filter(r => r.retrieved).length,
    eligible: rows.filter(r => r.eligible).length, attempted: rows.filter(r => r.attempted).length,
    completed, outcomes: count(rows, 'status'), convergence: null, independentlyValidated: null,
    sampling: rows.length < 2 ? 'under-sampled' : 'independence-not-established' };
}
function bucket(rows, dimensions, summary) {
  const groups = new Map();
  for (const row of rows) {
    const key = Object.fromEntries(dimensions.map(d => [d, row[d]]));
    const k = canonical(key);
    if (!groups.has(k)) groups.set(k, { key, rows: [] });
    groups.get(k).rows.push(row);
  }
  return [...groups.values()].map(g => ({ ...g.key, ...summary(g.rows) }));
}

async function geometry(e) {
  const { manifest: m, rows } = e;
  const acquired = e.schemaVersion === 2;
  check([1,2].includes(e.schemaVersion) && m.schemaVersion === e.schemaVersion &&
    m.method === histogram[+acquired] && pin(m.methodBundleSHA256) && await digest(m) === e.manifestSHA256 &&
    e.scope === (acquired ? 'acquired-finite-point-distances' : 'synthetic-finite-point-distances'));
  check(rows.length<=256 && m.entries.length<=256);
  const byId = oneToOne(rows);
  check(rows.length === m.entries.length && rows.every((r,i) => r.id === m.entries[i].id &&
    ['succeeded','validation-failed','operator-failed','duplicate','cancelled','skipped'].includes(r.status) &&
    pin(r.inputSHA256) && pin(r.definitionSHA256)));
  const keys=new Map();
  for (const [i,row] of rows.entries()) {
    const item=m.entries[i];
    check(row.inputSHA256===await digest(item.geometry) && row.definitionSHA256===await digest(item.definition));
    const key=await digest({coordinatesAngstrom:item.geometry.coordinatesAngstrom,siteLabels:item.geometry.siteLabels,
      dimensionality:item.geometry.source.dimensionality,definitionSHA256:row.definitionSHA256});
    if(row.status==='duplicate') check(keys.has(key) && row.duplicateOf===keys.get(key));
    else { check(!keys.has(key) && !row.duplicateOf); keys.set(key,row.id); }
    const artifact=row.result?.outputs?.[0]?.artifact;
    if(row.status==='succeeded') check(row.result.outputs.length===1 && pin(artifact?.sha256) && artifact.sha256===await digest(artifact.value));
    else check(!artifact);
  }
  check(e.schemaVersion===1 || m.acquisition?.projectionMethod==='pubchem-v2000-finite-points@1');
  const actual = count(rows, 'status');
  for (const key of ['succeeded','validation-failed','operator-failed','duplicate','cancelled','skipped'])
    check(e.counts[key] === (actual[key] ?? 0));
  let input;
  if (acquired) {
    const a = m.acquisition;
    check(await digest(a.capture) === a.captureSHA256 && await digest(a.study) === a.studySHA256 &&
      equal(a.study.capture,a.capture) && a.study.captureSHA256 === a.captureSHA256 &&
      equal(a.study.selection, a.selection) && a.rows.length === a.capture.records.length &&
      a.rows.length === e.acquiredCoverage.length && a.rows.length <= 256);
    input = a.rows.map((r,i) => {
      const c = a.capture.records[i], run = byId.get('cid' + r.cid), saved = e.acquiredCoverage[i];
      check(c.cid === r.cid && ['eligible','unavailable','ineligible'].includes(r.state) &&
        ('unavailable' in c) === (r.state === 'unavailable') && !!run === (r.state === 'eligible') &&
        r.sourceSHA256 === (pin(c.sha256) ? c.sha256 : null));
      const expected = { cid:r.cid,sourceSHA256:r.sourceSHA256,status:run?.status ?? r.state,reason:run?.code ?? r.reason,
        inputSHA256:run?.inputSHA256 ?? null,definitionSHA256:run?.definitionSHA256 ?? null,
        artifactSHA256:run?.result?.outputs[0]?.artifact?.sha256 ?? null,selected:a.selection.cid === r.cid };
      check(equal(saved,expected));
      return { key:'cid' + token(r.cid), source:'pubchem-sdf', sourceSHA256:r.sourceSHA256, class:c.dimension === 2?'2d':c.dimension===3?'3d':'unknown',
        retrieved:r.state !== 'unavailable', run, status:expected.status, selected:expected.selected, artifactSHA256:expected.artifactSHA256 };
    });
    check((a.capture.schemaVersion===1 || (a.capture.schemaVersion===2 && equal(a.capture.cids,a.rows.map(x=>x.cid)))) && equal(input.filter(r=>r.run).map(r=>r.key),rows.map(r=>r.id)));
    check(new Set(input.map(r=>r.key)).size === input.length && input.filter(r=>r.run).length === rows.length);
  } else {
    check(!m.acquisition && !e.acquiredCoverage && rows.length <= 256);
    input = rows.map((run,i) => {
      const src = m.entries[i].geometry.source;
      check(src.representation.startsWith('synthetic:') && pin(src.sha256) && src.dimensionality==='finite-3d');
      return { key:run.id, source:'authored', sourceSHA256:src.sha256 ?? null, class:src.dimensionality ?? 'unknown',
        retrieved:false, run, status:run.status, selected:null, artifactSHA256:run.result?.outputs[0]?.artifact?.sha256 ?? null };
    });
  }
  const requests = input.map(({run,...row},index) => {
    const status = row.status;
    if(row.source==='authored') check(['finite-3d','finite-2d'].includes(row.class));
    check(status==='succeeded' || row.artifactSHA256===null);
    if (row.source==='authored') check(['finite-3d','finite-2d'].includes(row.class));
    const eligible = !!run && status !== 'validation-failed';
    if (status === 'succeeded') check(pin(row.artifactSHA256));
    if (status === 'duplicate') check(byId.has(run.duplicateOf));
    return { ...row, index, method:m.method, executionId:run?.id ?? null, inputSHA256:run?.inputSHA256 ?? null,
      definitionSHA256:run?.definitionSHA256 ?? null, duplicateOf:run?.duplicateOf ?? null, eligible,
      attempted:eligible && !['skipped','duplicate'].includes(status), completed:status === 'succeeded',
      reason:run?.code ? code(run.code) : status === 'succeeded' ? null : status };
  });
  return { requests, byClass:bucket(requests,['method','source','class'],summarize), totals:summarize(requests),
    coverageUnit:acquired?'requested-CID':'authored-entry', captureSHA256:m.acquisition?.captureSHA256 ?? null,
    studySHA256:m.acquisition?.studySHA256 ?? null, methodBundleSHA256:m.methodBundleSHA256,
    orbitalCoverage:'unsupported-finite-point-distance-only' };
}

function modelReasons(domain, receipt) {
  if (!receipt) return [];
  const assessment=receipt.assessment;
  if (domain==='photovoltaic' && !assessment)
    return [{ metric:'features', status:'abstain', reason:'NATIVE_FEATURES_ABSTAINED' }];
  check(assessment.inputSHA256===receipt.inputSHA256);
  if (domain==='photovoltaic') return Object.entries(assessment.outputs).map(([metric,r]) =>
    ({metric:token(metric),status:token(r.status),reason:r.reason ? code(r.reason):null}));
  const items=assessment.models.flatMap(m=>{
    check(pin(m.modelSHA256));
    if (!m.outputs.length) return [{modelSHA256:m.modelSHA256,metric:null,status:'abstain',
      reason:code((m.abstention ?? m.predictionAbstention ?? m.features?.reasons)?.[0])}];
    return m.outputs.map(r=>({modelSHA256:m.modelSHA256,metric:token(r.metric),status:token(r.status),reason:r.reason?code(r.reason):null}));
  });
  if (domain==='thermoelectric') for (const key of ['powerFactor','zt']) {
    const r=assessment[key];
    items.push({metric:key,status:token(r.status),reason:r.reason?code(r.reason):null});
  }
  return items;
}

function terminalReview(row, ids) {
  const t=row.terminal, empty={status:t?.status ?? 'not-bound',attempts:[],unvisited:null};
  if (!t) return empty;
  check(['evaluated','failed','not-run'].includes(t.status));
  const eligible=row.decisions.filter(d=>d.candidateId && d.outcome!=='duplicate').map(d=>d.candidateId).sort();
  check(equal(t.selectedCandidateIds,eligible.slice(0,8)) &&
    equal(t.excludedCandidateIds,[...ids].filter(id=>!t.selectedCandidateIds.includes(id)).sort()));
  if (t.status!=='evaluated') {
    check(t.status===(eligible.length?'failed':'not-run'));
    return {...empty,reason:code(t.reason)};
  }
  const terminal=t.result.terminal, { accounting:a }=terminal;
  check(eligible.length && equal(terminal.batch,row.proposal.batch) && pin(t.result.executionSHA256) &&
    a.visited===terminal.decisions.length && Number.isSafeInteger(a.unvisited) && a.unvisited>=0);
  const hypotheses=oneToOne(terminal.hypotheses);
  const keys=new Set();
  const attempts=terminal.decisions.map(d=>{
    const key=canonical([d.candidateId,d.templateId,d.choiceId]);check(!keys.has(key));keys.add(key);
    check(t.selectedCandidateIds.includes(d.candidateId));
    check(t.selectedCandidateIds.includes(d.candidateId));
    check(['retained','outside-domain','balance-ambiguous','balance-sign-incompatible','balance-unsupported','balance-invalid','duplicate','cancelled'].includes(d.disposition));
    const h=hypotheses.get(d.hypothesisId);
    if (d.disposition==='retained') {
      check(h && h.candidateId===d.candidateId && h.templateId===d.templateId && h.choiceId===d.choiceId);
      hypotheses.delete(h.id);
    } else check(!h && !d.hypothesisId);
    return {candidateId:d.candidateId,templateId:token(d.templateId),choiceId:token(d.choiceId),
      outcome:token(d.disposition),hypothesisId:d.hypothesisId ?? null,
      connection:h?token(h.precursorConnection.status):null,validation:'not-evaluated'};
  });
  check(!hypotheses.size && a.retained===terminal.hypotheses.length);
  return {status:t.status, executionSHA256:t.result.executionSHA256, attempts, unvisited:a.unvisited, stop:token(a.stop),
    dispositions:count(attempts,'outcome'), packSHA256:terminal.templatePackSHA256, method:token(terminal.method)};
}

async function generatedReport(e, points) {
  const {request,rows,accounting}=e;
  if (e.terminalBinding) check(await digest(e.terminalBinding.configuration)===e.terminalBinding.configurationSHA256);
  check(e.scope==='hypothetical-unqualified' && request.method===e.method && request.entries.length>0 &&
    request.entries.length<=12 && rows.length===request.entries.length && await digest(request)===e.requestSHA256);
  oneToOne(request.entries);
  const seen=new Map(), decisions=[], requests=[], study=[];
  let priorPending=false;
  for (const [index,entry] of request.entries.entries()) {
    const row=rows[index], {id,domain,selection}=entry;
    check(Object.hasOwn(models,domain) && row.id===id && row.domain===domain &&
      row.requestSHA256===await digest({method:e.method,entry}) &&
      ['complete','failed','pending','cancelled'].includes(row.status));
    const summary={index,entryId:id,method:e.method,domain,parentId:token(selection.parentId),policyId:token(selection.policyId),
      runId:token(selection.runId), requestSHA256:row.requestSHA256,source:'hypothetical-from-declared-prototype',
      status:row.status,reason:row.reason===null?null:code(row.reason),retrieved:null,eligible:null,
      attempted:!['pending'].includes(row.status),completed:row.status==='complete',visited:0,unvisited:null};
    check(!priorPending || row.status==='pending');
    priorPending=['pending','cancelled'].includes(row.status);
    requests.push(summary);
    if (!summary.completed) {
      check(row.reason===({failed:'SELECTION_OR_GENERATION_UNAVAILABLE',pending:'CANCELLED_BEFORE_START',
        cancelled:'CANCELLED_BEFORE_PUBLICATION'})[row.status]);
      check(row.proposal===null && !row.decisions.length && !row.terminal);
      continue;
    }
    const {batch,operatorReceipt}=row.proposal, a=batch.accounting, {totalTuples,offset}=batch.traversal;
    check(row.reason===(a.unvisitedTuples?'UNVISITED_'+a.stop:null));
    check(pin(row.proposal.executionSHA256) && row.proposal.executionSHA256===await digest(batch) &&
      batch.method==='ordered-whole-site-substitution-v1' && batch.traversal.method==='mixed-radix-cyclic-offset-v1');
    check(batch.runId===selection.runId && batch.seed===selection.seed && operatorReceipt.parentId===selection.parentId &&
      operatorReceipt.policyId===selection.policyId && pin(operatorReceipt.prototypeSHA256) && pin(operatorReceipt.policySHA256) &&
      Number.isSafeInteger(totalTuples) && totalTuples>0 && Number.isSafeInteger(offset) && offset>=0 && offset<totalTuples &&
      a.visitedTuples===batch.decisions.length && a.unvisitedTuples===totalTuples-a.visitedTuples &&
      a.unvisitedTuples>=0 && a.retained===batch.candidates.length && row.decisions.length===a.visitedTuples &&
      a.visitedTuples<=selection.budget.maxTuples && a.retained<=selection.budget.maxCandidates &&
      a.siteVisits<=selection.budget.maxSiteVisits && (a.unvisitedTuples===0?['cancelled','complete'].includes(a.stop):
      ['tuple-budget','candidate-budget','site-budget','cancelled'].includes(a.stop)));
    for (const [slot,disposition] of Object.entries({retained:'retained', unchangedSource:'unchanged-source',
      duplicates:'duplicate',compositionLimited:'composition-limit',cancelledTuples:'cancelled'}))
      check(a[slot]===batch.decisions.filter(d=>d.disposition===disposition).length);
    if(a.stop==='candidate-budget') check(a.retained===selection.budget.maxCandidates);
    if(a.stop==='tuple-budget') check(a.visitedTuples===selection.budget.maxTuples);
    const generated=oneToOne(batch.candidates), local=new Map();
    for(const c of batch.candidates) check(c.geometryStatus==='hypothetical_unrelaxed' && c.structure.phaseId===c.phase.id &&
      c.generation.runId===selection.runId && c.generation.seed===selection.seed);
    for (const [i,d] of row.decisions.entries()) {
      const step=batch.decisions[i], cid=d.candidateId, candidate=generated.get(cid);
      check(equal(step,d.decision) && step.traversalIndex===i && step.tupleIndex===(offset+i)%totalTuples);
      check(typeof d.reason==='string' && d.reason.length>0 && d.reason.length<180);
      const receipt=d[models[domain]];
      let duplicateOf=null;
      if (step.disposition==='retained') {
        check(candidate && step.candidateId===cid && pin(step.fingerprint) &&
          candidate.generation.fingerprint===step.fingerprint && candidate.generation.traversalIndex===i &&
          candidate.generation.tupleIndex===step.tupleIndex && candidate.generation.parent.prototypeSHA256===operatorReceipt.prototypeSHA256 &&
          candidate.generation.parent.policySHA256===operatorReceipt.policySHA256 &&
          candidate.generation.parent.prototypeId===selection.parentId);
        check(!local.has(step.fingerprint));
        local.set(step.fingerprint,{entryId:id,traversalIndex:i,candidateId:cid});
        const prior=seen.get(domain+':'+step.fingerprint);
        if (prior) {check(d.outcome==='duplicate'); duplicateOf=prior;}
        else {
          check(['missing-evidence','assessed','assessment-failed'].includes(d.outcome));
          seen.set(domain+':'+step.fingerprint,{entryId:id,traversalIndex:i,candidateId:cid});
        }
        generated.delete(cid);
      } else {
        const mapping={'unchanged-source':'unchanged-source','composition-limit':'out-of-domain',duplicate:'duplicate',cancelled:'cancelled'};
        check(Object.hasOwn(mapping,step.disposition) && d.outcome===mapping[step.disposition] && cid===null);
        if (step.disposition==='duplicate') {
          duplicateOf=local.get(step.fingerprint);
          check(duplicateOf && duplicateOf.candidateId===step.duplicateOf);
        }
      }
      check(['pv','te','ceramic'].filter(field=>Object.hasOwn(d,field)).length===(d.outcome==='assessed'?1:0));
      if (d.outcome==='assessed') check(receipt?.candidateId===cid && pin(receipt.geometrySHA256) && pin(receipt.inputSHA256) &&
        receipt.geometrySHA256===await digest(candidate.structure));
      const binding=domain==='photovoltaic'?e.pvBinding:domain==='thermoelectric'?e.teBinding:e.ceramicBinding;
      if (cid && !duplicateOf) check(!!binding === (d.outcome!=='missing-evidence'));
      if (receipt) {
        const input={composition:candidate.composition,phase:candidate.phase,structure:candidate.structure,
          conditions:domain==='photovoltaic'?e.pvBinding?.conditions:receipt.assessment?.conditions,context:receipt.assessment?.context};
        if (domain==='photovoltaic') check(binding.modelSHA256===receipt.modelSHA256 && pin(receipt.modelSHA256) &&
          (!receipt.assessment || [candidate.structure.id,candidate.composition.id].includes(receipt.assessment.candidateId)));
        else check(await digest(input)===receipt.inputSHA256 && equal(binding.models.map(m=>m.modelSHA256),receipt.assessment.models.map(m=>m.modelSHA256)));
      }
      if (step.disposition!=='retained') check(d.reason===step.disposition);
      else if (duplicateOf) check(d.reason==='DUPLICATE_REPRESENTED_CELL');
      else if (d.outcome==='missing-evidence') check(d.reason===({
        photovoltaic:'CANDIDATE_BOUND_PV_MODEL_AND_FEATURES_MISSING',
        thermoelectric:'CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING',
        ceramic:'CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING'
      })[domain]);
      else {
        const prefix=domain==='photovoltaic'?'PV':domain==='thermoelectric'?'TE':'CERAMIC';
        check(d.reason===(d.outcome==='assessment-failed'?'NATIVE_'+prefix+'_ASSESSMENT_FAILED':
          domain==='photovoltaic' && !receipt.assessment?'NATIVE_FEATURES_ABSTAINED':'NATIVE_'+prefix+'_ASSESSMENT'));
      }
      const modelRows=Object.keys(d).filter(k=>['te','ceramic','pv'].includes(k));
      check(d.outcome==='assessed'?modelRows.length===1 && modelRows[0]===models[domain]:!modelRows.length);
      if(receipt?.assessment && domain!=='photovoltaic')
        check(await digest({conditions:receipt.assessment.conditions,context:receipt.assessment.context})===binding.contextSHA256);
      const metricRows=modelReasons(domain,receipt);
      if (receipt) check(metricRows.length>0);
      const outcome={entryId:id,domain,traversalIndex:i,tupleIndex:step.tupleIndex,candidateId:cid,
        disposition:step.disposition,outcome:d.outcome,reason:step.disposition==='retained'?code(d.reason):step.disposition,duplicateOf,
        fingerprint:step.fingerprint ?? null,studyIndex:domain==='ceramic'?null:study.length,
        assessed:d.outcome==='assessed',attempted:['assessed','assessment-failed'].includes(d.outcome),
        metrics:metricRows,conditionPoints:[],geometrySHA256:receipt?.geometrySHA256??null,inputSHA256:receipt?.inputSHA256??null,
        modelBinding:domain==='photovoltaic'?e.pvBinding?.modelSHA256??null:
          (domain==='ceramic'?e.ceramicBinding:e.teBinding)?.models.map(m=>m.modelSHA256)??null};
      decisions.push(outcome);
      if (domain!=='ceramic') study.push({outcome,candidate,receipt});
    }
    check(!generated.size && !!row.terminal===!!e.terminalBinding);
    if (row.terminal?.status==='evaluated') check(row.terminal.result.executionSHA256===await digest(row.terminal.result.terminal));
    const attempts=terminalReview(row,batch.candidates.map(c=>c.id));
    for(const q of decisions.filter(r=>r.entryId===id)) {
      const branch=attempts.attempts.filter(d=>d.candidateId===q.candidateId);
      q.terminal = !q.candidateId ? 'no-candidate' : q.outcome==='duplicate' ? 'duplicate' : !row.terminal ? 'not-bound':
        row.terminal.excludedCandidateIds.includes(q.candidateId)?'candidate-limit':attempts.status!=='evaluated'?attempts.status:
        !branch.length?'not-visited':branch.some(d=>d.hypothesisId)?'hypothesis-only':'no-hypothesis';
      q.terminalAttempts=branch.length;
    }
    Object.assign(summary,{visited:a.visitedTuples,unvisited:a.unvisitedTuples,totalTuples,stop:a.stop,
      prototypeSHA256:operatorReceipt.prototypeSHA256,policySHA256:operatorReceipt.policySHA256,
      operationSHA256:row.proposal.executionSHA256,terminal:attempts});
  }
  check(request.entries.every((q,i)=>q.id===requests[i].entryId));
  for (const state of ['complete','failed','pending','cancelled']) check(accounting[state]===rows.filter(r=>r.status===state).length);
  check(accounting.requested===requests.length && accounting.generated===decisions.filter(d=>d.candidateId).length &&
    accounting.unvisitedTuples===requests.reduce((n,r)=>n+(r.unvisited ?? 0),0));
  const joins=new Set();
  check(new Set(points.map(p=>p.identity.index)).size<=8);
  for (const [ordinal,point] of points.entries()) {
    const key=point.identity, target=study[key.index];
    check(Number.isSafeInteger(key.index) && target?.candidate && target.outcome.outcome!=='duplicate');
    const {candidate:c,receipt:r,outcome}=target, t=key.condition, pv=outcome.domain==='photovoltaic';
    check(t.temperatureK>0 && t.temperatureK<=5000 && typeof t.temperatureK==='number' && (pv ?
      ['finite-band','fixed-model'].includes(t.route) && typeof t.thicknessM==='number' && t.thicknessM>0 && t.thicknessM<=1 :
      ['n-type','p-type'].includes(t.carrierType) && ['xx','yy','zz'].includes(t.component) &&
      typeof t.densityCm3==='number' && t.densityCm3>0 && t.densityCm3<=1e90));
    const identity={campaignSHA256:e.evidenceSHA256,index:key.index,candidateId:c.id,phaseId:c.phase.id,
      structureId:c.structure.id,fingerprint:c.generation.fingerprint,geometrySHA256:r?.geometrySHA256??null,
      inputSHA256:r?.inputSHA256??null,condition:pv?{route:t.route,temperatureK:t.temperatureK,thicknessM:t.thicknessM}:
        {carrierType:t.carrierType,component:t.component,temperatureK:t.temperatureK,densityCm3:t.densityCm3}};
    check(c.geometryStatus==='hypothetical_unrelaxed' && c.structure.phaseId===c.phase.id && equal(identity,key) && !joins.has(canonical(key)));
    joins.add(canonical(key));
    outcome.conditionPoints.push({ordinal,identity,status:token(point.evidence.status),
      reason:point.evidence.reason?code(point.evidence.reason):null, independentValidation:null});
  }
  const byClass=bucket(requests,['method','domain','source','parentId','policyId'],group=>{
    const subset=decisions.filter(d=>group.some(r=>r.entryId===d.entryId));
    return {...summarize(group),retrieved:null,eligible:null,issuedCandidates:subset.filter(d=>d.candidateId).length,
      visits:subset.length,unvisited:group.reduce((n,r)=>n+(r.unvisited??0),0),
      unresolvedTupleDomains:group.filter(r=>r.unvisited===null).length,
      stopCauses:count(group.filter(r=>r.unvisited>0),'stop'),
      independentCells:subset.filter(d=>d.candidateId && d.outcome!=='duplicate').length,
      independentValidation:null,
      attemptedAssessments:subset.filter(d=>d.attempted).length,settledAssessments:subset.filter(d=>d.assessed).length,
      terminalStates:count(subset,'terminal'),metricStates:count(subset.flatMap(r=>r.metrics),'status'),
      terminalReasons:count(group.flatMap(r=>r.terminal?.attempts??[]),'outcome'),
      conditionStates:count(subset.flatMap(d=>d.conditionPoints),'status'),
      conditionReasons:count(subset.flatMap(d=>d.conditionPoints).filter(p=>p.reason),'reason'),
      metricReasons:count(subset.flatMap(r=>r.metrics).filter(m=>m.reason),'reason'),
      lossesAndSettlements:count(subset,'outcome'),unknowns:count(subset.filter(d=>!d.assessed),'reason'),
      conditionPoints:subset.reduce((n,r)=>n+r.conditionPoints.length,0)};
  });
  return {requests,decisions,byClass,coverageUnit:'declared-entry',totals:{...summarize(requests),retrieved:null,eligible:null},
    bindingHashes:await Promise.all(['pvBinding','teBinding','ceramicBinding','terminalBinding'].map(async field=>
      ({field,digest:e[field]?await digest(e[field]):null}))),
    byDomain:bucket(requests,['method','domain'],group=>{
      const visits=decisions.filter(d=>group.some(r=>r.entryId===d.entryId));
      return { ...summarize(group),retrieved:null,eligible:null,visits:visits.length,
        reportedOutcomes:count(visits,'outcome'),assessmentAttempts:visits.filter(d=>d.attempted).length,
        assessed:visits.filter(d=>d.assessed).length,terminalStates:count(visits,'terminal') };
    }),requestedStudyPoints:points.length};
}

export async function reportDiscoveryAttrition(input, signal) {
  active(signal);
  inspectJson(input,{maxBytes:16*1024*1024,maxDepth:70,maxNodes:300000,maxArrayLength:10000,maxProperties:512});
  const {evidence,studyRows=[],studyPlan}=JSON.parse(JSON.stringify(input));
  check(Object.keys(input).every(k=>['evidence','studyRows','studyPlan'].includes(k)) &&
    Array.isArray(studyRows) && studyRows.length<=64);
  const {evidenceSHA256,...body}=evidence;
  check(pin(evidenceSHA256) && await digest(body)===evidenceSHA256);
  check(!Object.hasOwn(evidence,'method') || evidence.method===generated);
  // Compare against identities retained before reading any results. Without that
  // independent sequence, only the supplied order can be reported.
  if (studyPlan!==undefined) {
    check(evidence.method===generated && studyPlan?.campaignSHA256===evidenceSHA256 &&
      Object.keys(studyPlan).length===2 && Array.isArray(studyPlan.identities) &&
      studyRows.length>0 && studyRows.length===studyPlan.identities.length);
    for (const [ordinal,identity] of studyPlan.identities.entries()) {
      check(equal(identity,studyRows[ordinal]?.identity));
    }
  }
  const derived=evidence.method===generated ? await generatedReport(evidence,studyRows) : await geometry(evidence);
  if (!evidence.method) check(studyRows.length===0);
  active(signal);
  const report={schemaVersion:1,evidenceSHA256,trust:'supplied-inert-unverified',resumable:false,scientificQualification:false,sourceMethod:generated===evidence.method?generated:evidence.manifest.method,
    studyOrder:studyPlan?'matched-plan':studyRows.length?'supplied-only':'absent',
    independentValidation:'unknown',orbitalAssessment:'not-represented-in-these-methods',...derived};
  inspectJson(report,{maxBytes:2*1024*1024,maxDepth:28,maxNodes:75000,maxArrayLength:4096,maxProperties:128});
  return report;
}
