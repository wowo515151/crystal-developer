import { boundedJson, queryText } from './http.mjs';
import { resolveQuery, sameFormula } from './query.mjs';

const commonLicense = 'OPTIMADE standardizes API access, not provider data rights. Check the provider record and source terms before reuse.';
export const optimadeProviders = Object.freeze(Object.fromEntries(Object.entries({
  'optimade-aflow': { id: 'optimade-aflow', name: 'AFLOW', base: 'https://aflow.org/API/optimade', homepage: 'https://aflow.org', sourceUrl: 'https://providers.optimade.org/index-metadbs/aflow/v1/links', license: 'AFLOW data are openly accessible; check AFLOW attribution and reuse terms for each record.' },
  'optimade-alexandria': { id: 'optimade-alexandria', name: 'Alexandria (PBE)', base: 'https://alexandria.icams.rub.de/pbe', homepage: 'https://alexandria.icams.rub.de', sourceUrl: 'https://providers.optimade.org/index-metadbs/alexandria/v1/links', spaceGroupProperty: '_alexandria_space_group', license: commonLicense },
  'optimade-cod': { id: 'optimade-cod', name: 'Crystallography Open Database (OPTIMADE)', base: 'https://www.crystallography.net/cod/optimade', homepage: 'https://www.crystallography.net/cod', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/cod.html', license: 'COD is documented as open access; cite the database and original publication, and verify record-level rights before republication.' },
  'optimade-jarvis': { id: 'optimade-jarvis', name: 'JARVIS-DFT', base: 'https://jarvis.nist.gov/optimade/jarvisdft', homepage: 'https://jarvis.nist.gov', sourceUrl: 'https://providers.optimade.org/index-metadbs/jarvis/v1/links', trailingSlash: true, license: commonLicense },
  'optimade-oqmd': { id: 'optimade-oqmd', name: 'OQMD', base: 'https://oqmd.org/optimade', homepage: 'https://oqmd.org', sourceUrl: 'https://providers.optimade.org/index-metadbs/oqmd/v1/links', license: commonLicense },
  // NOMAD's official provider info page lists this OPTIMADE base; the client appends /v1/structures.
  'optimade-nomad': { id: 'optimade-nomad', name: 'NOMAD', base: 'https://nomad-lab.eu/prod/v1/optimade', homepage: 'https://nomad-lab.eu', sourceUrl: 'https://providers.optimade.org/index-metadbs/nmd/v1/links', license: commonLicense },
  'optimade-mp': { id: 'optimade-mp', name: 'Materials Project (OPTIMADE)', base: 'https://optimade.materialsproject.org', homepage: 'https://materialsproject.org', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/mp.html', license: 'Materials Project data are public; cite the database version and follow current Materials Project terms.' },
  'materials-cloud-mc3d-pbesol-v2': { id: 'materials-cloud-mc3d-pbesol-v2', name: 'Materials Cloud MC3D PBEsol-v2', base: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2', homepage: 'https://archive.materialscloud.org/record/2025.139', sourceUrl: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2/v1/', license: 'Public OPTIMADE endpoint; the dataset record does not state a license in the viewed metadata. Cite DOI 10.24435/materialscloud:jn-ac and verify upstream source rights before republication.' },
  'materials-cloud-mc3d-pbe-v1': { id: 'materials-cloud-mc3d-pbe-v1', name: 'Materials Cloud MC3D PBE-v1', base: 'https://optimade.materialscloud.org/main/mc3d-pbe-v1', homepage: 'https://optimade.materialscloud.org/', sourceUrl: 'https://optimade.materialscloud.org/', license: 'PSDI lists multiple licenses for this dataset. Some original starting CIFs or ICSD/MPDS provenance may be withheld where redistribution is restricted; this endpoint serves its published final DFT-relaxed structures. Check record-level terms before reuse, cite MC3D, and retain returned provenance and source URLs.' },
  'optimade-odbx-gnome': { id: 'optimade-odbx-gnome', name: 'Open Database of Xtals · GNoME', base: 'https://optimade-gnome.odbx.science', homepage: 'https://odbx.science', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/odbx.html', license: 'CC BY-NC 4.0 per the PSDI dataset record; noncommercial use with attribution only. Cite GNoME and verify applicable source-record terms.' },
  'optimade-odbx-misc': { id: 'optimade-odbx-misc', name: 'Open Database of Xtals · Miscellaneous discovery data', base: 'https://optimade-misc.odbx.science', homepage: 'https://odbx.science', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/odbx.html', license: commonLicense },
  'optimade-matterverse': { id: 'optimade-matterverse', name: 'Matterverse', base: 'https://optimade.matterverse.ai', homepage: 'https://matterverse.ai', sourceUrl: 'https://providers.optimade.org/index-metadbs/matterverse/v1/links', searchStructureFields: true, filteredRecordLoad: true, license: 'Public OPTIMADE endpoint; verify Matterverse record and dataset terms before reuse.' },
  'optimade-anyterial-altermagnets': { id: 'optimade-anyterial-altermagnets', name: 'Anyterial Altermagnets', base: 'https://altermagnets.anyterial.se/optimade/amdb', homepage: 'https://www.anyterial.se', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/anyterial.html', license: 'Provider describes its databases as open; confirm the dataset terms and record attribution before reuse.' },
}).map(([id, provider]) => [id, Object.freeze(provider)])));

const sourceFor = (provider) => provider.id;
const structuresUrl = (provider) => `${provider.base}/v1/structures${provider.trailingSlash ? '/' : ''}`;

function compositionFilter(intent, provider) {
  const spaceGroupProperty = provider.spaceGroupProperty ?? 'space_group_it_number';
  if (intent.intent === 'phase') return `chemical_formula_reduced="${intent.phase.formula}" AND ${spaceGroupProperty}=${intent.phase.spaceGroupITNumber}`;
  if (intent.intent === 'formula') return `chemical_formula_reduced="${intent.formula.canonical}"`;
  if (intent.intent === 'identifier') return `id="${String(intent.recordId ?? intent.numericId).replaceAll('"', '\\"')}"`;
  throw new TypeError('OPTIMADE search requires an exact formula or named phase');
}

function itemResult(provider, item) {
  const attr = item.attributes ?? {};
  return { id: String(item.id), source: provider.id,
    title: `${provider.name} ${attr.chemical_formula_descriptive ?? attr.chemical_formula_reduced ?? item.id}`,
    format: 'xyz', sourceUrl: `${provider.base}/v1/structures/${encodeURIComponent(String(item.id))}${provider.trailingSlash ? '/' : ''}`,
    metadata: { chemicalFormula: attr.chemical_formula_descriptive ?? null, reducedFormula: attr.chemical_formula_reduced ?? null,
      nsites: attr.nsites ?? null, latticeVectors: attr.lattice_vectors ?? null,
      spaceGroupITNumber: attr.space_group_it_number ?? attr._alexandria_space_group ?? null }, license: provider.license };
}

export function createOptimadeClient(provider) {
  if (!provider || !Object.values(optimadeProviders).some((known) => known === provider)) throw new TypeError('OPTIMADE provider must be selected from the built-in allowlist');
  const origin = new URL(provider.base).origin;
  const searchedRecords = new Map();
  return {
    async search(query, { signal, fetchImpl } = {}) {
      const intent = typeof query === 'object' && query?.intent ? query : resolveQuery(query);
      if (intent.intent !== 'formula' && intent.intent !== 'phase' && intent.intent !== 'identifier') return [];
      const term = queryText(intent.text);
      const url = new URL(structuresUrl(provider));
      url.searchParams.set('filter', compositionFilter(intent, provider));
      url.searchParams.set('page_limit', '30');
      const responseFields = ['chemical_formula_descriptive', 'chemical_formula_reduced', 'nsites', 'lattice_vectors'];
      if (intent.intent === 'phase') responseFields.push(provider.spaceGroupProperty ?? 'space_group_it_number', 'species_at_sites', 'species', 'cartesian_site_positions');
      else if (provider.searchStructureFields) responseFields.push('species_at_sites', 'species', 'cartesian_site_positions');
      url.searchParams.set('response_fields', responseFields.join(','));
      const json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000 });
      const rows = (json?.data ?? []).slice(0, 30).filter((item) => typeof item?.id === 'string');
      if (provider.searchStructureFields) {
        const now = Date.now();
        for (const [id, cached] of searchedRecords) if (cached.expiresAt <= now) searchedRecords.delete(id);
        for (const item of rows) if (item?.attributes?.cartesian_site_positions && item?.attributes?.species_at_sites && item?.attributes?.species) {
          searchedRecords.delete(item.id);
          searchedRecords.set(item.id, { item, url: url.href, expiresAt: now + 120_000 });
          while (searchedRecords.size > 20) searchedRecords.delete(searchedRecords.keys().next().value);
        }
      }
      return rows.flatMap((item) => {
        const attr = item.attributes ?? {};
        const formula = attr.chemical_formula_reduced ?? attr.chemical_formula_descriptive;
        if (intent.intent === 'formula' && !sameFormula(formula, intent.formula)) return [];
        if (intent.intent === 'phase' && !sameFormula(formula, intent.phase.formula)) return [];
        const result = itemResult(provider, item);
        if (intent.intent === 'phase') {
          const spaceGroupProperty = provider.spaceGroupProperty ?? 'space_group_it_number';
          const spaceGroup = attr[spaceGroupProperty];
          if (spaceGroup !== intent.phase.spaceGroupITNumber || !hasPhaseIdentity(attr, intent.phase, spaceGroup)) return [];
          result.title = `${provider.name} ${formula} · ${intent.phase.phase}`;
          result.metadata.phaseIdentity = intent.phase.phase;
          result.metadata.spaceGroupITNumber = spaceGroup;
          result.metadata.structureIdentity = `space group ${intent.phase.spaceGroupITNumber}, elemental carbon, checked coordination and bond angles for ${intent.phase.phase}`;
        }
        return [result];
      }).slice(0, 20);
    },
    async load(id, { signal, fetchImpl } = {}) {
      const key = queryText(String(id), 'OPTIMADE structure ID', 160);
      const responseFields = ['chemical_formula_descriptive', 'chemical_formula_reduced', 'nsites', 'lattice_vectors', 'cartesian_site_positions', 'species_at_sites', 'species'];
      if (provider.spaceGroupProperty) responseFields.push(provider.spaceGroupProperty);
      let item, retrievalUrl, retrievalMode;
      const cached = provider.searchStructureFields ? searchedRecords.get(key) : null;
      if (cached && cached.expiresAt > Date.now()) {
        item = cached.item;
        retrievalUrl = cached.url;
        retrievalMode = 'formula-search-response-cache';
      } else if (provider.filteredRecordLoad) {
        const url = new URL(structuresUrl(provider));
        url.searchParams.set('filter', `id="${key.replaceAll('"', '\\"')}"`);
        url.searchParams.set('page_limit', '1');
        url.searchParams.set('response_fields', responseFields.join(','));
        const json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000 });
        item = (json?.data ?? []).find((record) => record?.id === key);
        retrievalUrl = url.href;
        retrievalMode = 'exact-id-filter';
      } else {
        const url = new URL(`${provider.base}/v1/structures/${encodeURIComponent(key)}${provider.trailingSlash ? '/' : ''}`);
        url.searchParams.set('response_fields', responseFields.join(','));
        const json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 8 * 1024 * 1024 });
        item = Array.isArray(json?.data) ? json.data[0] : json?.data;
        retrievalUrl = url.href;
        retrievalMode = 'record-endpoint';
      }
      if (!item?.id || !item?.attributes) throw new Error(`${provider.name}: no structure returned for this ID`);
      if (item.id !== key) throw new Error(`${provider.name}: returned structure ID did not match the requested ID`);
      const attr = item.attributes;
      const lattice = attr.lattice_vectors;
      if (!Array.isArray(lattice) || lattice.length !== 3 || lattice.some((row) => !Array.isArray(row) || row.length !== 3 || row.some((v) => !Number.isFinite(v)))) throw new Error(`${provider.name}: structure has no valid 3×3 lattice_vectors`);
      const hasUsableCell = usableLattice(lattice);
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
      const positions = attr.cartesian_site_positions ?? (hasUsableCell && Array.isArray(attr.fractional_site_positions)
        ? attr.fractional_site_positions.map((f) => [0, 1, 2].map((axis) => f[0] * lattice[0][axis] + f[1] * lattice[1][axis] + f[2] * lattice[2][axis]))
        : null);
      if (!Array.isArray(positions) || positions.length !== sites.length || positions.some((pos) => !Array.isArray(pos) || pos.length !== 3 || pos.some((v) => !Number.isFinite(v)))) throw new Error(`${provider.name}: structure has invalid or missing atom positions`);
      const symbols = sites.map((site) => symbolByName.get(site));
      if (symbols.some((symbol) => !symbol)) throw new Error(`${provider.name}: site references an unknown species`);
      const formula = String(attr.chemical_formula_descriptive ?? attr.chemical_formula_reduced ?? item.id).replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, 120);
      const comment = `CrystalDeveloper OPTIMADE ${provider.name}; formula=${formula}; ${hasUsableCell ? `lattice=${JSON.stringify(lattice)}` : 'provider-cell-unavailable: source lattice vectors are singular'}`;
      const data = `${symbols.length}\n${comment}\n${symbols.map((symbol, index) => `${symbol} ${positions[index].map((v) => Number(v).toFixed(6)).join(' ')}`).join('\n')}\n`;
      const metadata = { chemicalFormula: formula, spaceGroupITNumber: attr[provider.spaceGroupProperty ?? 'space_group_it_number'] ?? null, siteCount: symbols.length, coordinateUnits: 'angstrom', sourceFormat: 'OPTIMADE JSON', retrievalMode, description: hasUsableCell
        ? 'Normalized XYZ from OPTIMADE JSON; Cartesian coordinates rounded to six decimal places. Source lattice vectors and units retained; XYZ is not the original provider JSON.'
        : 'Cartesian atom coordinates from OPTIMADE JSON; the provider lattice is singular, so periodic cell vectors are unavailable. This XYZ is non-periodic and is not the original provider JSON.', retrievedAt: new Date().toISOString() };
      if (hasUsableCell) metadata.latticeVectors = lattice;
      else { metadata.providerCellStatus = 'unavailable'; metadata.geometryType = 'Cartesian atoms; provider cell unavailable'; }
      return { id: String(item.id), source: provider.id, title: `${provider.name} ${formula}`, format: 'xyz', data,
        metadata,
        sourceUrl: retrievalUrl, license: provider.license };
    },
  };
}

function usableLattice(lattice) {
  const [a, b, c] = lattice;
  const determinant = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const scale = Math.max(...lattice.map((row) => Math.hypot(...row)));
  return Number.isFinite(determinant) && scale > 0 && Math.abs(determinant) >= Math.max(1e-8, 1e-12 * scale ** 3);
}

function hasPhaseIdentity(attr, phase, spaceGroup) {
  const neighborCount = phase.phase === 'diamond' ? 4 : phase.phase === 'graphite' ? 3 : 0;
  const idealCosine = phase.phase === 'diamond' ? -1 / 3 : -1 / 2;
  if (!neighborCount || Number(attr.nsites) < 2 || Number(attr.nsites) > 64 || spaceGroup !== phase.spaceGroupITNumber) return false;
  const sites = attr.species_at_sites;
  const species = attr.species;
  if (!Array.isArray(sites) || !Array.isArray(species) || sites.length !== Number(attr.nsites)) return false;
  const elements = new Map();
  for (const item of species) {
    if (!Array.isArray(item?.chemical_symbols) || item.chemical_symbols.length !== 1 || item.chemical_symbols[0] !== 'C' || !Array.isArray(item.concentration) || item.concentration.length !== 1 || item.concentration[0] !== 1) return false;
    elements.set(item.name, 'C');
  }
  if (sites.some((site) => elements.get(site) !== 'C')) return false;
  const lattice = attr.lattice_vectors;
  if (!Array.isArray(lattice) || lattice.length !== 3 || lattice.some((row) => !Array.isArray(row) || row.length !== 3 || row.some((v) => !Number.isFinite(v)))) return false;
  let points = attr.cartesian_site_positions;
  if (!Array.isArray(points) && Array.isArray(attr.fractional_site_positions)) points = attr.fractional_site_positions.map((f) => [0, 1, 2].map((axis) => f[0] * lattice[0][axis] + f[1] * lattice[1][axis] + f[2] * lattice[2][axis]));
  if (!Array.isArray(points) || points.length !== sites.length || points.some((p) => !Array.isArray(p) || p.length !== 3 || p.some((n) => !Number.isFinite(n)))) return false;
  const distances = points.map((point, i) => {
    const found = [];
    for (let j = 0; j < points.length; j++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      if (i === j && a === 0 && b === 0 && c === 0) continue;
      const delta = [0, 1, 2].map((axis) => points[j][axis] + a * lattice[0][axis] + b * lattice[1][axis] + c * lattice[2][axis] - point[axis]);
      const distance = Math.hypot(...delta);
      if (distance > 1e-6) found.push({ distance, delta });
    }
    found.sort((x, y) => x.distance - y.distance);
    if (found.length <= neighborCount) return null;
    return found;
  });
  return distances.every((nearest) => {
    if (!nearest || nearest[neighborCount - 1].distance / nearest[0].distance >= 1.08 || nearest[neighborCount].distance / nearest[neighborCount - 1].distance <= 1.1) return false;
    for (let i = 0; i < neighborCount; i++) for (let j = i + 1; j < neighborCount; j++) {
      const left = nearest[i].delta, right = nearest[j].delta;
      const cosine = (left[0] * right[0] + left[1] * right[1] + left[2] * right[2]) / (nearest[i].distance * nearest[j].distance);
      if (Math.abs(cosine - idealCosine) > 0.15) return false;
    }
    return true;
  });
}
