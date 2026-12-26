import elementContract from '../../contracts/schemas/v1/Element.schema.json' with { type:'json' };
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const method='catalogue.dftb-parameter-preflight';
const bounds={maxBytes:1048576,maxDepth:10,maxNodes:50000,maxArrayLength:1024};
const periodicTable=new Set(elementContract.enum);
const outputs=['orbital-energies','occupations','band-energies','projected-fractions',
  'total-energy','forces','geometry-relaxation','stress'];
const energyOutputs=new Set(['total-energy','forces','geometry-relaxation','stress']);
const forceOutputs=new Set(['forces','geometry-relaxation','stress']);
const levels=['non-scc','scc','third-order'];
const spins=['unpolarized','collinear','spinor'];
const environments=['molecule','periodic-1d','periodic-2d','periodic-3d'];
const purposes=['local-review','public-redistribution'];
const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const token=value=>typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9_.:@+-]{0,99}$/.test(value) &&
  !/^(none|unknown|unspecified)$/i.test(value);
const exact=(row,fields)=>row && typeof row==='object' && !Array.isArray(row) &&
  Object.keys(row).length===fields.split(',').length && fields.split(',').every(key=>Object.hasOwn(row,key));
function fail(code='VALIDATION_FAILED') { throw Object.assign(Error('Invalid DFTB parameter request.'),{code}); }
function stop(signal) { if (signal?.aborted) fail('CANCELLED'); }
function list(items,max) {
  if (!Array.isArray(items) || items.length>max) fail();
  return items;
}
function subset(items,options) {
  return Array.isArray(items) && items.length<=options.length && new Set(items).size===items.length &&
    items.every(item=>options.includes(item));
}
function identity(row) {
  if (!token(row?.familyId) || !token(row?.release) || !hash(row?.manifestSHA256)) fail();
  return [row.familyId,row.release,row.manifestSHA256].join('|');
}
function context(row) {
  return Number.isSafeInteger(row.charge) && Math.abs(row.charge)<=128 &&
    environments.includes(row.boundary) && spins.includes(row.spin) && levels.includes(row.level);
}

function readSelection(request) {
  if (!exact(request,'boundary,charge,level,outputs,purpose,selectedSiteIds,sites,spin,structureId,structureSHA256') ||
      !token(request.structureId) || !hash(request.structureSHA256) || !context(request) ||
      !purposes.includes(request.purpose) || !subset(request.outputs,outputs) || !request.outputs.length) fail();
  const sites=new Map();
  for (const site of list(request.sites,1024)) {
    if (!exact(site,'element,siteId') || !periodicTable.has(site.element) || !token(site.siteId) || sites.has(site.siteId)) fail();
    sites.set(site.siteId,site.element);
  }
  const chosen=list(request.selectedSiteIds,1024);
  if (!chosen.length || new Set(chosen).size!==chosen.length || !chosen.every(id=>sites.has(id))) fail();
  const symbols=[...new Set(chosen.map(id=>sites.get(id)))].sort();
  if (symbols.length>16) fail('RESOURCE_LIMIT');
  return { request, symbols, allSites:sites.size===chosen.length };
}

function declarations(row) {
  if (!exact(row,'elements,familyId,manifestSHA256,pairs,profiles,provenance,release,rights')) fail();
  const key=identity(row);
  const profiles=list(row.profiles,64);
  for (const profile of profiles)
    if (!exact(profile,'boundary,charge,level,outputs,spin,validationSHA256') || !context(profile) ||
        !subset(profile.outputs,outputs) || !profile.outputs.length ||
        (profile.validationSHA256!==null && !hash(profile.validationSHA256))) fail();

  const provenance=row.provenance, rights=row.rights;
  if (provenance!==null && (!exact(provenance,'recordId,recordSHA256') ||
      !token(provenance.recordId) || !hash(provenance.recordSHA256))) fail();
  if (rights!==null && (!exact(rights,'evidenceSHA256,licenseId,permittedUses') || !hash(rights.evidenceSHA256) ||
      !token(rights.licenseId) || !subset(rights.permittedUses,purposes))) fail();

  const elements=new Map(), pairs=new Map(), mixed=[];
  for(const file of list(row.elements,32)) {
    if(!exact(file,'element,familyId,fileSHA256,manifestSHA256,release,terms') ||
       !periodicTable.has(file.element) || !hash(file.fileSHA256) || elements.has(file.element) ||
       !subset(file.terms,['orbital-basis','onsite','hubbard','spin-coupling','spin-orbit','hubbard-derivative'])) fail();
    if(identity(file)!==key) mixed.push(file.element);
    elements.set(file.element,file);
  }
  for(const file of list(row.pairs,1024)) {
    if(!exact(file,'familyId,fileSHA256,from,manifestSHA256,release,terms,to') ||
       !periodicTable.has(file.from) || !periodicTable.has(file.to) || !hash(file.fileSHA256) ||
       !subset(file.terms,['hamiltonian','overlap','repulsion','force-derivatives'])) fail();
    const pair=file.from+'>'+file.to;
    if(pairs.has(pair)) fail();
    if(identity(file)!==key) mixed.push(pair);
    pairs.set(pair,file);
  }
  return { row,key,profiles,elements,pairs,mixed };
}

function compare({request,symbols,allSites},candidate,manifestFingerprint) {
  const {row,profiles,elements,pairs,mixed}=candidate;
  const conflicts=[], evidenceIssues=[];
  const requiredElements=['orbital-basis','onsite'];
  if (request.level!=='non-scc') requiredElements.push('hubbard');
  if (request.level==='third-order') requiredElements.push('hubbard-derivative');
  if (request.spin==='collinear') requiredElements.push('spin-coupling');
  if (request.spin==='spinor') requiredElements.push('spin-orbit');
  if (mixed.length) conflicts.push('cross-family-or-release-members');
  if (!allSites && request.boundary!=='molecule') conflicts.push('partial-periodic-cell');
  if (!allSites && request.boundary==='molecule') evidenceIssues.push('fragment-boundary-and-charge-need-review');
  if (!row.provenance) evidenceIssues.push('missing-source-record');
  if (!row.rights) evidenceIssues.push('rights-undeclared');
  else if (!row.rights.permittedUses.includes(request.purpose)) evidenceIssues.push('purpose-outside-declared-rights');

  const missingElements=[], missingElementTerms=[], missingPairs=[], missingPairTerms=[];
  for (const symbol of symbols) {
    const member=elements.get(symbol);
    if (!member) missingElements.push(symbol);
    else for(const term of requiredElements) if (!member.terms.includes(term))
      missingElementTerms.push([symbol,term]);
    for (const other of symbols) {
      const pair=symbol+'>'+other, file=pairs.get(pair);
      if (!file) missingPairs.push(pair);
      else for (const term of ['hamiltonian','overlap']) if (!file.terms.includes(term))
        missingPairTerms.push([pair,term]);
    }
  }
  if (missingElements.length) conflicts.push('missing-elements');
  if (missingElementTerms.length) conflicts.push('missing-element-terms');
  if (missingPairs.length) conflicts.push('missing-directed-pairs');
  if (missingPairTerms.length) conflicts.push('missing-electronic-pair-terms');
  let matching=profiles;
  for (const field of ['boundary','level','charge','spin']) {
    if (!profiles.some(p=>p[field]===request[field])) conflicts.push('unsupported-'+field);
    matching=matching.filter(p=>p[field]===request[field]);
  }
  if (!matching.length) conflicts.push('no-exact-context');
  // Require a single declaration, never a cross-product of separate capability claims.
  const full=matching.filter(profile=>request.outputs.every(o=>profile.outputs.includes(o)));
  const supportingProfileSHA256=[...new Set(full.map(profile=>profile.validationSHA256).filter(Boolean))].sort();
  if(!full.length) conflicts.push('no-single-output-profile');
  else if(!full.some(profile=>profile.validationSHA256)) evidenceIssues.push('missing-profile-validation');
  const noRepulsion=[], noDerivatives=[];
  for(const a of symbols) for(const b of symbols) {
    const label=a+'>'+b,file=pairs.get(label);
    if (!file?.terms.includes('repulsion')) noRepulsion.push(label);
    if (!file?.terms.includes('force-derivatives')) noDerivatives.push(label);
  }
  const outputReview=request.outputs.map(output=>{
    const reasons=[...conflicts];
    if (!matching.some(p=>p.outputs.includes(output))) reasons.push('output-not-in-context');
    if (request.boundary==='molecule' && ['band-energies','stress'].includes(output))
      reasons.push('periodic-boundary-required');
    if (energyOutputs.has(output) && noRepulsion.length) reasons.push('missing-repulsion');
    if (forceOutputs.has(output) && noDerivatives.length) reasons.push('missing-force-derivatives');
    return {output,decision:reasons.length?'excluded':'declared-only',reasons};
  });
  const compatible=outputReview.every(x=>x.decision==='declared-only');
  return { familyId:row.familyId,release:row.release,manifestSHA256:row.manifestSHA256,
    declarationSHA256:manifestFingerprint, parameterCompatibility:compatible?'declared-only':'excluded',
    sourceRecord:row.provenance?.recordId??null,sourceRecordSHA256:row.provenance?.recordSHA256??null,
    licenseId:row.rights?.licenseId??null,rightsEvidenceSHA256:row.rights?.evidenceSHA256??null,
    supportingProfileSHA256,
    requestedUse:request.purpose,evidenceIssues,independentReviewReady:compatible && !evidenceIssues.length,
    pairCount:symbols.length**2,missingElements,missingElementTerms,missingPairs,missingPairTerms,mixed,
    requiredElementTerms:requiredElements,
    missingRepulsionPairs:request.outputs.some(o=>energyOutputs.has(o)) ? noRepulsion : [],
    missingDerivativePairs:request.outputs.some(o=>forceOutputs.has(o)) ? noDerivatives : [],
    outputReview,parametersOpened:false,rightsVerified:false,scientificValidation:false,
    runtimeAvailable:false,executionAvailable:false,eligibleToRun:false };
}

export async function inspectDFTBParameterCoverage(input,signal) {
  stop(signal);
  inspectJson(input,bounds);
  // Snapshot the complete declaration before the first asynchronous digest.
  input=JSON.parse(JSON.stringify(input));
  if (!exact(input,'lookup,releases,selections')) fail();
  const selections=list(input.selections,12).map(readSelection);
  const releases=list(input.releases,8).map(declarations);
  if (!selections.length || new Set(selections.map(s=>s.request.structureId)).size!==selections.length ||
      new Set(releases.map(c=>c.row.familyId+'|'+c.row.release)).size!==releases.length ||
      new Set(releases.map(c=>c.row.manifestSHA256)).size!==releases.length) fail();
  const lookup=input.lookup;
  let requests=selections, candidates=releases;
  if (exact(lookup,'by,structureId') && lookup.by==='structure') {
    requests=selections.filter(s=>s.request.structureId===lookup.structureId);
    if (!requests.length) fail('NOT_FOUND');
  } else if (exact(lookup,'by,familyId,manifestSHA256,release') && lookup.by==='release') {
    const query=identity(lookup);
    candidates=releases.filter(c=>c.key===query);
    if (!candidates.length) fail('NOT_FOUND');
  } else fail();
  const hashes=await Promise.all(candidates.map(c=>sha256Text(JSON.stringify(c.row))));
  const results=[];
  for(const {request,symbols,allSites} of requests) {
    stop(signal);
    const requestSHA256=await sha256Text(JSON.stringify(request));
    stop(signal);
    const rows=candidates.map((c,index)=>compare({request,symbols,allSites},c,hashes[index]));
    results.push({structureId:request.structureId,structureSHA256:request.structureSHA256,requestSHA256,
      siteCount:request.selectedSiteIds.length,completeDeclaredSelection:allSites,elements:symbols,
      boundary:request.boundary,level:request.level,spin:request.spin,charge:request.charge,
      requiredPairs:symbols.flatMap(a=>symbols.map(b=>a+'>'+b)),rows});
  }
  const report={schema:'dftb-parameter-preflight@1',methodId:'DFTB+',results,
    availability:'metadata-only-no-installed-dftb-runtime',filesInspected:0,executionAvailable:false,
    solverExecuted:false,modelsAdmitted:0,rightsConfirmed:false,archiveAdmission:false};
  if (new TextEncoder().encode(JSON.stringify(report)).length > 470000) fail('RESOURCE_LIMIT');
  return report;
}

export async function dispatchDFTBParameterCoverageAgent(text,signal) {
  let requestId='invalid-request';
  try {
    stop(signal);
    if(typeof text!=='string' || new TextEncoder().encode(text).length>bounds.maxBytes) fail('RESOURCE_LIMIT');
    const command=JSON.parse(text);
    inspectJson(command,{...bounds,maxDepth:12,maxNodes:50010});
    if(!exact(command,'arguments,method,protocolVersion,requestId') || command.protocolVersion!==1 ||
       command.method!==method || !token(command.requestId) || !Array.isArray(command.arguments) ||
       command.arguments.length!==1) fail();
    requestId=command.requestId;
    const value=await inspectDFTBParameterCoverage(command.arguments[0],signal);
    const response=JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
    if(new TextEncoder().encode(response).length > 524288) fail('RESOURCE_LIMIT');
    return response;
  } catch(err) {
    const code=signal?.aborted?'CANCELLED':['CANCELLED','NOT_FOUND','RESOURCE_LIMIT'].includes(err?.code)?err.code:'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,
      error:{code,message:'Parameter coverage unavailable.',diagnostics:[]}});
  }
}
