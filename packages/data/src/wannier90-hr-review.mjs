const fail = code => { throw Object.assign(Error('Wannier90 intake withheld.'), { code }); };
const sha256 = async text => {
  if (!globalThis.crypto?.subtle) fail('DIGEST_UNAVAILABLE');
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
};
const integer = value => Number.isSafeInteger(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const vector = value => Array.isArray(value) && value.length === 3 && value.every(integer);

function validateWsvec(wsvec, rows) {
  if (wsvec === undefined) return { schema: 'not-supplied', applied: false,
    detail: 'No wsvec corrections were supplied; mesh-distance corrections are unavailable.' };
  if (!exact(wsvec, ['schema', 'useWsDistance', 'convention', 'entries']) ||
      wsvec.schema !== 'wannier90-wsvec-entry-review@1' || typeof wsvec.useWsDistance !== 'boolean' ||
      !['added-to-R-before-mesh-phase', 'replaces-R-for-mesh-phase'].includes(wsvec.convention) ||
      !Array.isArray(wsvec.entries) || wsvec.entries.length !== rows.length) fail('WSVEC_UNSUPPORTED');
  const byKey = new Map();
  for (const entry of wsvec.entries) {
    if (!exact(entry, ['R', 'm', 'n', 'shiftCount', 'T']) || !vector(entry.R) ||
        !integer(entry.m) || !integer(entry.n) || entry.m < 1 || entry.n < 1 ||
        !integer(entry.shiftCount) || entry.shiftCount < 1 || !Array.isArray(entry.T) ||
        entry.T.length !== entry.shiftCount || !entry.T.every(vector)) fail('WSVEC_UNSUPPORTED');
    const key = [ ...entry.R, entry.m, entry.n ].join(',');
    if (byKey.has(key) || new Set(entry.T.map(x => x.join(','))).size !== entry.T.length) fail('WSVEC_UNSUPPORTED');
    byKey.set(key, entry);
  }
  if (rows.some(row => !byKey.has([ ...row.R, row.m, row.n ].join(',')))) fail('WSVEC_UNSUPPORTED');
  return { schema: wsvec.schema, useWsDistance: wsvec.useWsDistance, convention: wsvec.convention,
    entries: wsvec.entries.map(x => ({ R: x.R, m: x.m, n: x.n, shiftCount: x.shiftCount, T: x.T })),
    applied: false, detail: 'Supplied shift entries were schema-checked and bound by exact R,m,n; no mesh phase was evaluated.' };
}

/** Inspect supplied hr.dat text only. No physical model or interpolation is performed. */
export async function inspectWannier90Hr(text, expected, options = {}) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 16 * 1024 * 1024) fail('RESOURCE_LIMIT');
  let binding, optionSnapshot;
  try { binding = JSON.parse(JSON.stringify(expected)); optionSnapshot = JSON.parse(JSON.stringify(options)); }
  catch { fail('BINDING_REQUIRED'); }
  expected = binding;
  options = optionSnapshot;
  if (!exact(expected, ['sourceSHA256', 'siteOrder', 'basisCentres', 'cellRows', 'method', 'spin', 'basisOrder', 'translationConvention']) ||
      !digest(expected.sourceSHA256) || !Array.isArray(expected.siteOrder) || expected.siteOrder.length < 1 ||
      !Array.isArray(expected.basisCentres) || !Array.isArray(expected.basisOrder) ||
      !Array.isArray(expected.cellRows) || expected.cellRows.length !== 3 ||
      !expected.cellRows.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)) ||
      typeof expected.method !== 'string' || !expected.method.trim() || typeof expected.spin !== 'string' || !expected.spin.trim() ||
      !['preweighted-expanded', 'raw-degeneracy'].includes(expected.translationConvention)) fail('BINDING_REQUIRED');
  if (options === null || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(key => key !== 'wsvec')) fail('WSVEC_UNSUPPORTED');
  const actualDigest = await sha256(text);
  if (actualDigest !== expected.sourceSHA256) fail('SOURCE_DIGEST_MISMATCH');
  const lines = text.replace(/\r\n?/gu, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length < 4 || !lines[0].trim()) fail('MALFORMED_HR');
  const nw = Number(lines[1].trim()), nr = Number(lines[2].trim());
  if (!integer(nw) || nw < 1 || nw > 512 || !integer(nr) || nr < 1 || nr > 100000) fail('MALFORMED_HR');
  const degeneracyLines = lines.slice(3, 3 + Math.ceil(nr / 15));
  if (degeneracyLines.length !== Math.ceil(nr / 15)) fail('MALFORMED_DEGENERACY');
  const degeneracies = [];
  degeneracyLines.forEach((line, index) => {
    const values = line.trim().split(/\s+/u).map(Number);
    const expectedCount = Math.min(15, nr - index * 15);
    if (values.length !== expectedCount || values.some(x => !integer(x) || x < 1)) fail('MALFORMED_DEGENERACY');
    degeneracies.push(...values);
  });
  const data = lines.slice(3 + degeneracyLines.length);
  if (data.length !== nr * nw * nw) fail('INCOMPLETE_HR');
  const rows = [], seen = new Set(), translations = new Map();
  for (const line of data) {
    const fields = line.trim().split(/\s+/u).map(Number);
    if (fields.length !== 7) fail('MALFORMED_HR_ROW');
    const [rx, ry, rz, m, n, re, im] = fields;
    if (![rx, ry, rz, m, n].every(integer) || ![re, im].every(Number.isFinite) ||
        m < 1 || n < 1 || m > nw || n > nw) fail('MALFORMED_HR_ROW');
    const R = [rx, ry, rz], key = [ ...R, m, n ].join(',');
    if (seen.has(key)) fail('DUPLICATE_HR_ROW');
    seen.add(key);
    const translationKey = R.join(',');
    translations.set(translationKey, (translations.get(translationKey) ?? 0) + 1);
    rows.push({ R, m, n, re, im });
  }
  if (translations.size !== nr || [...translations.values()].some(count => count !== nw * nw)) fail('MATRIX_COVERAGE_FAILED');
  const lookup = new Map(rows.map(row => [[ ...row.R, row.m, row.n ].join(','), row]));
  for (const row of rows) {
    const reverse = lookup.get([ ...row.R.map(value => -value), row.n, row.m ].join(','));
    if (!reverse || Math.abs(reverse.re - row.re) > 1e-8 || Math.abs(reverse.im + row.im) > 1e-8) fail('HERMITICITY_FAILED');
  }
  if (expected.basisCentres.length !== nw || expected.basisOrder.length !== nw ||
      expected.siteOrder.some(site => typeof site !== 'string' || !site.trim()) ||
      expected.siteOrder.some((site, index) => expected.siteOrder.indexOf(site) !== index) ||
      expected.basisOrder.some((basis, index) => !exact(basis, ['index', 'siteId', 'centre', 'orbital']) ||
        basis.index !== index + 1 || !expected.siteOrder.includes(basis.siteId) ||
        !Array.isArray(basis.centre) || basis.centre.length !== 3 || !basis.centre.every(Number.isFinite) ||
        typeof basis.orbital !== 'string' || !basis.orbital.trim() ||
        !exact(expected.basisCentres[index], ['index', 'siteId', 'centre']) || expected.basisCentres[index].index !== index + 1 ||
        expected.basisCentres[index].siteId !== basis.siteId ||
        JSON.stringify(expected.basisCentres[index].centre) !== JSON.stringify(basis.centre))) fail('BASIS_BINDING_MISMATCH');
  const wsvec = validateWsvec(options.wsvec, rows);
  return Object.freeze({ schema: 'wannier90-hr-review@2', sourceSHA256: actualDigest, sourceVerified: true,
    requestBinding: { siteOrder: expected.siteOrder, basisCentres: expected.basisCentres,
      basisOrder: expected.basisOrder, cellRows: expected.cellRows, method: expected.method, spin: expected.spin },
    wannierCount: nw, translationCount: nr, degeneracies, degeneracyTreatment: expected.translationConvention === 'preweighted-expanded'
      ? 'reported-only; already-expanded/preweighted input must not be weighted again'
      : 'reported-only; raw degeneracies retained for one downstream application; no matrix evaluation here',
    translationConvention: expected.translationConvention, matrixCoverage: { requiredPerTranslation: nw * nw,
      observedRows: rows.length, uniqueTranslations: translations.size, complete: true }, rows, wsvec,
    positionOperator: { supplied: false, usable: false }, rights: { status: 'not-verified', redistribution: false },
    solverExecuted: false, interpolationPerformed: false, bandFidelity: 'not-assessed',
    limitations: ['No independent rights or source provenance verification.', 'No position matrix; centres do not replace position-operator data.',
      'No interpolation, reciprocal-periodicity check, or off-path validation.', 'No wsvec correction is applied.'] });
}
