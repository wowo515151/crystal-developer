import analog from '../../candidates/reference/mgo-magnesite-calcination-analog.json' with { type: 'json' };

/** Assess nominal source context only. This service cannot admit a terminal pack. */
export function assessMgoMagnesiteCalcinationContext(request) {
  const fields = ['feedPhase', 'feedForm', 'productPhase', 'temperatureC', 'dwellSeconds', 'atmosphere'];
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      Object.keys(request).length !== fields.length || !fields.every(key => Object.hasOwn(request, key)) ||
      typeof request.feedPhase !== 'string' || typeof request.feedForm !== 'string' ||
      typeof request.productPhase !== 'string' || !Number.isFinite(request.temperatureC) ||
      !Number.isFinite(request.dwellSeconds) || request.dwellSeconds <= 0 ||
      !(request.atmosphere === null || typeof request.atmosphere === 'string')) {
    throw new TypeError('An explicit finite source context is required.');
  }
  const expected = analog.observation;
  const mismatches = ['feedPhase', 'feedForm', 'productPhase', 'temperatureC', 'dwellSeconds']
    .filter(key => request[key] !== expected[key]);
  // The source does not specify atmosphere, so any requested atmosphere is unresolved.
  if (request.atmosphere !== null) mismatches.push('atmosphere');
  return {
    analogId: analog.id,
    status: mismatches.length ? 'context-not-established' : 'nominal-source-context-only',
    mismatches,
    source: { doi: analog.source.doi, license: analog.source.license, url: analog.source.url,
      citation: analog.source.citation, licenseUrl: analog.source.licenseUrl,
      adaptation: analog.source.adaptation },
    coproductEvidence: expected.coproductEvidence,
    candidateParent: null,
    candidateAdmission: false,
    physicalQualification: false,
    acceptedYield: null,
    quantitativePhasePurity: null,
  };
}
