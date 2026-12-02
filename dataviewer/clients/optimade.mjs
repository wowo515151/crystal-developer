import { boundedJson, queryText } from './http.mjs';

const commonLicense = 'OPTIMADE standardizes API access, not provider data rights. Check the provider record and source terms before reuse.';
export const optimadeProviders = Object.freeze(Object.fromEntries(Object.entries({
  'optimade-aflow': { id: 'optimade-aflow', name: 'AFLOW', base: 'https://aflow.org/API/optimade', homepage: 'https://aflow.org', sourceUrl: 'https://providers.optimade.org/index-metadbs/aflow/v1/links', license: 'AFLOW data are openly accessible; check AFLOW attribution and reuse terms for each record.' },
  'optimade-alexandria': { id: 'optimade-alexandria', name: 'Alexandria (PBE)', base: 'https://alexandria.icams.rub.de/pbe', homepage: 'https://alexandria.icams.rub.de', sourceUrl: 'https://providers.optimade.org/index-metadbs/alexandria/v1/links', license: commonLicense },
  'optimade-cod': { id: 'optimade-cod', name: 'Crystallography Open Database (OPTIMADE)', base: 'https://www.crystallography.net/cod/optimade', homepage: 'https://www.crystallography.net/cod', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/cod.html', license: 'COD is documented as open access; cite the database and original publication, and verify record-level rights before republication.' },
  'optimade-jarvis': { id: 'optimade-jarvis', name: 'JARVIS-DFT', base: 'https://jarvis.nist.gov/optimade/jarvisdft', homepage: 'https://jarvis.nist.gov', sourceUrl: 'https://providers.optimade.org/index-metadbs/jarvis/v1/links', license: commonLicense },
  'optimade-oqmd': { id: 'optimade-oqmd', name: 'OQMD', base: 'https://oqmd.org/optimade', homepage: 'https://oqmd.org', sourceUrl: 'https://providers.optimade.org/index-metadbs/oqmd/v1/links', license: commonLicense },
  'optimade-nomad': { id: 'optimade-nomad', name: 'NOMAD', base: 'https://nomad-lab.eu/prod/v1/optimade', homepage: 'https://nomad-lab.eu', sourceUrl: 'https://providers.optimade.org/index-metadbs/nmd/v1/links', license: commonLicense },
  'optimade-mp': { id: 'optimade-mp', name: 'Materials Project (OPTIMADE)', base: 'https://optimade.materialsproject.org', homepage: 'https://materialsproject.org', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/mp.html', license: 'Materials Project data are public; cite the database version and follow current Materials Project terms.' },
  'materials-cloud-mc3d-pbesol-v2': { id: 'materials-cloud-mc3d-pbesol-v2', name: 'Materials Cloud MC3D PBEsol-v2', base: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2', homepage: 'https://archive.materialscloud.org/record/2025.139', sourceUrl: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2/v1/', license: 'Public OPTIMADE endpoint; the dataset record does not state a license in the viewed metadata. Cite DOI 10.24435/materialscloud:jn-ac and verify upstream source rights before republication.' },
}).map(([id, provider]) => [id, Object.freeze(provider)])));

const sourceFor = (provider) => provider.id;

function compositionFilter(raw) {
  const query = raw.replace(/[\s._-]/gu, '');
  const symbols = [...query.matchAll(/[A-Z][a-z]?/gu)].map(([symbol]) => symbol);
  const rest = query.replace(/[A-Z][a-z]?/gu, '').replace(/\d+/gu, '');
  if (!symbols.length || rest || symbols.some((symbol) => symbol.length > 2)) throw new TypeError('OPTIMADE search accepts a chemical formula or element symbols (for example, SiO2 or Fe)');
  const distinct = [...new Set(symbols)];
  return distinct.length === 1
    ? `elements HAS "${distinct[0]}"`
    : `elements HAS ALL ${distinct.map((symbol) => `"${symbol}"`).join(', ')}`;
}

function itemResult(provider, item) {
  const attr = item.attributes ?? {};
  return { id: String(item.id), source: provider.id,
    title: `${provider.name} ${attr.chemical_formula_descriptive ?? attr.chemical_formula_reduced ?? item.id}`,
    format: 'xyz', sourceUrl: `${provider.base}/v1/structures/${encodeURIComponent(String(item.id))}`,
    metadata: { chemicalFormula: attr.chemical_formula_descriptive ?? null, reducedFormula: attr.chemical_formula_reduced ?? null,
      nsites: attr.nsites ?? null, latticeVectors: attr.lattice_vectors ?? null }, license: provider.license };
}

export function createOptimadeClient(provider) {
  if (!provider || !Object.values(optimadeProviders).some((known) => known === provider)) throw new TypeError('OPTIMADE provider must be selected from the built-in allowlist');
  const origin = new URL(provider.base).origin;
  return {
    async search(query, { signal, fetchImpl } = {}) {
      const term = queryText(query);
      const url = new URL(`${provider.base}/v1/structures`);
      url.searchParams.set('filter', compositionFilter(term));
      url.searchParams.set('page_limit', '20');
      url.searchParams.set('response_fields', 'chemical_formula_descriptive,chemical_formula_reduced,nsites,lattice_vectors');
      const json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000 });
      return (json?.data ?? []).slice(0, 20).filter((item) => typeof item?.id === 'string').map((item) => itemResult(provider, item));
    },
    async load(id, { signal, fetchImpl } = {}) {
      const key = queryText(String(id), 'OPTIMADE structure ID', 160);
      const url = new URL(`${provider.base}/v1/structures/${encodeURIComponent(key)}`);
      url.searchParams.set('response_fields', 'chemical_formula_descriptive,chemical_formula_reduced,nsites,lattice_vectors,cartesian_site_positions,species_at_sites,species');
      const json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 8 * 1024 * 1024 });
      const item = Array.isArray(json?.data) ? json.data[0] : json?.data;
      if (!item?.id || !item?.attributes) throw new Error(`${provider.name}: no structure returned for this ID`);
      const attr = item.attributes;
      const lattice = attr.lattice_vectors;
      if (!Array.isArray(lattice) || lattice.length !== 3 || lattice.some((row) => !Array.isArray(row) || row.length !== 3 || row.some((v) => !Number.isFinite(v)))) throw new Error(`${provider.name}: structure has no valid 3×3 lattice_vectors`);
      const sites = attr.species_at_sites;
      const species = attr.species;
      if (!Array.isArray(sites) || !Array.isArray(species) || sites.length > 100_000) throw new Error(`${provider.name}: structure has invalid or oversized site data`);
      const symbolByName = new Map();
      for (const entry of species) {
        const symbols = entry?.chemical_symbols;
        const concentration = entry?.concentration;
        if (!Array.isArray(symbols) || symbols.length !== 1 || !/^[A-Z][a-z]?$/u.test(symbols[0]) || !Array.isArray(concentration) || concentration.length !== 1 || concentration[0] !== 1) {
          throw new Error(`${provider.name}: disordered or non-element species cannot be represented as XYZ atoms`);
        }
        symbolByName.set(entry.name, symbols[0]);
      }
      const positions = attr.cartesian_site_positions ?? (Array.isArray(attr.fractional_site_positions)
        ? attr.fractional_site_positions.map((f) => [0, 1, 2].map((axis) => f[0] * lattice[0][axis] + f[1] * lattice[1][axis] + f[2] * lattice[2][axis]))
        : null);
      if (!Array.isArray(positions) || positions.length !== sites.length || positions.some((pos) => !Array.isArray(pos) || pos.length !== 3 || pos.some((v) => !Number.isFinite(v)))) throw new Error(`${provider.name}: structure has invalid or missing atom positions`);
      const symbols = sites.map((site) => symbolByName.get(site));
      if (symbols.some((symbol) => !symbol)) throw new Error(`${provider.name}: site references an unknown species`);
      const formula = String(attr.chemical_formula_descriptive ?? attr.chemical_formula_reduced ?? item.id).replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, 120);
      const comment = `CrystalDeveloper OPTIMADE ${provider.name}; formula=${formula}; lattice=${JSON.stringify(lattice)}`;
      const data = `${symbols.length}\n${comment}\n${symbols.map((symbol, index) => `${symbol} ${positions[index].map((v) => Number(v).toFixed(6)).join(' ')}`).join('\n')}\n`;
      return { id: String(item.id), source: provider.id, title: `${provider.name} ${formula}`, format: 'xyz', data,
        metadata: { chemicalFormula: formula, latticeVectors: lattice, siteCount: symbols.length, coordinateUnits: 'angstrom', sourceFormat: 'OPTIMADE JSON', description: 'Normalized XYZ from OPTIMADE JSON; Cartesian coordinates rounded to six decimal places. Source lattice vectors and units retained; XYZ is not the original provider JSON.', retrievedAt: new Date().toISOString() },
        sourceUrl: url.href, license: provider.license };
    },
  };
}
