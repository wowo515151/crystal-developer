import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { screenPdwfMetadata } from '../../../scripts/pdwf-metadata-screen.mjs';

const method='catalogue.materials-cloud-products';
const limits={maxBytes:1048576,maxDepth:16,maxNodes:50000,maxArrayLength:1024,maxProperties:32};
const types=['hamiltonian','displacement','wannier-grid','total-charge-grid','state-grid','archive','unclassified'];
const purposes=['local-review','public-redistribution'];
const id=s=>typeof s==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,159}$/.test(s) && !/^(unknown|unspecified)$/i.test(s);
const digest=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(v);
const exact=(value,fields)=>value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===fields.length && fields.every(key=>Object.hasOwn(value,key));
const source=['providerId','recordId','recordSHA256','workflowUUID'];
const evidence=['calculationUUID','cellSHA256','methodId','basisSHA256','electronicSourceSHA256',
  'structureId','structureSHA256','manifestSHA256'];
const fileFields=[...source,...evidence,'fileId','kind','scope','bytes','fileSHA256','rights','orbitalIndex'];
const prerequisites=['phase','formula','siteCount','cell','projection','bandCount'];
const gridKinds=new Set(['wannier-grid','state-grid','total-charge-grid']);
function fail(code='VALIDATION_FAILED'){throw Object.assign(Error('Invalid product declarations.'),{code});}
function stop(signal){if(signal?.aborted) fail('CANCELLED');}
const fingerprint=data=>sha256Text(JSON.stringify(data));
// Field order is immaterial, site order and coordinates are authoritative.
export function declaredPdwfCellSHA256(cell) {
  inspectJson(cell,limits);
  return fingerprint([cell.periodicity,cell.latticeVectorsAngstrom,
    cell.sites.map(site=>[site.id,site.element,site.fractional])]);
}
const permission=(rights,purpose)=>{
  if(rights===null) return 'unknown';
  if(!exact(rights,['licenseId','evidenceSHA256','permittedUses']) || !id(rights.licenseId) ||
    !digest(rights.evidenceSHA256) || !Array.isArray(rights.permittedUses) ||
    rights.permittedUses.length>2 || new Set(rights.permittedUses).size!==rights.permittedUses.length ||
    !rights.permittedUses.every(p=>purposes.includes(p))) return 'invalid-claim';
  return rights.permittedUses.includes(purpose)?'declared-unverified':'use-not-declared';
};

/** A native host supplies its own already verified selection outside the request.
 * Exact active-cell binding still grants no rights, solver or file authority. */
export async function inspectSelectedMaterialsCloudProducts(selected, request, signal) {
  stop(signal);
  inspectJson(request, limits);
  const supplied = request?.selection, structure = selected?.structure;
  const stale = () => { throw Object.assign(Error('The supplied site order, cell or identity differs from the retained selection.'), { code: 'STALE_SELECTION' }); };
  if (!supplied || !structure || !Array.isArray(structure.sites) || !Array.isArray(structure.periodic) ||
      !selected.pack || supplied.structureId !== structure.id || supplied.structureSHA256 !== selected.structureSHA256 ||
      supplied.pack?.id !== selected.pack.id || supplied.pack?.version !== selected.pack.version ||
      supplied.pack?.manifestSHA256 !== selected.pack.manifestSHA256) stale();
  const ref = supplied.reference;
  screenPdwfMetadata({ reference: ref, candidates: [] });
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  if (ref.siteCount !== structure.sites.length || !same(ref.periodicity, structure.periodic)) stale();
  if (ref.cell !== null) {
    if (structure.lattice?.unit !== 'angstrom' || structure.lattice.convention !== 'row_vectors' ||
        !same(ref.cell.latticeVectorsAngstrom, structure.lattice.vectors)) stale();
    for (const [index, site] of structure.sites.entries()) {
      const expected = ref.cell.sites[index];
      if (site.id !== expected.id || !same(site.fractional, expected.fractional) ||
          site.species?.length !== 1 || site.species[0].occupancy !== 1 ||
          site.species[0].element !== expected.element) stale();
    }
  }
  // The declaration reader captures the request before its first await.
  return inspectMaterialsCloudProducts(request, signal);
}

/** Supplied normalized file metadata, never archive handling, model admission or scientific validation. */
export async function inspectMaterialsCloudProducts(request,signal) {
  stop(signal);
  inspectJson(request,limits);
  const input=JSON.parse(JSON.stringify(request));
  if(!exact(input,['selection','candidates','retain','purpose']) || !Array.isArray(input.candidates) ||
    input.candidates.length>32 || !Number.isSafeInteger(input.retain) || input.retain<1 || input.retain>32 ||
    !purposes.includes(input.purpose)) fail();
  const {selection:s,candidates}=input;
  if(!exact(s,[...source,'structureId','structureSHA256','pack','methodId','basisSHA256','reference']) ||
      !exact(s.pack,['id','version','manifestSHA256']) || !id(s.pack.id) || !id(s.pack.version) ||
      s.providerId!=='materials-cloud' || !id(s.recordId) || !uuid(s.workflowUUID) ||
      !id(s.structureId) || !id(s.methodId) ||
      ![s.recordSHA256,s.structureSHA256,s.pack.manifestSHA256,s.basisSHA256].every(digest)) fail();
  screenPdwfMetadata({reference:s.reference,candidates:[]});
  const cellSHA256=s.reference.cell ? await declaredPdwfCellSHA256(s.reference.cell) : null;
  const counts=new Map(),identities=new Map(),roles=new Map();
  const add=(map,key)=>map.set(key,(map.get(key)??0)+1);
  let declaredFiles=0;
  for(const row of candidates) {
    if(!exact(row,[...source,...evidence,'metadata','files']) || !Array.isArray(row.files) || row.files.length>32) fail();
    if((declaredFiles+=row.files.length)>256) fail('RESOURCE_LIMIT');
    if(uuid(row.calculationUUID)) add(counts,row.calculationUUID);
    for(const file of row.files) {
      if(!exact(file,fileFields) || !id(file.fileId) || !types.includes(file.kind) ||
         !['archive','individual'].includes(file.scope)) fail();
      add(identities,file.fileId);
      if(digest(file.fileSHA256)) {
        if(!roles.has(file.fileSHA256)) roles.set(file.fileSHA256,new Set());
        roles.get(file.fileSHA256).add(file.kind);
      }
    }
  }
  const rows=[];
  for (const [index,row] of candidates.entries()) {
    stop(signal);
    const reasons=[];
    for(const field of source) if(row[field]!==s[field]) reasons.push(field+'-mismatch');
    if(row.structureId!==s.structureId || row.structureSHA256!==s.structureSHA256 ||
       row.manifestSHA256!==s.pack.manifestSHA256) reasons.push('selected-structure-or-pack-mismatch');
    if(row.metadata?.id!==row.workflowUUID) reasons.push('parent-label-mismatch');
    if(!uuid(row.calculationUUID) || row.calculationUUID===row.workflowUUID) reasons.push('distinct-calculation-required');
    else if(counts.get(row.calculationUUID)!==1) reasons.push('ambiguous-calculation');
    if(!digest(row.electronicSourceSHA256)) reasons.push('missing-electronic-parent');
    if(!cellSHA256 || row.cellSHA256!==cellSHA256) reasons.push('ordered-cell-digest-mismatch');
    if(row.methodId!==s.methodId) reasons.push('method-mismatch');
    if(row.basisSHA256!==s.basisSHA256) reasons.push('ordered-basis-mismatch');
    let checked=null;
    try {
      checked=screenPdwfMetadata({reference:s.reference,candidates:[row.metadata]}).rows[0];
      for(const field of prerequisites) if(checked.checks[field].state!=='matched')
        reasons.push(field+'-'+checked.checks[field].state);
    } catch(e) {
      if(e?.code==='RESOURCE_LIMIT') throw e;
      reasons.push('invalid-candidate-metadata');
    }
    if(!checked || !row.metadata?.cell || await declaredPdwfCellSHA256(row.metadata.cell)!==cellSHA256)
      reasons.push('candidate-cell-not-exact');
    // The general screen matches orbitals by site. Numbered products also
    // depend on the sequence of the site blocks in the declared basis.
    if(checked?.checks.projection.state==='matched' &&
       row.metadata.projection.assignments.some((a,i)=>a.siteId!==s.reference.projection.assignments[i].siteId))
      reasons.push('projection-order-mismatch');
    const orbitalCount=checked?.checks.projection.state==='matched' && !reasons.includes('projection-order-mismatch')
      ? row.metadata.projection.assignments.reduce((count,a)=>count+a.orbitals.length,0) : 0;
    const grids=new Map(),gridIndices=new Map();
    for(const f of row.files) if(f.kind==='wannier-grid') {
      add(grids,f.orbitalIndex);
      if(digest(f.fileSHA256) && Number.isSafeInteger(f.orbitalIndex) &&
          f.orbitalIndex>=1 && f.orbitalIndex<=orbitalCount) {
        if(!gridIndices.has(f.fileSHA256)) gridIndices.set(f.fileSHA256,new Set());
        gridIndices.get(f.fileSHA256).add(f.orbitalIndex);
      }
    }
    const files=row.files.map((file,position)=>{
      const issues=[...reasons];
      if(identities.get(file.fileId)!==1) issues.push('reused-member-id');
      for (const field of [...source,...evidence]) if(file[field]!==row[field]) issues.push('member-'+field+'-mismatch');
      if(file.scope!=='individual' || file.kind==='archive') issues.push('archive-only');
      if(file.kind==='unclassified') issues.push('no-declared-product-kind');
      if(file.kind==='wannier-grid') {
        if(!Number.isSafeInteger(file.orbitalIndex) || file.orbitalIndex<1 || file.orbitalIndex>orbitalCount)
          issues.push('orbital-outside-declared-basis');
        if(grids.get(file.orbitalIndex)!==1) issues.push('ambiguous-orbital-grid');
        if(gridIndices.get(file.fileSHA256)?.size>1) issues.push('conflicting-grid-indices');
      } else if(file.orbitalIndex!==null) issues.push('not-a-wannier-grid');
      if(!digest(file.fileSHA256)) issues.push('missing-file-digest');
      else if([row.recordSHA256,row.cellSHA256,row.structureSHA256,row.manifestSHA256,row.electronicSourceSHA256]
        .includes(file.fileSHA256)) issues.push('parent-digest-is-not-member-evidence');
      else if(roles.get(file.fileSHA256).size>1) issues.push('conflicting-file-roles');
      if(!Number.isSafeInteger(file.bytes) || file.bytes<1) issues.push('missing-positive-byte-count');
      const rights=permission(file.rights,input.purpose);
      const match=!issues.length;
      return {position,fileId:file.fileId,kind:file.kind,scope:file.scope,
        orbitalIndex:Number.isSafeInteger(file.orbitalIndex)&&file.orbitalIndex>0 ? file.orbitalIndex : null,
        bytes:Number.isSafeInteger(file.bytes) && file.bytes>0 ? file.bytes : null,
        fileSHA256:digest(file.fileSHA256)?file.fileSHA256:null,rights,issues,
        rightsEvidenceSHA256:digest(file.rights?.evidenceSHA256)?file.rights.evidenceSHA256:null,
        licenseId:id(file.rights?.licenseId)?file.rights.licenseId:null,
        declarationMatches:match,reviewOnly:match && rights==='declared-unverified',
        gridClass:gridKinds.has(file.kind)?file.kind:null};
    });
    const products=types.slice(0,5).map(kind=>{
      const declared=files.filter(file=>file.kind===kind);
      const matching=declared.filter(file=>file.declarationMatches);
      return {kind,declared:declared.length,matched:matching.length,
        reviewable:matching.filter(file=>file.reviewOnly).length,matchingIds:matching.map(file=>file.fileId)};
    });
    const bundle=[];
    for(const role of ['hamiltonian','displacement']) {
      const product=products.find(p=>p.kind===role);
      if(!product.matched) bundle.push(role+'-missing');
      else if(product.matched!==1) bundle.push(role+'-ambiguous');
      else if(product.reviewable!==1) bundle.push(role+'-rights-unresolved');
    }
    rows.push({index,workflowUUID:uuid(row.workflowUUID)?row.workflowUUID:null,
      calculationUUID:uuid(row.calculationUUID)?row.calculationUUID:null,rowSHA256:await fingerprint(row),
      recordId:id(row.recordId)?row.recordId:null,recordSHA256:digest(row.recordSHA256)?row.recordSHA256:null,
      basisSHA256:digest(row.basisSHA256)?row.basisSHA256:null,
      electronicSourceSHA256:digest(row.electronicSourceSHA256)?row.electronicSourceSHA256:null,
      metadataStatus:checked?.disposition??'invalid',checks:checked?.checks??null,reasons,files,products,
      review:bundle.length?'withheld':'independent-review-only',bundleReasons:bundle,
      archiveOnly:files.length>0 && files.every(file=>file.scope==='archive'||file.kind==='archive'),
      orbitalCount,suppliedWannierGrids:products.find(p=>p.kind==='wannier-grid').reviewable,
      gridsRead:0,stateResolved:false,modelAdmissionCount:0,physicalValidationCount:0});
  }
  stop(signal);
  const reviewed=rows.filter(row=>row.review==='independent-review-only').length;
  const {reference,...binding}=s;
  const result={schema:'materials-cloud-supplied-products@1',selection:{...binding,cellSHA256,
    referenceSHA256:await fingerprint(reference)},
    purpose:input.purpose,received:rows.length,retained:Math.min(input.retain,rows.length),
    truncated:Math.max(0,rows.length-input.retain),declaredFiles,reviewableBeforeLimit:reviewed,
    rows:rows.slice(0,input.retain),archiveBytesOpened:0,filesVerified:0,sourceVerified:false,
    rightsVerified:false,physicalValidationCount:0,modelAdmissionCount:0,solverExecuted:false,
    scope:'Normalized caller assertions. No archive, source, rights, wavefunction or executable route verified.'};
  stop(signal);
  if(new TextEncoder().encode(JSON.stringify(result)).length>500000) fail('RESOURCE_LIMIT');
  return result;
}

export async function dispatchMaterialsCloudProductsAgent(text,signal) {
  let requestId='invalid-request';
  try {
    stop(signal);
    if(typeof text!=='string' || new TextEncoder().encode(text).length>limits.maxBytes) fail('RESOURCE_LIMIT');
    const command=JSON.parse(text);
    inspectJson(command,{...limits,maxDepth:18,maxNodes:50010});
    if(!exact(command,['arguments','method','protocolVersion','requestId']) || command.protocolVersion!==1 ||
      command.method!==method || !id(command.requestId) || !Array.isArray(command.arguments) || command.arguments.length!==1) fail();
    requestId=command.requestId;
    const value=await inspectMaterialsCloudProducts(command.arguments[0],signal);
    const response=JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
    if(new TextEncoder().encode(response).length>524288) fail('RESOURCE_LIMIT');
    return response;
  } catch(error) {
    const code=signal?.aborted?'CANCELLED':error?.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,
      error:{code,message:'Supplied calculation inventory unavailable.',diagnostics:[]}});
  }
}
