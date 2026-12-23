// Qualification-only network boundary for the fixed genuine acquisition cohort.
const fetchOriginal = globalThis.fetch;
const allowed = new Set(['180','887','2519'].flatMap(cid => ['3d','2d'].map(dimension =>
  `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=${dimension}`)));
const seen = new Set();
globalThis.fetch = (url, init) => {
  if (!allowed.has(String(url)) || seen.has(String(url)) || init?.credentials !== 'omit' || init?.redirect !== 'error')
    throw Error('Outside fixed provider request scope');
  seen.add(String(url));
  return fetchOriginal(url, init);
};
