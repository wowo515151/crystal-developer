const check = (value, code) => { if (!value) throw Object.assign(Error(code), { code }); };

/** Project an explicitly pinned CID cohort to source metadata only.
 * Provider text and chemical property values remain on the hosted runner.
 */
export function projectPubChemIdentityStructureSummary(capture, profile) {
  check(profile?.scope === 'pubchem-identity-structure-selected-cid' &&
    Array.isArray(profile?.priorCandidates) && profile.priorCandidates.length === 16 &&
    Array.isArray(profile?.priorControlCids) && profile.priorControlCids.length === 6 &&
    Array.isArray(profile?.cohort) && profile.cohort.length === 8, 'PROFILE_SHAPE');
  const allPositions = new Map(profile.priorCandidates.map(row => [row.position, row]));
  check(allPositions.size === 16 && allPositions.has(14) && allPositions.get(14).outcome === 'absent' &&
    profile.priorCandidates.filter(row => row.outcome === 'single-candidate').length === 15, 'PRIOR_INVENTORY');
  const candidates = profile.priorCandidates.filter(row => row.outcome === 'single-candidate');
  const cids = candidates.map(row => row.cid);
  check(new Set(cids).size === 15 && profile.priorControlCids.every(cid => /^\d+$/.test(cid)), 'PRIOR_CIDS');
  const overlaps = cids.filter(cid => profile.priorControlCids.includes(cid));
  check(JSON.stringify(overlaps) === JSON.stringify(['223']), 'CONTROL_OVERLAP');
  const eligiblePositions = new Set(profile.cohort.map(row => row.position));
  check(eligiblePositions.size === profile.cohort.length &&
    JSON.stringify(profile.cohort.map(row => row.position)) === JSON.stringify([1,2,3,4,5,6,8,10]) &&
    profile.cohort.every(row => {
      const candidate = allPositions.get(row.position);
      return candidate?.outcome === 'single-candidate' && candidate.cid === row.cid && candidate.queryClass === row.queryClass &&
        !profile.priorControlCids.includes(row.cid);
    }), 'COHORT_BINDING');
  check(capture?.format === 'pubchem-chemical-identity-capture@1' && Array.isArray(capture.records) &&
    JSON.stringify(capture.cids) === JSON.stringify(profile.cohort.map(row => row.cid)) &&
    capture.records.length === profile.cohort.length, 'CAPTURE_BINDING');

  const records = profile.cohort.map((requested, index) => {
    const source = capture.records[index];
    check(source?.cid === requested.cid, 'CID_ORDER');
    const sdf = source.sdf;
    const properties = source.properties;
    check(sdf && properties && ['captured','unavailable'].includes(sdf.status) &&
      ['captured','unavailable'].includes(properties.status) && Array.isArray(source.sdfAttempts) &&
      source.sdfAttempts.length <= 2, 'SOURCE_STATE');
    const sdfIdentity = sdf.status === 'captured' ? sdf.cidCheck : 'not-checked';
    const propertyIdentity = properties.status === 'captured' ? properties.cidCheck : 'not-checked';
    const dimension = sdf.status === 'captured' ? sdf.dimension : null;
    const identityMatched = sdfIdentity === 'matched' && propertyIdentity === 'matched';
    const identityConflict = sdfIdentity === 'mismatch' || propertyIdentity === 'mismatch';
    const disposition = !identityMatched ? (sdf.status === 'unavailable' || properties.status === 'unavailable'
      ? 'unavailable-or-incomplete' : identityConflict ? 'identity-conflict' : 'identity-incomplete')
      : dimension === 3 ? 'cid-matched-3d-available'
      : dimension === 2 ? 'cid-matched-2d-only' : 'dimension-unknown';
    const propertyFieldsPresent = properties.status === 'captured' && properties.properties
      ? Object.fromEntries(Object.entries(properties.properties).filter(([key]) => key !== 'cid')
        .map(([key, value]) => [key, value !== null])) : null;
    return {
      priorPosition: requested.position,
      cid: requested.cid,
      queryClass: requested.queryClass,
      source: 'pubchem',
      sdf: sdf.status === 'captured' ? { status: 'captured', dimension, cidCheck: sdfIdentity,
        sha256: sdf.sha256, retrievalUrl: sdf.url,
        attempts: source.sdfAttempts.map(({ url, recordedAt, outcome, sha256, selected }) =>
          ({ url, recordedAt, outcome, sha256, selected })) } : { status: 'unavailable', reason: sdf.reason },
      properties: properties.status === 'captured' ? { status: 'captured', cidCheck: propertyIdentity,
        sha256: properties.sha256, retrievalUrl: properties.url, fieldsPresent: propertyFieldsPresent }
        : { status: 'unavailable', reason: properties.reason },
      identityMatched,
      disposition
    };
  });
  const summaryByClass = Object.fromEntries([...new Set(profile.cohort.map(row => row.queryClass))].sort().map(queryClass => {
    const rows = records.filter(row => row.queryClass === queryClass);
    return [queryClass, { requested: rows.length,
      cidMatched3dAvailable: rows.filter(row => row.disposition === 'cid-matched-3d-available').length,
      cidMatched2dOnly: rows.filter(row => row.disposition === 'cid-matched-2d-only').length,
      identityConflict: rows.filter(row => row.disposition === 'identity-conflict').length,
      identityIncomplete: rows.filter(row => row.disposition === 'identity-incomplete').length,
      unavailableOrIncomplete: rows.filter(row => row.disposition === 'unavailable-or-incomplete').length,
      dimensionUnknown: rows.filter(row => row.disposition === 'dimension-unknown').length }];
  }));
  return {
    schema: 'crystaldeveloper.pubchem-identity-structure-summary@1',
    source: 'PubChem',
    priorReceipt: { path: profile.priorReceiptPath, sha256: profile.priorReceiptSHA256,
      runId: profile.priorRunId, sourceCommit: profile.priorSourceCommit },
    requested: records.length,
    records,
    summaryByQueryClass: summaryByClass,
    priorInventory: { requestedPositions: 16, singleCandidatePositions: 15, absentPositions: [14],
      priorControlCids: [...profile.priorControlCids], overlappingPriorCandidateCids: overlaps,
      overlappingCandidateExcludedFromThisCohort: overlaps.filter(cid => !records.some(row => row.cid === cid)),
      independentHoldoutQueriesSearched: false },
    interpretation: {
      queryClassIsIntentOnly: true,
      cidChecksAuthenticateReturnedRecordAssociationOnly: true,
      chemicalNameOrIsomerIdentityEstablished: false,
      scientificAdmission: false,
      automaticSelection: false,
      solverExecuted: false,
      rawProviderPayloadPublished: false,
      rawProviderPropertyValuesPublished: false,
      rights: 'PubChem aggregates contributed data; check individual source terms before reuse.'
    }
  };
}
