const fail = code => { throw Object.assign(new Error('CAFES parity reduction unavailable.'), { code }); };
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const channels = Object.freeze(['rhf-occupied', 'rhf-virtual', 'ccsd-density']);
const adapters = Object.freeze(['standalone', 'workbench', 'sdk', 'agent']);
const rhfSemantics = 'source RHF spatial molecular-orbital amplitude; source occupation is supplied separately; no orbital-specific alpha/beta channel label';
const densitySemantics = 'spin-summed unrelaxed CCSD 1-RDM, includes reference; no orbital response';

export async function attestCafesParitySourceRow(row, payload, hashBytes, catalogueOrder) {
  if (!row || !payload || typeof hashBytes !== 'function' || !Number.isSafeInteger(catalogueOrder)
    || !/^qm9_\d{6}:frame-\d{6}$/.test(row.sampleId || '') || payload.source?.sampleId !== row.sampleId
    || payload.source?.moleculeId !== row.sampleId.split(':')[0] || payload.formula !== row.formula
    || payload.source?.geometryFrameSHA256 !== row.frame || payload.sourceIntegrity?.sourceSampleRawSHA256 !== row.extraction
    || payload.source?.ccsdArraySHA256 == null || payload.source?.license !== 'CC BY 4.0'
    || payload.source?.doi !== '10.5281/zenodo.23068308' || payload.basisFunctions !== row.basisFunctions
    || !Array.isArray(payload.molecularOrbitals) || payload.molecularOrbitals.length !== row.basisFunctions) fail('DATA_CORRUPT');
  const n = row.basisFunctions, mos = payload.molecularOrbitals;
  if (!Array.isArray(payload.aoLabels) || !Array.isArray(payload.aoSourceIndices) || !Array.isArray(payload.aoPhaseSigns)
    || [payload.aoLabels, payload.aoSourceIndices, payload.aoPhaseSigns].some(a => a.length !== n)
    || mos.some((mo, i) => mo?.sourceIndex !== i + 1 || !Array.isArray(mo.coefficients) || mo.coefficients.length !== n
      || !(mo.sourceOccupation === null || Number.isFinite(mo.sourceOccupation)))) fail('DATA_CORRUPT');
  const density = payload.densityMatrixCCSD;
  const densityStatus = Array.isArray(density) && density.length === n
    && density.every(line => Array.isArray(line) && line.length === n) ? 'available' : 'missing';
  const digest = async value => {
    const result = await hashBytes(new TextEncoder().encode(JSON.stringify(value)));
    if (!hash(result)) fail('DATA_CORRUPT');
    return result;
  };
  const occupations = mos.map(({ sourceIndex, sourceOccupation }) => ({ sourceIndex, sourceOccupation }));
  const occupied = occupations.find(m => m.sourceOccupation === 2);
  const virtual = occupations.find(m => m.sourceOccupation === 0);
  return Object.freeze({ catalogueOrder, sampleId: row.sampleId, moleculeId: row.sampleId.split(':')[0], formula: row.formula,
    sourceStatus: 'verified', sourceRecordSHA256: row.rawSHA, compressedPayloadSHA256: row.sha,
    geometryFrameSHA256: row.frame, ccsdArraySHA256: payload.source.ccsdArraySHA256,
    basisFunctions: n, sourceSpin: payload.source.sourceSpin ?? null, spinSemantics: payload.source.spinSemantics ?? null,
    matrixAxes: Object.freeze({ mo: 'AO rows / source MO columns', density: 'source AO rows / AO columns',
      aoLabelsSHA256: await digest(payload.aoLabels), aoSourceOrderSHA256: await digest(payload.aoSourceIndices),
      aoPhaseSignsSHA256: await digest(payload.aoPhaseSigns), occupationOrderSHA256: await digest(occupations) }),
    channels: Object.freeze({
      'rhf-occupied': occupied ? Object.freeze({ status: 'selected', sourceOrbitalIndex: occupied.sourceIndex, occupation: 2 }) : Object.freeze({ status: 'missing-occupation' }),
      'rhf-virtual': virtual ? Object.freeze({ status: 'selected', sourceOrbitalIndex: virtual.sourceIndex, occupation: 0 }) : Object.freeze({ status: 'missing-virtual' }),
      'ccsd-density': Object.freeze({ status: densityStatus, sourceOrbitalIndex: null, occupation: null })
    }) });
}

export function createCafesParityPlan(rows) {
  if (!Array.isArray(rows) || rows.length > 100) fail('RESOURCE_LIMIT');
  const seen = new Set();
  const records = rows.map((row, catalogueOrder) => {
    const duplicate = seen.has(row.sampleId); seen.add(row.sampleId);
    if (!/^qm9_\d{6}:frame-\d{6}$/.test(row.sampleId || '')) fail('VALIDATION_FAILED');
    return Object.freeze({ catalogueOrder, sampleId: row.sampleId, formula: row.formula ?? null,
      sourceStatus: duplicate ? 'duplicate' : row.sourceStatus ?? 'missing', sourceRecordSHA256: row.sourceRecordSHA256 ?? null,
      compressedPayloadSHA256: row.compressedPayloadSHA256 ?? null, geometryFrameSHA256: row.geometryFrameSHA256 ?? null,
      ccsdArraySHA256: row.ccsdArraySHA256 ?? null, basisFunctions: row.basisFunctions ?? null,
      sourceSpin: row.sourceSpin ?? null, spinSemantics: row.spinSemantics ?? null, matrixAxes: row.matrixAxes ?? null,
      channels: Object.freeze(Object.fromEntries(channels.map(channel => [channel, row.channels?.[channel] ?? Object.freeze({ status: 'missing-source' })]))) });
  });
  return Object.freeze({ version: 1, records: Object.freeze(records), channels, adapters });
}

export function reduceCafesParityReceipts(plan, byAdapter) {
  if (!plan || plan.version !== 1 || !Array.isArray(plan.records) || plan.records.length > 100
    || !byAdapter || typeof byAdapter !== 'object' || Array.isArray(byAdapter)
    || Object.keys(byAdapter).some(key => !adapters.includes(key))) fail('VALIDATION_FAILED');
  const expected = new Map(), eligible = new Map();
  for (const record of plan.records) for (const channel of channels) {
    const key = record.catalogueOrder + ':' + channel, selection = record.channels[channel];
    expected.set(key, { record, channel });
    if (record.sourceStatus === 'verified' && (selection?.status === 'selected'
      || channel === 'ccsd-density' && selection?.status === 'available')) eligible.set(key, { record, channel });
  }
  const summaries = {}, accepted = Object.fromEntries(adapters.map(adapter => [adapter, new Map()]));
  for (const adapter of adapters) {
    const receipts = byAdapter[adapter] ?? [];
    if (!Array.isArray(receipts) || receipts.length > 300) fail('RESOURCE_LIMIT');
    const seen = new Set(), counts = { planned: eligible.size, observed: 0, zeroField: 0, absent: 0, withheld: 0, missing: eligible.size, rejected: 0, qualified: 0 };
    for (const receipt of receipts) {
      const key = receipt?.catalogueOrder + ':' + receipt?.channel, target = expected.get(key);
      if (!target || seen.has(key)) { counts.rejected++; continue; }
      const { record, channel } = target;
      const identityOk = receipt.adapter === adapter && receipt.sampleId === record.sampleId && receipt.formula === record.formula
        && receipt.sourceRecordSHA256 === record.sourceRecordSHA256 && receipt.geometryFrameSHA256 === record.geometryFrameSHA256
        && receipt.ccsdArraySHA256 === record.ccsdArraySHA256 && receipt.sourceSpin === record.sourceSpin
        && receipt.spinSemantics === record.spinSemantics && receipt.aoLabelsSHA256 === record.matrixAxes?.aoLabelsSHA256
        && receipt.aoSourceOrderSHA256 === record.matrixAxes?.aoSourceOrderSHA256
        && receipt.aoPhaseSignsSHA256 === record.matrixAxes?.aoPhaseSignsSHA256
        && receipt.occupationOrderSHA256 === record.matrixAxes?.occupationOrderSHA256;
      const selection = record.channels[channel];
      const channelOk = (selection?.status === 'selected' || channel === 'ccsd-density' && selection?.status === 'available') && (channel === 'ccsd-density'
        ? receipt.field === 'ccsd-density' && receipt.method === 'source CCSD spin-summed unrelaxed 1-RDM'
          && receipt.units === 'electron/bohr^3' && receipt.fieldSemantics === densitySemantics
          && receipt.sourceOrbitalIndex === null && receipt.occupation === null
          && receipt.phaseConvention === 'density-signed-values-retained' && !Object.hasOwn(receipt,'phaseSign')
        : receipt.field === 'rhf-mo' && receipt.method === 'source RHF' && receipt.units === 'bohr^-3/2'
          && receipt.fieldSemantics === rhfSemantics && receipt.sourceOrbitalIndex === selection.sourceOrbitalIndex
          && receipt.occupation === selection.occupation && receipt.phaseConvention === 'whole-orbital-global-sign-only');
      if (!identityOk || !channelOk || !['observed','zero-field','absent','withheld'].includes(receipt.status)) { counts.rejected++; continue; }
      if (receipt.status === 'observed' && (!hash(receipt.gridDefinitionSHA256) || !hash(receipt.gridComparisonSHA256))) { counts.rejected++; continue; }
      if (eligible.has(key)) { seen.add(key); counts.missing--; }
      accepted[adapter].set(key, receipt);
      counts[receipt.status === 'zero-field' ? 'zeroField' : receipt.status]++;
    }
    summaries[adapter] = Object.freeze(counts);
  }
  const perChannel = Object.fromEntries(channels.map(channel => {
    const selectionKeys=[...eligible].filter(([,v])=>v.channel===channel).map(([key])=>key);
    const per={sourceSelections:selectionKeys.length,interfacesPlanned:selectionKeys.length*adapters.length,
      interfaceObserved:0,interfaceZeroField:0,interfaceAbsent:0,interfaceWithheld:0,interfaceRejected:0,interfaceMissing:0,
      pairedRecordAgreement:0,pairedRecordMismatch:0,pairedRecordZeroField:0,pairedRecordAbsent:0,pairedRecordWithheld:0,
      pairedRecordMissing:0,qualified:0};
    for(const key of selectionKeys){
      const expectedReceiptCount=adapters.length;
      let validCount=0;
      for(const adapter of adapters){
        const r=accepted[adapter].get(key);
        if(r){validCount++;
          if(r.status==='observed')per.interfaceObserved++;
          else if(r.status==='zero-field')per.interfaceZeroField++;
          else if(r.status==='absent')per.interfaceAbsent++;
          else if(r.status==='withheld')per.interfaceWithheld++;
        }
        const {record,channel}=expected.get(key);
        const candidates=(byAdapter[adapter]??[]).filter(x=>x?.catalogueOrder===record.catalogueOrder&&x?.channel===channel);
        per.interfaceRejected+=Math.max(0,candidates.length-(r?1:0));
      }
      per.interfaceMissing+=expectedReceiptCount-validCount;
    }
    for(const key of selectionKeys){const rows=adapters.map(adapter=>accepted[adapter].get(key));
      if(rows.some(x=>!x)){per.pairedRecordMissing++;continue;}
      if(rows.some(x=>x.status==='absent')){per.pairedRecordAbsent++;continue;}
      if(rows.some(x=>x.status==='zero-field')){per.pairedRecordZeroField++;continue;}
      if(rows.some(x=>x.status==='withheld')){per.pairedRecordWithheld++;continue;}
      if(rows.every(x=>x.status==='observed')){
        if(rows.every(x=>x.gridDefinitionSHA256===rows[0].gridDefinitionSHA256&&x.gridComparisonSHA256===rows[0].gridComparisonSHA256))per.pairedRecordAgreement++;
        else per.pairedRecordMismatch++;
      }else per.pairedRecordMissing++;
    }
    return [channel,Object.freeze(per)];
  }));
  const totals=Object.values(perChannel).reduce((sum,x)=>({sourceSelections:sum.sourceSelections+x.sourceSelections,
    interfacesPlanned:sum.interfacesPlanned+x.interfacesPlanned,interfaceObserved:sum.interfaceObserved+x.interfaceObserved}),
    {sourceSelections:0,interfacesPlanned:0,interfaceObserved:0});
  return Object.freeze({ version: 1, recordCount: plan.records.length, plannedSelections: expected.size,
    ...totals, evaluated: 0, qualified: 0, aggregateOnly: true, scientificQualification: false,
    fingerprintAgreementScope:'anonymous per record and field; global orbital sign removed only; density signs retained',
    physicalError:'withheld', densityNormalization:'unverified',
    perChannel: Object.freeze(perChannel), adapters: Object.freeze(summaries) });
}
