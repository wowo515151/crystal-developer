import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze, hash, object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const method = 'catalogue.materials-project-bands';
const limits = { maxBytes:1048576, maxDepth:14, maxNodes:50000, maxArrayLength:1024, maxProperties:64 };
const check = (valid, code='VALIDATION_FAILED') => {
  if (!valid) throw Object.assign(Error('Band selection unavailable.'), {code});
};
const active = signal => check(!signal?.aborted,'CANCELLED');
const label = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:@/+-]{0,159}$/.test(value);
const sized = (values,n) => Array.isArray(values) && values.length===n;
const vector = values => sized(values,3) && values.every(Number.isFinite);
const projectorDefinition = value => typeof value==='string' && value.length>=1 && value.length<=512 &&
  value.trim().length>0 && !/[\u0000-\u001f\u007f]/.test(value);
// An alpha material retains mp-. An alpha calculation drops it. Preserve
// even leading padding in the receipt, since pins compare source spellings.
function validIdentifier(value, material) {
  if (typeof value!=='string') return false;
  if (/^mp-[1-9][0-9]{0,11}$/.test(value)) return true;
  if (material && !value.startsWith('mp-')) return false;
  const alpha=material ? value.slice(3) : value;
  return /^[a-z]{1,8}$/.test(alpha) && /[b-z]/.test(alpha);
}
function axis(values,max) {
  check(Array.isArray(values) && values.length>0 && values.length<=max &&
    values.every(label) && new Set(values).size===values.length);
}
function channels(data,keys) {
  object(data,keys);
  for (const key of keys) check(Array.isArray(data[key]));
}

// Equal coordinates can be distinct path occurrences. Map by position only.
function sourcePosition(data, selection, siteIndex, orbitalIndex) {
  const map = object(data.sourceIndices,['bands','kpoints','sites','orbitals']);
  function original(indices, length, index) {
    check(sized(indices,length) && indices.every(i=>Number.isSafeInteger(i) && i>=0) &&
      new Set(indices).size===length);
    return index<0 ? null : indices[index];
  }
  if (data.orbitals===null) check(map.orbitals===null);
  return {
    spin:selection.spin,
    bandIndex:original(map.bands,data.bands['1'].length,selection.bandIndex),
    kIndex:original(map.kpoints,data.kpoints.length,selection.kIndex),
    siteIndex:original(map.sites,data.siteIds.length,siteIndex),
    orbitalIndex:data.orbitals===null ? null : original(map.orbitals,data.orbitals.length,orbitalIndex)
  };
}

// Check the declared group at one original occurrence and one fixed site/orbital.
// No enlargement by coordinates, combining spin channels, or normalization.
function reviewSourceGroup(input,data,comparison,key,selection,site,orbital) {
  const group=object(input,['groupId','spin','kIndex','siteIndex','orbitalIndex','multiplicity','members']);
  const point=comparison.sourcePosition;
  check(label(group.groupId) && Number.isSafeInteger(group.multiplicity) && group.multiplicity>=2 &&
    group.multiplicity<=256 && sized(group.members,group.multiplicity));
  check(point && comparison.matchedSourcePoint && comparison.matchedSourceChecks &&
    comparison.matchedProjectorDefinition && point.spin===group.spin && point.kIndex===group.kIndex &&
    point.siteIndex===group.siteIndex && point.orbitalIndex===group.orbitalIndex,'STALE_SELECTION');
  const local = new Map(data.sourceIndices.bands.map((source,index)=>[source,index]));
  const seen = new Set(), mapped = [];
  const k = selection.kIndex, toleranceEV = 1e-6;
  let minEV=Infinity, maxEV=-Infinity;
  for (const member of group.members) {
    object(member,['bandIndex','energyEV','rawValue']);
    check(Number.isSafeInteger(member.bandIndex) && member.bandIndex>=0 && !seen.has(member.bandIndex) &&
      Number.isFinite(member.energyEV) && Number.isFinite(member.rawValue));
    seen.add(member.bandIndex);
    minEV=Math.min(minEV,member.energyEV);
    maxEV=Math.max(maxEV,member.energyEV);
    if (!local.has(member.bandIndex)) continue;
    const band=local.get(member.bandIndex);
    check(data.bands[key][band][k]===member.energyEV &&
      data.projections[key][band][k][orbital][site]===member.rawValue,'STALE_SELECTION');
    mapped.push({sourceBandIndex:member.bandIndex,bandIndex:band,energyEV:member.energyEV,rawValue:member.rawValue});
  }
  check(seen.has(point.bandIndex),'STALE_SELECTION');
  const result={groupId:group.groupId,declared:group.multiplicity,matched:mapped.length,
    intervalEV:[minEV,maxEV],toleranceEV,rawSum:null,completenessVerified:false};
  const withhold=reason=>({...result,status:'withheld',reason});
  if (mapped.length!==group.multiplicity) return withhold('MISSING_GROUP_MEMBER');
  if (maxEV-minEV>toleranceEV) return withhold('GROUP_SPAN_TOO_WIDE');
  if (data.bands[key].some((row,index)=>!seen.has(data.sourceIndices.bands[index]) &&
      row[k]>=minEV-toleranceEV && row[k]<=maxEV+toleranceEV)) return withhold('NEARBY_BAND_OUTSIDE_GROUP');
  if (data.siteIds.length===data.orbitals.length) {
    const table=data.projections[key][selection.bandIndex][k];
    if (!comparison.matchedSourceChecks.some(row=>table[row.siteIndex][row.orbitalIndex]!==row.rawValue))
      return withhold('AMBIGUOUS_PROJECTION_ORDER');
  }
  // Use a fixed original order so a reordered slice cannot change the arithmetic.
  mapped.sort((a,b)=>a.sourceBandIndex-b.sourceBandIndex);
  const rawSum=mapped.reduce((sum,row)=>sum+row.rawValue,0);
  if (!Number.isFinite(rawSum)) return withhold('NONFINITE_GROUP_SUM');
  return {...result,status:'declared-group-only',members:mapped,rawSum};
}

// A bounded plain-data export, never an object decoder, evaluator or provider client.
export async function inspectMaterialsProjectBands(request,signal) {
  active(signal);
  inspectJson(request,limits);
  const {expected,sourceText,selection} = object(JSON.parse(JSON.stringify(request)),
    ['expected','sourceText','selection']);
  const receiptKeys = ['methodSHA256','sourceSHA256','rightsSHA256'];
  const optional = [...receiptKeys,'sourceChecks','sourcePoint','sourceGroup','projectorDefinition','inspectionSHA256'];
  object(expected,['materialId','taskId','structureSHA256','exportSHA256',...optional],optional);
  check(validIdentifier(expected.materialId,true) && validIdentifier(expected.taskId,false));
  hash(expected.structureSHA256);
  hash(expected.exportSHA256);
  check(typeof sourceText==='string' && await sha256Text(sourceText)===expected.exportSHA256,'STALE_SELECTION');
  active(signal);
  const data = object(parseJSON(sourceText),['schema','materialId','taskId','structureSHA256','methodSHA256',
    'sourceSHA256','rightsSHA256','sampling','spin','coordinateConvention','energyUnit','energyZero',
    'siteIds','orbitals','kpoints','bands','projections','sourceIndices','projectorDefinition'],['sourceIndices','projectorDefinition']);
  inspectJson(data,limits);
  check(data.schema==='mp-projected-band-slice@1' && data.coordinateConvention==='fractional-reciprocal-includes-2pi' &&
    data.energyUnit==='eV' && label(data.energyZero) && ['line','uniform'].includes(data.sampling));
  if (Object.hasOwn(data,'projectorDefinition')) check(projectorDefinition(data.projectorDefinition));
  for (const key of ['materialId','taskId','structureSHA256']) check(expected[key]===data[key],'STALE_SELECTION');
  for (const key of receiptKeys) {
    hash(data[key]);
    if (Object.hasOwn(expected,key)) {
      hash(expected[key]);
      check(expected[key]===data[key],'STALE_SELECTION');
    }
  }
  axis(data.siteIds,256);
  check(Array.isArray(data.kpoints) && data.kpoints.length>0 && data.kpoints.every(vector));
  check(['nonpolarized','collinear'].includes(data.spin),'UNSUPPORTED_SPIN');
  const keys = data.spin==='nonpolarized' ? ['1'] : ['1','-1'];
  channels(data.bands,keys);
  const projected = data.projections!==null;
  if (Object.hasOwn(data,'projectorDefinition')) check(projected);
  if (projected) {
    axis(data.orbitals,32);
    channels(data.projections,keys);
  } else check(data.orbitals===null);
  const bandCount = data.bands['1'].length, pointCount = data.kpoints.length;
  check(bandCount>0 && bandCount<=256);
  for (const key of keys) {
    const bands = data.bands[key];
    check(sized(bands,bandCount) && bands.every(row=>sized(row,pointCount) && row.every(Number.isFinite)));
    if (!projected) continue;
    const projection = data.projections[key];
    check(sized(projection,bandCount) && projection.every(points=>sized(points,pointCount) &&
      points.every(orbitals=>sized(orbitals,data.orbitals.length) &&
        orbitals.every(sites=>sized(sites,data.siteIds.length) && sites.every(Number.isFinite)))));
  }
  object(selection,['spin','bandIndex','kIndex','siteId','orbital']);
  const {spin,bandIndex,kIndex,siteId,orbital} = selection;
  check(data.spin==='nonpolarized' ? spin==='nonpolarized' : ['up','down'].includes(spin),'UNSUPPORTED_SPIN');
  check(Number.isSafeInteger(bandIndex) && bandIndex>=0 && bandIndex<bandCount &&
    Number.isSafeInteger(kIndex) && kIndex>=0 && kIndex<pointCount);
  const key = spin==='down' ? '-1' : '1';
  const siteIndex = data.siteIds.indexOf(siteId), orbitalIndex = data.orbitals?.indexOf(orbital) ?? -1;
  if (projected) check(siteIndex>=0 && orbitalIndex>=0,'STALE_SELECTION');
  else check(siteId===null && orbital===null);
  const comparison = {};
  if (Object.hasOwn(data,'sourceIndices')) {
    comparison.sourcePosition = sourcePosition(data,selection,siteIndex,orbitalIndex);
  }
  if (Object.hasOwn(expected,'sourcePoint')) {
    const point = object(expected.sourcePoint,['spin','bandIndex','kIndex','sampling','kFractional','energyEV','energyZero']);
    check(comparison.sourcePosition && receiptKeys.every(key=>Object.hasOwn(expected,key)));
    check(vector(point.kFractional) && Number.isFinite(point.energyEV) && label(point.energyZero) &&
      Number.isSafeInteger(point.bandIndex) && point.bandIndex>=0 &&
      Number.isSafeInteger(point.kIndex) && point.kIndex>=0);
    check(point.spin===spin && point.sampling===data.sampling && point.energyZero===data.energyZero &&
      point.bandIndex===comparison.sourcePosition.bandIndex && point.kIndex===comparison.sourcePosition.kIndex &&
      point.kFractional.every((x,i)=>x===data.kpoints[kIndex][i]) &&
      point.energyEV===data.bands[key][bandIndex][kIndex],'STALE_SELECTION');
    comparison.matchedSourcePoint = point;
  }
  if (Object.hasOwn(expected,'projectorDefinition')) {
    check(projectorDefinition(expected.projectorDefinition));
    check(Object.hasOwn(data,'projectorDefinition') &&
      expected.projectorDefinition===data.projectorDefinition,'STALE_SELECTION');
    comparison.matchedProjectorDefinition = true;
  }
  if (Object.hasOwn(expected,'sourceChecks')) {
    const rows = expected.sourceChecks;
    check(projected && sized(rows,2));
    const weights = data.projections[key][bandIndex][kIndex];
    const fields = ['siteId','orbital','siteIndex','orbitalIndex','energyEV','rawValue'];
    if (comparison.sourcePosition) fields.push('sourceSiteIndex','sourceOrbitalIndex');
    for (const row of rows) {
      object(row,fields);
      check(Number.isSafeInteger(row.siteIndex) && row.siteIndex>=0 &&
        Number.isSafeInteger(row.orbitalIndex) && row.orbitalIndex>=0 &&
        Number.isFinite(row.energyEV) && Number.isFinite(row.rawValue));
      if (comparison.sourcePosition) {
        check(data.sourceIndices.sites[row.siteIndex]===row.sourceSiteIndex &&
          data.sourceIndices.orbitals[row.orbitalIndex]===row.sourceOrbitalIndex,'STALE_SELECTION');
      }
      check(data.siteIds[row.siteIndex]===row.siteId && data.orbitals[row.orbitalIndex]===row.orbital &&
        data.bands[key][bandIndex][kIndex]===row.energyEV &&
        weights[row.orbitalIndex][row.siteIndex]===row.rawValue,'STALE_SELECTION');
    }
    check(rows[0].rawValue!==rows[1].rawValue &&
      rows.some(row=>row.siteIndex===siteIndex && row.orbitalIndex===orbitalIndex));
    comparison.matchedSourceChecks = rows;
  }
  if (Object.hasOwn(expected,'sourceGroup')) {
    comparison.sourceGroup=reviewSourceGroup(expected.sourceGroup,data,comparison,key,selection,siteIndex,orbitalIndex);
  }
  const {bands,projections,kpoints,sourceIndices,...identity} = data;
  const reading={ identity, ...comparison, exportSHA256:expected.exportSHA256, selection, bandCount, pointCount,
    kFractional:kpoints[kIndex], energyEV:bands[key][bandIndex][kIndex],
    projection:projected ? {siteIndex,orbitalIndex,rawValue:projections[key][bandIndex][kIndex][orbitalIndex][siteIndex]}
      : null,
    projectionGap:projected ? null : 'NO_SITE_PROJECTIONS_IN_SLICE',
    normalized:false, omittedWeight:null, stateDensity:null, sourceVerified:false, rightsVerified:false,
    motionQualified:false, modelAdmissionCount:0, includedInJarvisReference:false,
    scope:'Supplied axis values only. No cross-provider alignment, probability, omitted weight, transport or model qualification.' };
  // Commit to the actual selection and original independent checks. A saved
  // selection contains no imported result or authority to execute a task.
  const {inspectionSHA256:prior,...pins}=expected;
  if (prior!==undefined) hash(prior);
  const inspectionSHA256=await sha256Text(canonical({schema:'mp-band-inspection@1',pins,reading}));
  active(signal);
  check(prior===undefined || prior===inspectionSHA256,'STALE_SELECTION');
  return freeze({...reading,inspectionSHA256});
}

export async function dispatchMaterialsProjectBandsAgent(text,signal) {
  let requestId='invalid-request';
  try {
    active(signal);
    const command=object(parseJSON(text),['requestId','protocolVersion','method','arguments']);
    check(command.method===method && command.protocolVersion===1 && label(command.requestId) && sized(command.arguments,1));
    requestId=command.requestId;
    const value=await inspectMaterialsProjectBands(command.arguments[0],signal);
    const reply={protocolVersion:1,requestId,method,ok:true,value};
    inspectJson(reply,{...limits,maxBytes:65536});
    return JSON.stringify(reply);
  } catch(error) {
    const code=['STALE_SELECTION','RESOURCE_LIMIT','CANCELLED','UNSUPPORTED_SPIN'].includes(error?.code)
      ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,
      error:{code,message:'Band selection unavailable.',diagnostics:[]}});
  }
}
