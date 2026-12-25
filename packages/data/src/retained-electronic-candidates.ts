/** Filename-indexed JARVIS-WTB candidates. No archive bytes or models are admitted. */
export const retainedElectronicMethod = 'JARVIS-WTB 3D v1';
const retainedArticleRights = Object.freeze({
  sourceArticle: 12473168,
  doi: '10.6084/m9.figshare.12473168.v1',
  articleMetadataSHA256: '83fc82dee1404445cd6538f72fddb898711219f19fa3b5904317f7c315a9c240',
  registryMetadataSHA256: '127760325cbcc0c190b0e279b0c7b470b323cfcfb6f1c1ee203f630163914fde',
  dataCiteDeclaration: Object.freeze({ identifier: 'cc-by-4.0', uri: null }),
  figshareLicense: Object.freeze({ licenseId: null, licenseName: null, licenseURL: null }),
  articleTitle: null,
  articleCreators: null,
  articleTermsStatus: 'unverified',
  memberScopeStatus: 'unverified',
  custody: 'archive-unopened',
  redistribution: 'not-established',
  operatorRestriction: 'reference-only; do not open, stage, export, redistribute, or provide solver inputs'
});
export const retainedElectronicCandidates = Object.freeze([
  Object.freeze({ id: 'JVASP-1002', fileId: 23102750, bytes: 1670211, md5: '654b4324d65abeb58c013c1ef19db582', referenceSHA256: '5fd22f8c754d2803a8992baf4f49465d5267ea647a5dd2a2dd3ed42ac2319b6b', referenceUrl: 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html', referenceGap: '0.731 eV', functional: 'optB88-vdW', rights: retainedArticleRights }),
  Object.freeze({ id: 'JVASP-48', fileId: 23102561, bytes: 2103160, md5: '0939943f83e4d4c6837a1c7d519e0be0', referenceSHA256: '2db6fdb745a98af40fd9c7281372ef791a8c57b186bea7e234df5937a9424d05', referenceUrl: 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-48.html', referenceGap: '0.008 eV', functional: 'optB88-vdW', rights: retainedArticleRights }),
  Object.freeze({ id: 'JVASP-5', fileId: 23102543, bytes: 6782014, md5: '0aa4d26e1592d0614436c9ad4adbca6c', referenceSHA256: '33053de1f74b995b82c50f64b8676ed34cd7f878e43eff5522f04e232fa919c9', referenceUrl: 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-5.html', referenceGap: '1.769 eV', functional: 'optB88-vdW', rights: retainedArticleRights })
]);

export type RetainedElectronicBrowseRow = Readonly<{ structureId: string; id: string; formula: string; sites: number }>;
export type RetainedElectronicSearch = Readonly<{
  operation: 'search'; text: string; formula: string; availability: 'all' | 'listed' | 'absent'
}>;

/** Intersect site composition, formula and filename coverage without modifying the catalogue. */
export function searchRetainedElectronicRows(rows: readonly RetainedElectronicBrowseRow[], query: RetainedElectronicSearch,
  elementsByStructure: ReadonlyMap<string, ReadonlySet<string>>) {
  const raw = query.text.trim();
  if (query.text.length > 64 || query.formula.length > 64 || /[^\x20-\x7e\t\r\n]/.test(raw)) return [];
  const text = raw.toUpperCase();
  const byFile = text.startsWith('FILE:');
  const range = /^SITES:\s*([1-9]\d{0,3})(?:\.\.([1-9]\d{0,3}))?$/.exec(text);
  const lower = Number(range?.[1]), upper = Number(range?.[2] ?? range?.[1]);
  if (text.startsWith('SITES:') && (!range || lower > upper)) return [];
  const exact = text.startsWith('ONLY:');
  const symbols = exact || text.startsWith('ELEMENTS:')
    ? [...new Set(text.slice(exact ? 5 : 9).trim().split(/\s+/))] : null;
  if (symbols && !symbols.every(symbol => /^[A-Z]{1,2}$/.test(symbol))) return [];
  return rows.filter(item => {
    if (query.formula && item.formula !== query.formula) return false;
    const indexed = retainedElectronicCandidates.find(row => row.id === item.id);
    if (query.availability !== 'all' && query.availability !== (indexed ? 'listed' : 'absent')) return false;
    if (byFile) return !!indexed && String(indexed.fileId) === text.slice(5).trim();
    if (range) return Number.isSafeInteger(item.sites) && item.sites >= lower && item.sites <= upper;
    if (symbols) {
      const present = elementsByStructure.get(item.structureId);
      return !!present && (!exact || present.size === symbols.length) && symbols.every(symbol => present.has(symbol));
    }
    return item.id.toUpperCase().includes(text);
  });
}
export type RetainedElectronicQuery = Readonly<{ operation: 'browse' } | { operation: 'lookup'; id: string } | { operation: 'filter'; method: string; candidatesOnly: true }>;

/** One catalogue browse, exact-ID lookup, or candidate-only method-first filter. */
export function queryRetainedElectronicCandidates(rows: readonly RetainedElectronicBrowseRow[], query: RetainedElectronicQuery) {
  const byId = new Map(rows.map(row => [row.id.toUpperCase(), row]));
  const withCandidate = (row: RetainedElectronicBrowseRow) => {
    const candidate = retainedElectronicCandidates.find(item => item.id === row.id);
    return Object.freeze({ ...row, candidate: candidate ? Object.freeze({ method: retainedElectronicMethod, ...candidate }) : null });
  };
  if (query.operation === 'browse') {
    const records = rows.map(row => {
      const entry = withCandidate(row);
      const blocker = entry.candidate
        ? 'Archive unopened. Member rights and orbital evidence remain unverified.'
        : 'No exact filename in the retained index.';
      return Object.freeze({ ...entry, blocker });
    });
    const filenameMatches = records.filter(row => row.candidate).length;
    const coverage = Object.freeze({ requested: rows.length, retained: records.length, filenameMatches,
      missingFilenames: records.length - filenameMatches, archivesInspected: 0, orbitalEvidenceVerified: 0,
      modelsAdmitted: 0, physicallyValidated: 0 });
    return Object.freeze({ status: 'available', method: retainedElectronicMethod, modelAdmissionCount: 0,
      coverage, rows: Object.freeze(records) });
  }
  if (query.operation === 'lookup') {
    const row = byId.get(query.id.toUpperCase());
    return Object.freeze({ status: row ? 'match' : 'no-match', method: retainedElectronicMethod, modelAdmissionCount: 0, row: row ? withCandidate(row) : null });
  }
  if (query.method !== retainedElectronicMethod || query.candidatesOnly !== true)
    return Object.freeze({ status: 'unsupported-method', method: query.method, modelAdmissionCount: 0, rows: Object.freeze([]) });
  return Object.freeze({ status: 'available', method: retainedElectronicMethod, modelAdmissionCount: 0,
    rows: Object.freeze(retainedElectronicCandidates.map(item => byId.get(item.id)).filter((row): row is RetainedElectronicBrowseRow => !!row).map(withCandidate)) });
}
