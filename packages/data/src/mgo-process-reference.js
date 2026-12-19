                                                                    
                                                                          
import { evidence as validateEconomicEvidence,                                               } from '../../economics/src/scenario.js';
import { canonicalPackJson } from './pack.js';

export const mgoRouteReferenceId = 'literature-route:mgo:glinski-2022:batch-ii-fraction-ii';
export const mgoDolomiteRouteReferenceId = 'literature-route:mgo:bouchekrit-2023:teioualt-dolomite-powder';
export const mgoLiteratureRouteReferenceIds = Object.freeze([mgoRouteReferenceId, mgoDolomiteRouteReferenceId]         );
export const mgoPhaseFormObservationKind = 'mgo-phase-form-literature-observation';
export const mgoEiaIndustrialPriceReferenceKind = 'mgo-economic-source-price-reference';
export const mgoEiaIndustrialPriceReferenceId = 'source-price:eia:electric-power-annual:table-2.7:2025:us-industrial';
export const mgoEiaMassachusettsPriceReferenceId = 'source-price:eia:electric-power-annual:table-2.10:2025:massachusetts-industrial';
export const mgoEiaPriceReferenceIds = [mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId]         ;
const eiaPriceValues                                   = { [mgoEiaIndustrialPriceReferenceId]: '8.51', [mgoEiaMassachusettsPriceReferenceId]: '19.04' };
export const mgoSupplierCataloguePriceReferenceKind = 'mgo-supplier-catalogue-price-reference';
export const mgoSupplierCataloguePriceReferenceId = 'source-price:fisher-scientific:5000414480:2026-12-14';
export const mgoCostCategories = ['input-materials', 'reagents-consumables', 'energy', 'equipment', 'labor', 'utilities-waste', 'quality-control']         ;
                                                               
                                        
                                                                                                        
                                                                                  
                                                                                         
 
                                                             
                                         
                                                              
                                                                                               
                                                
                                                              
                                                                                 
                                                                                                                         
                                        
                                                              
                                                                                               
                                            
                                                                                                             
                                                                                                                 
                                                                                                        
                                                                                                       
                                                                                                           
                                                                                                               
 
                                           
                                                                                             
                                                                                                           
                                                                                                                          
 
                                             
                                   
                                              
                                                                                   
                                                                        
                                                      
                                                                  
 
                                           
                                                              
                                                                                               
                                     
                                                              
                                                                                                                         
                                        
                                                                                    
                                                                                      
                                                                                                                                                       
                                                              
                                                                
                                                                                               
 
                                     
                                                              
                                                                                               
                                              
                                                                                    
                                                               
                                                                 
                                                                
                                                                                                
 
                                                      
                                                                                                                                                                
                                                                                    
 
                                             
                                                                                                               
                                                                           
                                                                                         
 
                                         
                                                                                                                                        
                                                                                                                   
                                                                                                                 
                                                                                                                   
                                                                       
 
const record = (value         )                                   => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const decimal = (value        )          => /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value) && value.replace('.', '').length <= 80;
const scenarioVariants                                    = ['low', 'base', 'high'];
const scenarioBasisKeys = ['routeScope', 'batchInputMaterial', 'batchInputQuantity', 'batchInputUnit', 'productForm', 'productGrade', 'qualityBasis', 'scaleBasis', 'utilizationBasis', 'yieldBasis', 'energyBasis']         ;
const scenarioCaseKeys = ['id', 'label', 'assumptionsNote', 'basis', 'assumedAcceptedOutputKg', 'costs']         ;
const amountKeys = ['low', 'base', 'high']         ;
const objectKeysMatch = (value                         , keys                   ) => Object.keys(value).sort().join(',') === [...keys].sort().join(',');
function validateBasisDeclaration(value         )                                       {
  if (!record(value) || typeof value.rationale !== 'string' || value.rationale.length > 256) return false;
  if (value.status === 'unknown') return objectKeysMatch(value, ['status', 'rationale']);
  return value.status === 'user-assumption' && objectKeysMatch(value, ['status', 'value', 'rationale'])
    && typeof value.value === 'string' && value.value.trim().length > 0 && value.value.length <= 256 && value.value.trim().toLowerCase() !== 'unknown'
    && value.rationale.trim().length > 0;
}
function validatePositiveBasisQuantity(value         )          {
  return validateBasisDeclaration(value) && (value.status === 'unknown' || decimal(value.value) && !/^0(?:\.0+)?$/.test(value.value));
}
function basisKnown(value                             )                                                                               {
  return value.status === 'user-assumption';
}
function annualOutputKnown(value                                    )          {
  if (value.status === 'one-off' || value.status === 'not-applicable') return value.rationale.trim().length > 0;
  return value.status === 'user-assumption' && decimal(value.quantity) && !/^0(?:\.0+)?$/.test(value.quantity)
    && typeof value.unit === 'string' && value.unit.trim().length > 0 && value.unit.length <= 64 && value.rationale.trim().length > 0;
}
function validateAnnualOutput(value         )                                              {
  if (!record(value) || typeof value.rationale !== 'string' || value.rationale.length > 256) return false;
  if (value.status === 'unknown') return objectKeysMatch(value, ['status', 'rationale']);
  if (value.status === 'one-off' || value.status === 'not-applicable') return objectKeysMatch(value, ['status', 'rationale']) && value.rationale.trim().length > 0;
  return value.status === 'user-assumption' && objectKeysMatch(value, ['status', 'quantity', 'unit', 'rationale'])
    && typeof value.quantity === 'string' && decimal(value.quantity) && !/^0(?:\.0+)?$/.test(value.quantity)
    && typeof value.unit === 'string' && value.unit.trim().length > 0 && value.unit.length <= 64 && value.rationale.trim().length > 0;
}
function validateScenarioCost(value         )                                      {
  if (!record(value) || typeof value.rationale !== 'string' || value.rationale.length > 256) return false;
  if (value.status === 'unknown') return objectKeysMatch(value, ['status', 'rationale']);
  return value.status === 'user-assumption' && objectKeysMatch(value, ['status', 'value', 'rationale']) && typeof value.value === 'string'
    && decimal(value.value) && value.rationale.trim().length > 0;
}
function validateScenarioCases(value         , arithmetic                      )                                                                         {
  if (!Array.isArray(value) || value.length !== 2 || value[0]?.id !== 'case-a' || value[1]?.id !== 'case-b') return false;
  if (!arithmetic) return false;
  try {
    for (const item of value) {
      if (!record(item) || !objectKeysMatch(item, scenarioCaseKeys)) return false;
      if (typeof item.label !== 'string' || !item.label.trim() || item.label.length > 128 || typeof item.assumptionsNote !== 'string' || item.assumptionsNote.length > 1000) return false;
      if (!record(item.basis) || !objectKeysMatch(item.basis, [...scenarioBasisKeys, 'annualOutput'])) return false;
      for (const key of scenarioBasisKeys) if (!validateBasisDeclaration(item.basis[key])) return false;
      if (!validatePositiveBasisQuantity(item.basis.batchInputQuantity) || !validateAnnualOutput(item.basis.annualOutput)
        || !validatePositiveBasisQuantity(item.assumedAcceptedOutputKg)) return false;
      if (!record(item.costs) || !objectKeysMatch(item.costs, mgoCostCategories)) return false;
      for (const category of mgoCostCategories) {
        const amounts = item.costs[category];
        if (!record(amounts) || !objectKeysMatch(amounts, amountKeys)) return false;
        for (const variant of amountKeys) {
          const amount = amounts[variant];
          if (!validateScenarioCost(amount)) return false;
        }
        for (const [left, right] of [['low', 'base'], ['base', 'high'], ['low', 'high']]         ) {
          const low = amounts[left], high = amounts[right];
          if (record(low) && record(high) && low.status === 'user-assumption' && high.status === 'user-assumption'
            && typeof low.value === 'string' && typeof high.value === 'string' && arithmetic.compare(low.value, high.value) > 0) return false;
        }
      }
    }
    return true;
  } catch { return false; }
}
function cloneScenarioCase(item                          )                           {
  const basis = Object.fromEntries(scenarioBasisKeys.map(key => [key, { ...item.basis[key] }]))                                                              ;
  return { ...item, basis: { ...basis, annualOutput: { ...item.basis.annualOutput } }, assumedAcceptedOutputKg: { ...item.assumedAcceptedOutputKg },
    costs: Object.fromEntries(mgoCostCategories.map(category => [category, { low: { ...item.costs[category].low }, base: { ...item.costs[category].base }, high: { ...item.costs[category].high } }]))                                      };
}
const unknownBasis = ()                              => ({ status: 'unknown', rationale: '' });
const unknownAmount = ()                             => ({ status: 'unknown', rationale: '' });
export function createBlankMgoCostScenarioCases()                                                                {
  const cases = (['case-a', 'case-b']         ).map((id, index) => ({ id, label: `Case ${index + 1}`, assumptionsNote: '',
    basis: { routeScope: unknownBasis(), batchInputMaterial: unknownBasis(), batchInputQuantity: unknownBasis(), batchInputUnit: unknownBasis(),
      productForm: unknownBasis(), productGrade: unknownBasis(), qualityBasis: unknownBasis(), scaleBasis: unknownBasis(), utilizationBasis: unknownBasis(),
      yieldBasis: unknownBasis(), energyBasis: unknownBasis(), annualOutput: { status: 'unknown'         , rationale: '' } },
    assumedAcceptedOutputKg: unknownBasis(), costs: Object.fromEntries(mgoCostCategories.map(category => [category, { low: unknownAmount(), base: unknownAmount(), high: unknownAmount() }])) }));
  return cases                                                                            ;
}
function fail(message        )        { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); }

/** The source fact is a manually captured subset of EIA Table 2.7; it is not a quote or an MgO measurement. */
function mgoEiaIndustrialPriceReferenceBody(projectId        , contracts                   )             {
  if (!validProjectId(projectId)) fail('An active project identity is required for the EIA price reference.');
  const sourceRef = {
    id: mgoEiaIndustrialPriceReferenceId,
    url: 'https://www.eia.gov/electricity/Annual/table.php?t=epa_02_07.html',
    doi: null,
    originalRecord: 'Electric Power Annual, Table 2.7; U.S. Total; 2025; Industrial',
    snapshotVersion: '2025 annual data released 2026-10-21; factual subset observed 2026-12-14',
    snapshotHash: 'f2ed2a09d13bf9043c52605bedb8f97a3a9c95ef31bb4aa5525bd1649a33da6a',
    license: 'EIA public-domain data; attribution requested',
    retrievedAt: '2026-12-14',
  };
  const provenance = {
    origin: 'user_input', extraction: 'manually_transcribed', review: 'reviewed_source', phaseMatch: 'unresolved',
    sources: [sourceRef], methodId: 'eia:table-2-7-average-price',
    methodVersion: 'Electric Power Annual release 2026-10-21; data year 2025', inputIds: [],
    limitations: [
      'National industrial average; not a site-specific tariff, supplier quotation, guaranteed rate, or current price.',
      'The table reports no uncertainty interval; final status is not an uncertainty estimate.',
      'No MgO process energy quantity, accepted output, product grade, or material/property join is provided.',
      'Currency interpretation, date applicability, and location applicability must be explicitly declared by the user before any accounting use.',
    ],
  };
  const sourceEvidence                   = { kind: 'source', reference: sourceRef.id, provenance };
  validateEconomicEvidence(sourceEvidence, contracts);
  return {
    kind: mgoEiaIndustrialPriceReferenceKind, version: 1, id: mgoEiaIndustrialPriceReferenceId, projectId,
    publisher: 'U.S. Energy Information Administration', publication: 'Electric Power Annual', table: '2.7',
    statistic: 'annual average price to ultimate customers', dataPeriod: 'calendar year 2025', releaseDate: '2026-10-21',
    observationDate: '2026-12-14', geography: 'United States total', sector: 'Industrial', value: '8.51',
    unit: 'cents per kilowatthour', sourceStatus: 'final', uncertainty: { status: 'unknown', reason: 'No uncertainty interval is stated for this row.' },
    coverage: [
      'Geographic coverage is the 50 States and District of Columbia.',
      'Values include energy service provider (power marketer) data.',
      'Industrial customer classification may use NAICS or demand/usage thresholds in rate schedules.',
      'Definition changes and reclassifications can affect year-to-year comparisons.',
    ],
    rights: 'EIA public-domain data reuse with acknowledgment including publication date; no logo, image, or third-party material reused.',
    attribution: 'Source: U.S. Energy Information Administration, Electric Power Annual, Table 2.7 (data for 2025; released October 21, 2026).',
    source: sourceEvidence,
  };
}

/** One transcribed state row. The snapshot digest covers the ordered factual object below, not the HTML page. */
function mgoEiaMassachusettsPriceReferenceBody(projectId        , contracts                   )             {
  if (!validProjectId(projectId)) fail('An active project identity is required for an EIA price reference.');
  const sourceRef = {
    id: mgoEiaMassachusettsPriceReferenceId,
    url: 'https://www.eia.gov/electricity/Annual/table.php?t=epa_02_10.html', doi: null,
    originalRecord: 'Electric Power Annual, Table 2.10; Massachusetts; 2025; Industrial',
    snapshotVersion: '2025 annual data released 2026-10-21; factual subset observed 2026-12-17',
    snapshotHash: 'd29954ea7c8e80e5aa78b5808706c7351f282e200a3d7a1170d781eddf491bec', license: 'EIA public-domain data; attribution requested', retrievedAt: '2026-12-17',
  };
  const provenance = {
    origin: 'user_input', extraction: 'manually_transcribed', review: 'reviewed_source', phaseMatch: 'unresolved',
    sources: [sourceRef], methodId: 'eia:table-2-10-average-price', methodVersion: 'Electric Power Annual release 2026-10-21; data year 2025', inputIds: [],
    limitations: [
      'Massachusetts industrial annual average; not a site tariff, supplier quotation or current rate.',
      'The table reports no uncertainty interval; final status is not an uncertainty estimate.',
      'No MgO energy quantity, accepted output, grade or material join is supplied.',
      'Currency interpretation and period/location applicability require explicit user declarations.',
      'Snapshot SHA256 is of UTF-8 JSON.stringify of publisher, publication, table, period, geography, sector, value, unit, releaseDate in that order.',
    ],
  };
  const source                   = { kind: 'source', reference: sourceRef.id, provenance };
  validateEconomicEvidence(source, contracts);
  return {
    kind: mgoEiaIndustrialPriceReferenceKind, version: 2, id: mgoEiaMassachusettsPriceReferenceId, projectId,
    publisher: 'U.S. Energy Information Administration', publication: 'Electric Power Annual', table: '2.10',
    statistic: 'annual average price to ultimate customers', dataPeriod: 'calendar year 2025', releaseDate: '2026-10-21',
    observationDate: '2026-12-17', geography: 'Massachusetts', sector: 'Industrial', value: '19.04',
    unit: 'cents per kilowatthour', sourceStatus: 'final', uncertainty: { status: 'unknown', reason: 'No uncertainty interval is stated for this row.' },
    coverage: ['State industrial sector annual average.', 'Utilities and energy service providers may classify industrial customers by NAICS or demand/usage thresholds.',
      'Reclassification and definition changes can affect comparisons.'],
    rights: 'EIA public-domain data reuse with acknowledgment including publication date; no logo, image or third-party material included.',
    attribution: 'Source: U.S. Energy Information Administration, Electric Power Annual, Table 2.10 (data for 2025; released October 21, 2026).', source,
  };
}

export function buildMgoEiaIndustrialPriceReference(projectId        , contracts                   , referenceId         = mgoEiaIndustrialPriceReferenceId)             {
  if (referenceId === mgoEiaMassachusettsPriceReferenceId) return mgoEiaMassachusettsPriceReferenceBody(projectId, contracts);
  if (referenceId !== mgoEiaIndustrialPriceReferenceId) fail('Unknown EIA price reference.');
  return mgoEiaIndustrialPriceReferenceBody(projectId, contracts);
}

export async function sealMgoEiaIndustrialPriceReference(projectId        , contracts                   ,
  hashText                                   , referenceId         = mgoEiaIndustrialPriceReferenceId)                      {
  const body = buildMgoEiaIndustrialPriceReference(projectId, contracts, referenceId);
  return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
}

export async function verifyMgoEiaIndustrialPriceReference(value         , contracts                   ,
  hashText                                   )                   {
  if (!record(value) || value.kind !== mgoEiaIndustrialPriceReferenceKind
    || !(value.id === mgoEiaIndustrialPriceReferenceId && value.version === 1
      || value.id === mgoEiaMassachusettsPriceReferenceId && value.version === 2)
    || typeof value.projectId !== 'string' || typeof value.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.bindingSHA256)) return false;
  const { bindingSHA256, ...body } = value;
  try {
    const expected = buildMgoEiaIndustrialPriceReference(value.projectId, contracts, String(value.id));
    return canonicalPackJson(body) === canonicalPackJson(expected) && await hashText(canonicalPackJson(body)) === bindingSHA256;
  } catch { return false; }
}

export async function resolveMgoEiaIndustrialPriceReferences(authoredRecords                       , activeProjectId        ,
  contracts                   , hashText                                   )                                                                                                  {
  const candidates = authoredRecords.filter(value => record(value) && value.kind === mgoEiaIndustrialPriceReferenceKind);
  const valid               = [], issues               = [], seenReferences = new Set        ();
  for (const [index, candidate] of candidates.entries()) {
    if (!record(candidate) || typeof candidate.projectId !== 'string' || !await verifyMgoEiaIndustrialPriceReference(candidate, contracts, hashText)) {
      const affectedProject = record(candidate) && typeof candidate.projectId === 'string' ? candidate.projectId : null;
      if (affectedProject === activeProjectId || affectedProject === null) issues.push({ kind: mgoEiaIndustrialPriceReferenceKind, status: 'invalid', position: index + 1,
        reason: 'Saved EIA price-reference record failed exact source-template or provenance validation; original bytes remain unchanged.' });
      continue;
    }
    const projectId = String(candidate.projectId);
    const referenceKey = JSON.stringify([projectId, candidate.id]);
    if (seenReferences.has(referenceKey)) {
      if (projectId === activeProjectId) issues.push({ kind: mgoEiaIndustrialPriceReferenceKind, status: 'duplicate', position: index + 1,
        reason: 'Duplicate EIA price reference identity for this project; original bytes remain unchanged.' });
      continue;
    }
    seenReferences.add(referenceKey);
    if (projectId === activeProjectId) valid.push(candidate);
    else issues.push({ kind: mgoEiaIndustrialPriceReferenceKind, status: 'inactive-project', recordId: candidate.id,
      reason: 'This price reference is bound to another project and remains inert; it is not relinked.' });
  }
  return { references: Object.freeze(issues.some(issue => issue.status === 'invalid' || issue.status === 'duplicate') ? [] : valid), issues: Object.freeze(issues) };
}

export async function planMgoEiaIndustrialPriceReferenceAppend(authoredRecords                       , activeProjectId        ,
  contracts                   , hashText                                   , referenceId         = mgoEiaIndustrialPriceReferenceId)                                                                      {
  if (!(mgoEiaPriceReferenceIds                     ).includes(referenceId)) fail('Unknown EIA price reference.');
  const readback = await resolveMgoEiaIndustrialPriceReferences(authoredRecords, activeProjectId, contracts, hashText);
  if (readback.issues.some(issue => issue.status === 'invalid' || issue.status === 'duplicate')) fail('Cannot append or confirm a price reference while its saved project history is invalid.');
  const matches = readback.references.filter(reference => reference.id === referenceId);
  if (matches.length > 1) fail('Duplicate active-project EIA price references are not permitted.');
  if (matches.length === 1) return { record: matches[0], created: false };
  return { record: await sealMgoEiaIndustrialPriceReference(activeProjectId, contracts, hashText, referenceId), created: true };
}

/** Minimal attributed supplier-listing facts only; this is not a quote or a feed-grade claim. */
function mgoSupplierCataloguePriceReferenceBody(projectId        )             {
  if (!validProjectId(projectId)) fail('An active project identity is required for the supplier catalogue observation.');
  return {
    kind: mgoSupplierCataloguePriceReferenceKind, version: 1, id: mgoSupplierCataloguePriceReferenceId, projectId,
    publisher: 'Fisher Scientific', listedSupplier: 'Medchemexpress LLC', site: 'United States (/us/en)',
    originalSourceURL: 'https://www.fishersci.com/shop/products/magnesium-hydroxide-1309-42-8-mfcd00011104-99-1-250-g/5000414480',
    salesTermsURL: 'https://www.fishersci.com/us/en/footer/terms-conditions/sales_terms_and_conditions.html',
    salesTermsVersion: 'Terms and Conditions of Sale; effective 2022-08-11 as displayed',
    chemical: { name: 'Magnesium hydroxide', formula: 'Mg(OH)2', cas: '1309-42-8' },
    identifiers: { productCatalogIdentifier: '5000414480', fisherCatalogNumber: '50-004-14480', supplierNumber: '250GHYB2218D' },
    sourceClaims: { titlePurity: '99.1%', descriptionPurity: '99%(KT)', productUse: 'biochemical agent described for antacid use', appearance: 'solid; white to off-white', purityBasis: null },
    pack: { quantity: '250', unit: 'g', basis: 'each of 1' },
    listedPrice: { amount: '163.20', currency: 'USD', basis: 'each of 1', currencyBasis: 'U.S. site context and linked terms state U.S.-dollar payments; ISO code is not separately printed on the product page.' },
    observationDate: '2026-12-14', observationTimeUTC: null, effectivePriceDate: null,
    sourceStatus: 'mutable-public-catalogue-observation; nonbinding; not a quotation or purchase price',
    unknowns: ['personalized price', 'availability', 'effective price date', 'delivery/tax/surcharge', 'purity basis/feed-grade suitability', 'uncertainty', 'route applicability or required input quantity'],
    rightsBoundary: 'Minimal attributed factual subset and source links only; the sales terms are not a data reuse license. No page artwork, logo, terms text, or blanket reuse right is included.',
  };
}

export function buildMgoSupplierCataloguePriceReference(projectId        )             {
  return mgoSupplierCataloguePriceReferenceBody(projectId);
}

export async function sealMgoSupplierCataloguePriceReference(projectId        , hashText                                   )                      {
  const body = mgoSupplierCataloguePriceReferenceBody(projectId);
  return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
}

export async function verifyMgoSupplierCataloguePriceReference(value         , hashText                                   )                   {
  if (!record(value) || value.kind !== mgoSupplierCataloguePriceReferenceKind || value.version !== 1
    || typeof value.projectId !== 'string' || typeof value.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.bindingSHA256)) return false;
  const { bindingSHA256, ...body } = value;
  try { return canonicalPackJson(body) === canonicalPackJson(mgoSupplierCataloguePriceReferenceBody(value.projectId))
    && await hashText(canonicalPackJson(body)) === bindingSHA256; } catch { return false; }
}

export async function resolveMgoSupplierCataloguePriceReferences(authoredRecords                       , activeProjectId        ,
  hashText                                   )                                                                                                  {
  const candidates = authoredRecords.filter(value => record(value) && value.kind === mgoSupplierCataloguePriceReferenceKind);
  const valid               = [], issues               = [], seenProjects = new Set        ();
  if (candidates.length > 100) issues.push({ kind: mgoSupplierCataloguePriceReferenceKind, status: 'invalid', position: 101,
    reason: 'Supplier catalogue reference history exceeds the 100-record safety bound; original bytes remain unchanged.' });
  for (const [index, candidate] of candidates.slice(0, 100).entries()) {
    if (!record(candidate) || typeof candidate.projectId !== 'string' || !await verifyMgoSupplierCataloguePriceReference(candidate, hashText)) {
      const affectedProject = record(candidate) && typeof candidate.projectId === 'string' ? candidate.projectId : null;
      if (affectedProject === activeProjectId || affectedProject === null) issues.push({ kind: mgoSupplierCataloguePriceReferenceKind, status: 'invalid', position: index + 1,
        reason: 'Supplier catalogue reference failed exact factual-template or digest validation; original bytes remain unchanged.' });
      continue;
    }
    const projectId = String(candidate.projectId);
    if (seenProjects.has(projectId)) {
      if (projectId === activeProjectId) issues.push({ kind: mgoSupplierCataloguePriceReferenceKind, status: 'duplicate', position: index + 1,
        reason: 'Duplicate supplier catalogue reference for this project; original bytes remain unchanged.' });
      continue;
    }
    seenProjects.add(projectId);
    if (projectId === activeProjectId) valid.push(candidate);
    else issues.push({ kind: mgoSupplierCataloguePriceReferenceKind, status: 'inactive-project', recordId: candidate.id,
      reason: 'This supplier reference is bound to another project; its original bytes remain inert and are not relinked.' });
  }
  return { references: Object.freeze(issues.some(issue => issue.status === 'invalid' || issue.status === 'duplicate') ? [] : valid), issues: Object.freeze(issues) };
}

export async function planMgoSupplierCataloguePriceReferenceAppend(authoredRecords                       , activeProjectId        ,
  hashText                                   )                                                                      {
  const readback = await resolveMgoSupplierCataloguePriceReferences(authoredRecords, activeProjectId, hashText);
  if (readback.issues.some(issue => issue.status === 'invalid' || issue.status === 'duplicate') || readback.references.length > 1) fail('Cannot append or confirm the supplier reference while its saved history is invalid or duplicated.');
  if (readback.references.length === 1) return { record: readback.references[0], created: false };
  return { record: await sealMgoSupplierCataloguePriceReference(activeProjectId, hashText), created: true };
}

const routeCostComparisonKind = 'mgo-route-cost-scenario-comparison';
const routeCostComparisonRecordKeys = ['kind', 'version', 'id', 'authority', 'review', 'projectId', 'currency', 'priceDate', 'location', 'rationale', 'cases', 'result', 'limitations']         ;
const boundRouteCaseKeys = ['id', 'routeReference', 'equipmentCapitalAllocationBasis', 'scenario']         ;
const energyBenchmarkUseKeys = ['sourceReference', 'currencyMapping', 'periodApplicability', 'locationApplicability', 'assumedEnergyKwh']         ;
const materialPackBenchmarkUseKeys = ['sourceReference', 'productApplicability', 'priceDateApplicability', 'locationApplicability', 'assumedPackCounts']         ;
const routeRefKeys = ['id', 'bindingSHA256']         ;
const validRouteId = (id         )               => typeof id === 'string' && (mgoLiteratureRouteReferenceIds                     ).includes(id);
function validateEnergyBenchmarkDeclaration(value         )                                         {
  if (!record(value) || typeof value.rationale !== 'string' || value.rationale.length > 256) return false;
  if (value.status === 'unknown') return objectKeysMatch(value, ['status', 'rationale']);
  return value.status === 'user-assumption' && objectKeysMatch(value, ['status', 'value', 'rationale'])
    && typeof value.value === 'string' && value.value.trim().length > 0 && value.value.length <= 256 && value.value.trim().toLowerCase() !== 'unknown'
    && value.rationale.trim().length > 0;
}
function validateEnergyKwh(value         )                                   {
  if (!record(value) || typeof value.rationale !== 'string' || value.rationale.length > 256) return false;
  if (value.status === 'unknown') return objectKeysMatch(value, ['status', 'rationale']);
  return value.status === 'user-assumption' && objectKeysMatch(value, ['status', 'quantity', 'unit', 'rationale'])
    && typeof value.quantity === 'string' && /^(?:-?)(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value.quantity) && value.quantity.replace('-', '').replace('.', '').length <= 80
    && typeof value.unit === 'string' && value.unit.length > 0 && value.unit.length <= 32 && value.rationale.trim().length > 0;
}
function validateEnergyBenchmarkUse(value         )                                 {
  if (!record(value) || !objectKeysMatch(value, energyBenchmarkUseKeys) || !record(value.sourceReference)
    || !objectKeysMatch(value.sourceReference, routeRefKeys) || !(mgoEiaPriceReferenceIds                     ).includes(String(value.sourceReference.id))
    || typeof value.sourceReference.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceReference.bindingSHA256)) return false;
  const mapping = value.currencyMapping;
  if (!record(mapping)) return false;
  const validMapping = mapping.status === 'unknown'
    ? objectKeysMatch(mapping, ['status', 'rationale']) && typeof mapping.rationale === 'string' && mapping.rationale.length <= 256
    : mapping.status === 'user-assumption' && objectKeysMatch(mapping, ['status', 'targetCurrency', 'sourceCentsPerCurrencyUnit', 'rationale'])
      && typeof mapping.targetCurrency === 'string' && mapping.targetCurrency.length <= 16
      && typeof mapping.sourceCentsPerCurrencyUnit === 'string' && mapping.sourceCentsPerCurrencyUnit.length <= 16
      && typeof mapping.rationale === 'string' && mapping.rationale.trim().length > 0 && mapping.rationale.length <= 256;
  return validMapping && validateEnergyBenchmarkDeclaration(value.periodApplicability) && validateEnergyBenchmarkDeclaration(value.locationApplicability)
    && record(value.assumedEnergyKwh) && objectKeysMatch(value.assumedEnergyKwh, scenarioVariants)
    && scenarioVariants.every(variant => validateEnergyKwh(value.assumedEnergyKwh[variant]));
}
function validatePackCountDeclaration(value         , arithmetic                     )                                   {
  if (!record(value) || typeof value.rationale !== 'string' || value.rationale.length > 256) return false;
  if (value.status === 'unknown') return objectKeysMatch(value, ['status', 'rationale']);
  return value.status === 'user-assumption' && objectKeysMatch(value, ['status', 'count', 'rationale'])
    && typeof value.count === 'string' && /^(?:0|[1-9][0-9]*)$/.test(value.count) && value.count.replace(/^0+/, '').length <= 80
    && arithmetic.compare(value.count, '0') > 0 && value.rationale.trim().length > 0 && value.rationale.length <= 256;
}
function validateMaterialPackBenchmarkUse(value         , arithmetic                     , priceDate        , location        ,
  scenario                          )                                       {
  if (!record(value) || !objectKeysMatch(value, materialPackBenchmarkUseKeys) || !record(value.sourceReference)
    || !objectKeysMatch(value.sourceReference, routeRefKeys) || value.sourceReference.id !== mgoSupplierCataloguePriceReferenceId
    || typeof value.sourceReference.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceReference.bindingSHA256)
    || !validateEnergyBenchmarkDeclaration(value.productApplicability) || !validateEnergyBenchmarkDeclaration(value.priceDateApplicability)
    || !validateEnergyBenchmarkDeclaration(value.locationApplicability) || !record(value.assumedPackCounts)
    || !objectKeysMatch(value.assumedPackCounts, scenarioVariants)
    || !scenarioVariants.every(variant => validatePackCountDeclaration(value.assumedPackCounts[variant], arithmetic))) return false;
  if (value.priceDateApplicability.status === 'user-assumption' && value.priceDateApplicability.value !== priceDate) return false;
  if (value.locationApplicability.status === 'user-assumption' && value.locationApplicability.value !== location) return false;
  if (scenarioVariants.some(variant => scenario.costs['input-materials'][variant].status !== 'unknown')) return false;
  const declaredCounts = scenarioVariants.map(variant => value.assumedPackCounts[variant])
    .filter((item)                                                                          => item.status === 'user-assumption');
  return declaredCounts.every((item, index) => index === 0 || arithmetic.compare(declaredCounts[index - 1].count, item.count) <= 0);
}
function validBoundRouteCases(value         , arithmetic                                 , priceDate        , location        )                                                                             {
  if (!Array.isArray(value) || value.length !== 2 || !arithmetic) return false;
  const scenarios = []             ;
  for (const [index, item] of value.entries()) {
    if (!record(item) || !Object.keys(item).every(key => [...boundRouteCaseKeys, 'energyBenchmarkUse', 'materialPackBenchmarkUse'].includes(key))
      || !boundRouteCaseKeys.every(key => Object.hasOwn(item, key)) || item.id !== (index === 0 ? 'case-a' : 'case-b')) return false;
    if (!record(item.routeReference) || !objectKeysMatch(item.routeReference, routeRefKeys) || !validRouteId(item.routeReference.id)
      || typeof item.routeReference.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.routeReference.bindingSHA256)) return false;
    if (!validateBasisDeclaration(item.equipmentCapitalAllocationBasis)) return false;
    if (Object.hasOwn(item, 'energyBenchmarkUse')) {
      if (!validateEnergyBenchmarkUse(item.energyBenchmarkUse) || !record(item.scenario) || !record(item.scenario.costs)
        || scenarioVariants.some(variant => !record(item.scenario.costs.energy) || !record(item.scenario.costs.energy[variant]) || item.scenario.costs.energy[variant].status !== 'unknown')) return false;
    }
    if (Object.hasOwn(item, 'materialPackBenchmarkUse')) {
      if (!record(item.scenario) || !validateMaterialPackBenchmarkUse(item.materialPackBenchmarkUse, arithmetic, priceDate, location, item.scenario                                       )) return false;
    }
    scenarios.push(item.scenario);
  }
  return validateScenarioCases(scenarios, arithmetic);
}
function cloneBoundRouteCase(item                            )                             {
  return { id: item.id, routeReference: { ...item.routeReference }, equipmentCapitalAllocationBasis: { ...item.equipmentCapitalAllocationBasis },
    scenario: cloneScenarioCase(item.scenario), ...(item.energyBenchmarkUse ? { energyBenchmarkUse: structuredClone(item.energyBenchmarkUse) } : {}),
    ...(item.materialPackBenchmarkUse ? { materialPackBenchmarkUse: structuredClone(item.materialPackBenchmarkUse) } : {}) };
}
function buildMgoRouteCostComparisonBody(input                                     , version        , arithmetic                      )             {
  if (!Number.isInteger(version) || version < 1 || version > 100) fail('Route cost comparison version is outside the bounded history.');
  if (typeof input.projectId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(input.projectId)
    || typeof input.currency !== 'string' || !['CAD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CNY', 'CHF'].includes(input.currency) || typeof input.priceDate !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(input.priceDate) || !Number.isFinite(Date.parse(input.priceDate)) || new Date(input.priceDate).toISOString().slice(0, 10) !== input.priceDate
    || typeof input.location !== 'string' || !input.location.trim() || input.location.length > 256
    || typeof input.rationale !== 'string' || !input.rationale.trim() || input.rationale.length > 1000) fail('Route comparison requires explicit currency, date, location and rationale.');
  if (!validBoundRouteCases(input.cases, arithmetic, input.priceDate, input.location)) fail('Route comparison cases require two valid structured assumption cases, bound routes, and capital allocation declarations.');
  return { kind: routeCostComparisonKind, version, id: `${routeCostComparisonKind}:v${version}`, authority: 'user-input', review: 'unreviewed', projectId: input.projectId,
    currency: input.currency, priceDate: input.priceDate, location: input.location, rationale: input.rationale,
    cases: input.cases.map(cloneBoundRouteCase),
    result: { status: 'not-evaluated', costTotal: null, costPerAcceptedKg: null, financiallyRankable: false,
      missing: ['empirical quotes and uncertainty', 'measured accepted output and grade', 'verified capital allocation', 'independent manufacturing evidence'] },
    limitations: ['Scenario values are user assumptions, not quotations or statistical intervals.', 'This record does not calculate actual manufacturing cost or financial ranking.',
      'A route-reported recovery ratio is not accepted output mass.', 'Route records are documentary and do not establish a physical specimen, structure, or device join.'] };
}
export function buildMgoRouteCostScenarioComparison(input                                     , version        , arithmetic                     )             {
  return buildMgoRouteCostComparisonBody(input, version, arithmetic);
}
export function validateMgoRouteCostScenarioComparison(value         , arithmetic                     )          {
  if (!record(value) || value.kind !== routeCostComparisonKind || !Number.isInteger(value.version) || typeof value.id !== 'string'
    || typeof value.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.bindingSHA256)) return false;
  const { bindingSHA256: _digest, ...body } = value;
  try {
    const cases = (body.cases                                ).map(cloneBoundRouteCase)                                                           ;
    const expected = buildMgoRouteCostComparisonBody({ projectId: body.projectId          , currency: body.currency          , priceDate: body.priceDate          , location: body.location          ,
      rationale: body.rationale          , cases }, Number(body.version), arithmetic);
    return objectKeysMatch(body, routeCostComparisonRecordKeys) && canonicalPackJson(body) === canonicalPackJson(expected);
  } catch { return false; }
}
export async function sealMgoRouteCostScenarioComparison(input                                     , version        ,
  arithmetic                     , hashText                                   )                      {
  const body = buildMgoRouteCostComparisonBody(input, version, arithmetic);
  return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
}
export async function verifyMgoRouteCostScenarioComparison(value         , arithmetic                     , hashText                                   )                   {
  if (!validateMgoRouteCostScenarioComparison(value, arithmetic) || !record(value)) return false;
  const { bindingSHA256, ...body } = value;
  try { return await hashText(canonicalPackJson(body)) === bindingSHA256; } catch { return false; }
}
export function validateMgoRouteCostScenarioComparisonHistory(authoredRecords                    , arithmetic                     )   
                                                                                                                                                                                   
  {
  const candidates = authoredRecords.filter(value => record(value) && value.kind === routeCostComparisonKind);
  const issues           = [], invalidPositions           = [], ids = new Set        ();
  if (candidates.length > 100) issues.push('Route comparison history exceeds the 100-record limit.');
  for (let index = 0; index < Math.min(candidates.length, 100); index += 1) {
    const value = candidates[index];
    if (!record(value) || !validateMgoRouteCostScenarioComparison(value, arithmetic)) { issues.push(`Route comparison ${index + 1} failed record validation.`); invalidPositions.push(index + 1); continue; }
    const id = String(value.id);
    if (ids.has(id)) { issues.push(`Route comparison ${index + 1} duplicates its ID.`); invalidPositions.push(index + 1); }
    ids.add(id);
    if (value.version !== index + 1) { issues.push(`Route comparison at position ${index + 1} is out of order; versions must be contiguous.`); invalidPositions.push(index + 1); }
  }
  const valid = issues.length === 0;
  return { valid, records: Object.freeze(valid ? [...candidates]                 : []), issues: Object.freeze(issues), recordCount: candidates.length, invalidPositions: Object.freeze(invalidPositions) };
}
                                                                
                          
                                                                                     
                                         
                                                  
                                                          
                                              
                                            
                                         
 
/** Verify complete comparison history and every active-project route binding before any active presentation or append planning. */
export async function verifyMgoRouteCostScenarioComparisonHistory(authoredRecords                       , activeProjectId        ,
  arithmetic                     , hashText                                   , contracts                    )                                                         {
  const history = validateMgoRouteCostScenarioComparisonHistory(authoredRecords, arithmetic);
  if (!history.valid) return { valid: false, history, routes: [], priceReferences: [], supplierPriceReferences: [], comparisons: [], summaries: [],
    issues: [{ kind: 'route-cost-comparison', status: 'invalid', reason: history.issues.join(' '),
      affectedPositions: [...history.invalidPositions], preservedRecordCount: history.recordCount }] };

  // A valid later row cannot hide a corrupt earlier row. Check every digest before constructing any active view.
  for (const [index, saved] of history.records.entries()) {
    if (!await verifyMgoRouteCostScenarioComparison(saved, arithmetic, hashText)) return { valid: false, history, routes: [], priceReferences: [], supplierPriceReferences: [], comparisons: [], summaries: [],
      issues: [{ kind: 'route-cost-comparison', status: 'invalid', recordId: saved.id, affectedPositions: [index + 1],
        reason: 'Comparison integrity validation failed; saved bytes remain unchanged and no active comparison is presented.' }] };
  }

  const routeReadback = await resolveMgoLiteratureRouteReferences(authoredRecords, hashText);
  if (routeReadback.issues.length) return { valid: false, history, routes: [], priceReferences: [], supplierPriceReferences: [], comparisons: [], summaries: [],
    issues: [{ kind: 'route-cost-comparison', status: 'invalid-route-history',
      reason: 'Current source-route history contains an invalid or duplicate record; no route comparison is presented.' }, ...routeReadback.issues] };

  const hasBenchmarkReferences = authoredRecords.some(value => record(value) && value.kind === mgoEiaIndustrialPriceReferenceKind);
  const priceReadback = hasBenchmarkReferences && contracts
    ? await resolveMgoEiaIndustrialPriceReferences(authoredRecords, activeProjectId, contracts, hashText)
    : { references: []                         , issues: hasBenchmarkReferences ? [{ kind: mgoEiaIndustrialPriceReferenceKind, status: 'invalid',
      reason: 'Economic source-provenance contract is unavailable; benchmark evidence is not presented.' }] : [] };
  const hasSupplierReferences = authoredRecords.some(value => record(value) && value.kind === mgoSupplierCataloguePriceReferenceKind);
  const supplierPriceReadback = hasSupplierReferences
    ? await resolveMgoSupplierCataloguePriceReferences(authoredRecords, activeProjectId, hashText)
    : { references: []                         , issues: []                          };

  // Cross-project copies remain inert, but every active-project case must bind to exactly one validated route.
  for (const saved of history.records) {
    if (saved.projectId !== activeProjectId) continue;
    const cases = saved.cases                                ;
    const bound = cases.every(item => routeReadback.routes.filter(route => route.id === item.routeReference.id
      && route.bindingSHA256 === item.routeReference.bindingSHA256).length === 1);
    if (!bound) return { valid: false, history, routes: routeReadback.routes, priceReferences: [], supplierPriceReferences: [], comparisons: [], summaries: [],
      issues: [{ kind: 'route-cost-comparison', status: 'invalid', recordId: saved.id,
        reason: 'An active-project route binding is missing, duplicated, stale, or invalid; all active comparisons are withheld and saved bytes remain unchanged.' }] };
    const hasBenchmarkUse = cases.some(item => item.energyBenchmarkUse !== undefined);
    if (hasBenchmarkUse) {
      const referencesValid = !priceReadback.issues.some(issue => issue.status === 'invalid' || issue.status === 'duplicate')
        && cases.filter(item => item.energyBenchmarkUse).every(item => priceReadback.references.filter(reference =>
          reference.id === item.energyBenchmarkUse .sourceReference.id && reference.bindingSHA256 === item.energyBenchmarkUse .sourceReference.bindingSHA256
          && reference.projectId === activeProjectId).length === 1);
      if (!referencesValid) return { valid: false, history, routes: routeReadback.routes, priceReferences: [], supplierPriceReferences: [], comparisons: [], summaries: [],
        issues: [{ kind: 'route-cost-comparison', status: 'invalid-price-reference', recordId: saved.id,
          reason: 'A benchmark application lacks one exact current-project validated source-price record; all price-bearing comparison output is withheld and saved bytes remain unchanged.' }, ...priceReadback.issues] };
    }
    const hasPackUse = cases.some(item => item.materialPackBenchmarkUse !== undefined);
    if (hasPackUse) {
      const referencesValid = !supplierPriceReadback.issues.some(issue => issue.status === 'invalid' || issue.status === 'duplicate')
        && cases.filter(item => item.materialPackBenchmarkUse).every(item => supplierPriceReadback.references.filter(reference =>
          reference.id === item.materialPackBenchmarkUse .sourceReference.id && reference.bindingSHA256 === item.materialPackBenchmarkUse .sourceReference.bindingSHA256
          && reference.projectId === activeProjectId).length === 1);
      if (!referencesValid) return { valid: false, history, routes: routeReadback.routes, priceReferences: [], supplierPriceReferences: [], comparisons: [], summaries: [],
        issues: [{ kind: 'route-cost-comparison', status: 'invalid-supplier-price-reference', recordId: saved.id,
          reason: 'A material-pack application lacks one exact current-project validated supplier record; all active comparisons are withheld and saved bytes remain unchanged.' }, ...supplierPriceReadback.issues] };
    }
  }

  const comparisons = history.records.filter(saved => saved.projectId === activeProjectId);
  const inactive = history.records.filter(saved => saved.projectId !== activeProjectId).map(saved => ({ kind: 'route-cost-comparison',
    status: 'inactive-project', recordId: saved.id, reason: 'This comparison is bound to another project; its original bytes remain inert and are not relinked.' }));
  const summaries = comparisons.map(saved => {
    const summary = summarizeMgoRouteCostScenarioComparison(saved, arithmetic, priceReadback.references, supplierPriceReadback.references);
    return { comparisonId: saved.id, summary: { ...summary, ...(summary.sourceEnergyEstimates
      ? { conditionalEnergyCostProjections: projectVerifiedSourceEnergyCosts(saved, summary, arithmetic) } : {}) }                          };
  });
  return { valid: true, history, routes: routeReadback.routes, priceReferences: Object.freeze([...priceReadback.references]), supplierPriceReferences: Object.freeze([...supplierPriceReadback.references]), comparisons: Object.freeze(comparisons), summaries: Object.freeze(summaries),
    issues: Object.freeze(inactive) };
}
export function prepareMgoRouteCostScenarioComparisonAppend(history                                                                  , input                                     ,
  arithmetic                     )                                                             {
  if (!history.valid) fail(`Cannot append to invalid route comparison history: ${history.issues.join(' ')}`);
  const last = history.records.at(-1), version = last ? Number(last.version) : 1;
  const candidate = buildMgoRouteCostComparisonBody(input, version, arithmetic);
  if (last) {
    const { bindingSHA256: _digest, ...body } = last;
    if (canonicalPackJson(body) === canonicalPackJson(candidate)) return { record: last, created: false };
  }
  const nextVersion = last ? version + 1 : 1;
  if (nextVersion > 100) fail('Route comparison history reached the 100-record limit.');
  return { record: buildMgoRouteCostComparisonBody(input, nextVersion, arithmetic), created: true };
}
/** Shared async gate for R1 append and idempotent confirmation; no existing row is trusted before full verified readback. */
export async function planVerifiedMgoRouteCostScenarioComparisonAppend(authoredRecords                       , activeProjectId        ,
  input                                     , arithmetic                     , hashText                                   , contracts                    )           
                                                                                                                                    
     {
  if (input.projectId !== activeProjectId) fail('Route comparison input is not bound to the active project.');
  const verifiedHistory = await verifyMgoRouteCostScenarioComparisonHistory(authoredRecords, activeProjectId, arithmetic, hashText, contracts);
  if (!verifiedHistory.valid) fail(`Cannot append or confirm a route comparison: ${verifiedHistory.issues.map(issue => String(issue.reason ?? 'history verification failed')).join(' ')}`);
  for (const selected of input.cases) {
    if (verifiedHistory.routes.filter(route => route.id === selected.routeReference.id
      && route.bindingSHA256 === selected.routeReference.bindingSHA256).length !== 1) fail('Each comparison case must select one exact currently validated route binding in this project.');
  }
  for (const selected of input.cases) if (selected.energyBenchmarkUse && verifiedHistory.priceReferences.filter(reference =>
    reference.id === selected.energyBenchmarkUse.sourceReference.id && reference.bindingSHA256 === selected.energyBenchmarkUse.sourceReference.bindingSHA256
    && reference.projectId === activeProjectId).length !== 1) fail('Each source-price application must select one exact currently validated benchmark record in this project.');
  for (const selected of input.cases) if (selected.materialPackBenchmarkUse && verifiedHistory.supplierPriceReferences.filter(reference =>
    reference.id === selected.materialPackBenchmarkUse.sourceReference.id && reference.bindingSHA256 === selected.materialPackBenchmarkUse.sourceReference.bindingSHA256
    && reference.projectId === activeProjectId).length !== 1) fail('Each supplier-pack application must select one exact currently validated supplier record in this project.');
  const prepared = prepareMgoRouteCostScenarioComparisonAppend(verifiedHistory.history, input, arithmetic);
  return { verifiedHistory, ...prepared };
}
export async function resolveMgoRouteCostScenarioComparisons(authoredRecords                       , activeProjectId        , arithmetic                     ,
  hashText                                   , contracts                    )                                                                                                                                              {
  const verified = await verifyMgoRouteCostScenarioComparisonHistory(authoredRecords, activeProjectId, arithmetic, hashText, contracts);
  return { comparisons: verified.comparisons, summaries: verified.summaries, issues: verified.issues };
}

/** Source-bound documentary route templates. Neither route is a process instruction or structure/specimen join. */
export function buildMgoLiteratureRouteReference(routeId         = mgoRouteReferenceId)             {
  // Facts in the dolomite record are a separately attributed CC BY-SA 4.0 summary; this first-party module logic is not relicensed by that record.
  if (routeId === mgoDolomiteRouteReferenceId) return {
    kind: 'literature-process-route-reference', version: 1, id: mgoDolomiteRouteReferenceId,
    source: {
      authors: ['C. Bouchekrit', 'M. Kolli', 'M. Altiner', 'R. Doufnoune'],
      title: 'Synthesis of high purity magnesia MgO from Algerian dolomite ore',
      journal: 'Journal of Mining and Metallurgy, Section B: Metallurgy', year: 2023, volume: 59, issue: 1, pages: '53-64',
      doi: '10.2298/JMMB220406005B', url: 'https://jmmab.com/1450-53392300005b/',
      fullTextUrl: 'https://jmmab.com/download/2023/1/1450-53392300005B.pdf',
      license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      version: 'publisher Version of Record, 2023', retrievedAs: 'official journal public text, 2026-12-14',
      locators: ['§2.1; Figure 2; §3; Eq. 11 at end of §3, journal p. 61; §4'],
      attributionNotice: 'Paraphrased factual summary; identify changes; no endorsement implied; source content remains under CC BY-SA 4.0.',
    },
    identity: {
      composition: 'MgO', phaseLabel: 'MgO as identified by source XRD',
      phaseEvidence: 'The paper reports anhydrous MgO by XRD after calcination at 800 °C for 2 h, JCPDS 01-089-7746.',
      sourceSpecimenJoin: 'unknown', task0Structure: 'JARVIS JVASP-116 computed MgO structural record', task0Join: 'not-admitted',
      reason: 'A source-reported powder characterization does not identify a retained physical specimen or prove identity with a computed structure record.',
    },
    route: {
      profile: 'documentary ore-derived MgO powder route; non-executable',
      input: { material: 'Teioualt dolomite ore', quantity: null, unit: null, reportedFeedSize: 'approximately 1 mm',
        representativeSampling: 'coning and quartering', sourceLocator: '§2.1' },
      reportedOperations: [
        { operation: 'acid leaching', reagent: 'H2SO4', reportedConditions: '5 M; 65 °C; 15 min; solid/liquid 1:5', locator: '§3; Table 3' },
        { operation: 'precipitation', reagent: 'KOH', reportedConditions: 'OH-/Mg2+ ratio 10.5', intermediate: 'Mg(OH)2', locator: '§3; Table 7' },
        { operation: 'calcination', reportedConditions: '800 °C for 2 h', product: 'MgO powder', locator: '§3; Figure 6' },
      ],
      nominalChemistry: { transition: 'Mg(OH)2 -> MgO + H2O', status: 'source-reported reaction context only; not used to calculate recovery or mass' },
      intermediateOutput: { material: 'Mg(OH)2', absoluteRecoveredMass: null, acceptedMass: null, locator: '§3' },
      oxideOutput: {
        material: 'MgO', sourceFormLabel: 'powder', absoluteRecoveredMass: null, acceptedMass: null, acceptedCut: null,
        recoveryRate: { value: '97.2', unit: '%', numerator: 'm2: MgO mass in synthesized powder', denominator: 'm1: MgO mass in dolomite ore',
          basis: 'source-defined R = m2/m1 × 100%; reported for the selected route; absolute m1 and m2 are not stated', locator: 'Eq. 11 at end of §3, journal p. 61' },
        particleSize: { d50: '60.3', d50Unit: 'µm', dmax: 'approximately 666', dmaxUnit: 'µm', method: 'laser granulometry', locator: '§3' },
        crystalliteSize: { value: 'approximately 16.5', unit: 'nm', method: 'XRD/Scherrer estimate; distinct from particle size', locator: '§3' },
        morphology: 'rounded porous plates/agglomerates by SEM', specificSurfaceArea: { value: '70.42', unit: 'm²/g' },
      },
    },
    quality: {
      phaseEvidence: 'source XRD identifies anhydrous MgO after 800 °C for 2 h; no specimen join is asserted',
      reportedPurity: 'approximately 99.45%',
      reportedImpurities: { Fe2O3: '0.01%', CaO: '0.39%', K2O: '0.15%' },
      completeChemicalAssay: 'unknown', acceptanceSpecification: 'unknown', acceptedCutOrGrade: 'unknown',
    },
    processAssessment: { state: 'documentary-only', executable: false, feasibility: 'unknown', measuredEnergy: 'unknown',
      absoluteInputMass: 'unknown', absoluteRecoveredMgOMass: 'unknown', acceptedOutputMass: 'unknown', scaleUp: 'unknown' },
    economicEligibility: {
      status: 'not-evaluated-missing-inputs', financialRankable: false, costPerAcceptedKg: { status: 'unknown',
        reasons: ['Absolute final MgO recovered mass is not stated.', 'No accepted product cut/specification, measured energy, or dated cost inputs are supplied.'] },
      missing: ['absolute ore and powder masses', 'accepted MgO mass/cut/grade', 'measured energy', 'dated input valuations', 'labor', 'equipment', 'utilities', 'waste treatment', 'quality control', 'currency', 'location', 'price date', 'scale/utilization'],
    },
    provenance: { status: 'source-attributed-summary', sourceUrl: 'https://jmmab.com/1450-53392300005b/',
      fullTextUrl: 'https://jmmab.com/download/2023/1/1450-53392300005B.pdf', doi: '10.2298/JMMB220406005B', license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      attributionNotice: 'Paraphrased factual summary; identify changes; no endorsement implied; source content remains under CC BY-SA 4.0.',
      limitations: ['Documentary data only; not a procedure.', 'Recovery is a reported ratio without absolute input or output mass.',
        'No accepted product specification, financial total, specimen join, or computed-structure join is established.'] },
  };
  if (routeId !== mgoRouteReferenceId) fail('Unknown MgO documentary route identity.');
  return {
    kind: 'literature-process-route-reference', version: 1, id: mgoRouteReferenceId,
    source: {
      authors: ['Marek Gliński', 'Agnieszka Czajka', 'Urszula Ulkowska', 'Ewa M. Iwanek', 'Dariusz Łomot', 'Zbigniew Kaszkur'],
      title: 'A Hands-on Guide to the Synthesis of High-Purity and High-Surface-Area Magnesium Oxide',
      journal: 'Catalysts', year: 2022, volume: 12, issue: 12, article: 1595, doi: '10.3390/catal12121595',
      url: 'https://www.mdpi.com/2073-4344/12/12/1595', version: 'publisher Version of Record, 2022-12-06',
      license: 'CC BY 4.0', retrievedAs: 'publisher HTML, 2026-12-13', locators: ['Results 2.1.1', 'Results 2.1.2', 'Materials and Methods 3.1.2', 'Materials and Methods 3.3'],
    },
    identity: {
      composition: 'MgO', phaseLabel: 'periclase', phaseEvidence: 'source-series evidence: the paper reports periclase-only XRD for MgO-T samples calcined at 673 K and above, including MgO-873',
      sourceSpecimenJoin: 'unknown', task0Structure: 'JARVIS JVASP-116 computed MgO structural record', task0Join: 'not-admitted',
      reason: 'A source-series phase result does not identify an individual specimen or prove identity with a computed structure record.',
    },
    route: {
      profile: 'documentary purification/regeneration route; non-executable',
      input: { material: 'commercial MgO', quantity: '180', unit: 'g', supplierAssay: 'at least 97% MgO', water: '2 L redistilled', vesselCapacity: '5 L glass reactor', sourceLocator: '§3.1.2; §2.1.1' },
      reportedOperations: [
        { operation: 'acid dissolution and filtration', inputs: 'water and nitric acid', acidQuantity: '540', acidUnit: 'mL', acidConcentration: '68%', locator: '§3.1.2' },
        { operation: 'impurity precipitation and separation', reagent: '25% aqueous ammonia', quantity: '130', unit: 'mL', retainedFraction: 'Batch II fraction I is discarded', locator: '§3.1.2' },
        { operation: 'hydroxide precipitation', reagent: '25% aqueous ammonia', quantity: '1.2', unit: 'L', additionTime: '8 h', product: 'Batch II fraction II Mg(OH)2', locator: '§3.1.2' },
        { operation: 'aging and washing', agingTime: '1 week', washDescription: '25 portions × 1 L redistilled water', locator: '§3.1.2' },
        { operation: 'drying', temperatures: ['313', '353', '393'], temperatureUnit: 'K', durationAtEach: '24', durationUnit: 'h', locator: '§3.1.2' },
        { operation: 'intermediate forming', description: 'Mg(OH)2 powder pressed at 10 MPa, crushed and sieved; 0.16–0.40 mm hydroxide grains were selected', finalProductForm: 'not a final MgO pellet', locator: '§3.1.2' },
        { operation: 'calcination', characterizationCharge: '5', chargeUnit: 'g Mg(OH)2', temperature: '873', temperatureUnit: 'K', airTime: '1', airTimeUnit: 'h', nitrogenTime: '5', nitrogenTimeUnit: 'h',
          airFlow: { status: 'unknown-conflicting-source-values', locators: ['§3.1.2 reports 20 L/h', '§3.3 reports 3 L/h for selected-temperature samples'] },
          nitrogenFlow: '3 L/h as source-reported condition', energyUse: 'unknown; no derivation from flow/temperature', locator: '§3.1.2; §3.3' },
      ],
      nominalChemistry: { transition: 'Mg(OH)2 -> MgO + H2O', basis: 'formula-level nominal stoichiometry for the reported thermal decomposition', status: 'not a measured conversion, recovered mass, or isolated yield' },
      intermediateOutput: { material: 'Mg(OH)2', quantity: '165', unit: 'g', fraction: 'Batch II fraction II', reportedYield: '63.3% based on MgO', interpretation: 'source-reported hydroxide precursor yield only; not recovered MgO yield', locator: '§3.1.2' },
      oxideOutput: { material: 'MgO-T / MgO-873', reportedCharge: '5 g Mg(OH)2', recoveredMass: null, acceptedMass: null, sourceFormLabel: 'MgO sample/powder', finalParticleSize: null, usableCut: null, locator: '§2.1.1–2.1.2; §3.1.2' },
    },
    quality: {
      phaseEvidence: 'source-series XRD; periclase-only phase reported for 673 K and higher, including MgO-873',
      impurityEvidence: { locator: '§2.1.1; batch II fraction II MgO-873 powder', reportedTraceElementsPpm: { Si: '410', B: '85', Fe: '35', Ca: '20', Mn: '15', Al: '12', Cu: '5' },
        reportedAnionsPpm: { chloride: '80', sulfate: '7', phosphate: '4' }, limitation: 'method/sample-specific trace results; no complete accepted-grade assay or total-purity result' },
      completeChemicalAssay: 'unknown', acceptanceSpecification: 'unknown', porosityDensity: 'unknown', finalDimensions: 'unknown',
    },
    processAssessment: { state: 'documentary-only', executable: false, feasibility: 'unknown', conversion: 'unknown', MgORecovery: 'unknown', acceptance: 'unknown', wasteLedger: 'incomplete', scaleUp: 'unknown' },
    economicEligibility: {
      acceptedBasis: 'kg of accepted periclase MgO powder with a separately supplied product specification', status: 'not-evaluated-missing-inputs', completeness: 'unknown',
      financialRankable: false, costPerAcceptedKg: { status: 'unknown', reasons: ['Final recovered/accepted MgO mass is not reported.', 'No dated input valuations or process cost rates are supplied.'] },
      missing: ['final MgO recovered mass', 'accepted yield and grade/form', 'resolved operating basis for the conflicting air flow', 'measured energy', 'dated input prices and inventory valuation', 'equipment', 'labor', 'utilities', 'waste treatment', 'quality control', 'currency', 'location', 'price date', 'annual scale/utilization'],
    },
    provenance: { status: 'source-attributed-summary', sourceUrl: 'https://www.mdpi.com/2073-4344/12/12/1595', doi: '10.3390/catal12121595', license: 'CC BY 4.0', limitations: ['Paraphrased evidence summary; not lab instructions.', 'Source-series evidence is not an individual specimen-to-computed-structure join.', 'Source data do not establish a complete accepted yield or manufacturing cost.'] },
  };
}

export async function sealMgoLiteratureRouteReference(hashText                                   , routeId         = mgoRouteReferenceId)                      {
  const body = buildMgoLiteratureRouteReference(routeId);
  return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
}

export async function verifyMgoLiteratureRouteReference(value         , hashText                                   )                   {
  if (!record(value) || value.kind !== 'literature-process-route-reference' || value.version !== 1
    || typeof value.id !== 'string' || !(mgoLiteratureRouteReferenceIds                     ).includes(value.id) || typeof value.bindingSHA256 !== 'string') return false;
  const { bindingSHA256, ...body } = value;
  if (!/^[a-f0-9]{64}$/.test(bindingSHA256)) return false;
  try { return canonicalPackJson(body) === canonicalPackJson(buildMgoLiteratureRouteReference(value.id)) && await hashText(canonicalPackJson(body)) === bindingSHA256; }
  catch { return false; }
}

export async function resolveMgoLiteratureRouteReferences(authoredRecords                       , hashText                                   )                                                                                              {
  const candidates = authoredRecords.map((value, index) => ({ value, index }))
    .filter(entry => entry.value.kind === 'literature-process-route-reference');
  if (candidates.length > 100) return { routes: [], issues: [{ kind: 'route-reference', status: 'invalid', reason: 'Route reference count exceeds the bounded 100-record limit; none is presented.' }] };
  const routes               = [], issues               = [];
  for (const routeId of mgoLiteratureRouteReferenceIds) {
    const matching = candidates.filter(entry => entry.value.id === routeId);
    if (matching.length > 1) {
      issues.push({ kind: 'route-reference', status: 'invalid', routeId, affectedPositions: matching.map(entry => entry.index + 1), reason: 'Duplicate immutable route reference entries are present; none for this route is presented.' });
      continue;
    }
    if (!matching.length) continue;
    const { value } = matching[0];
    if (await verifyMgoLiteratureRouteReference(value, hashText)) routes.push(value);
    else issues.push({ kind: 'route-reference', status: 'invalid', routeId, reason: 'Route reference integrity/source-scope validation failed; saved bytes were not changed.' });
  }
  for (const { value, index } of candidates) {
    if (typeof value.id !== 'string' || !(mgoLiteratureRouteReferenceIds                     ).includes(value.id)) {
      issues.push({ kind: 'route-reference', status: 'invalid', affectedPositions: [index + 1], reason: 'Unknown route identity remains preserved and is not presented.' });
    }
  }
  return { routes: Object.freeze(routes), issues: Object.freeze(issues) };
}

const phaseFormObservationFacts = {
  source: { doi: '10.3390/catal12121595', url: 'https://www.mdpi.com/2073-4344/12/12/1595', version: 'publisher Version of Record, 2022-12-06', license: 'CC BY 4.0', locators: ['Results 2.1.1', 'Results 2.1.2', 'Figure 2', 'Figure 3', 'Table 1', 'Methods 3.1.2', 'Methods 3.3'] },
  observation: {
    sourceSeries: 'MgO-T / MgO-873; Batch II fraction II commercial-MgO branch',
    phase: { label: 'periclase', method: 'XRD', reportedScope: 'MgO-T samples calcined at 673 K and above, including MgO-873; source-series/named-sample evidence only' },
    form: { reportedLabels: ['MgO grains', 'representative MgO-873 powder'], description: 'source-described grains/powder sample; final accepted cut and grade unknown' },
    size: { crystalliteDimension: '9.9', crystalliteDimensionUnit: 'nm', crystalliteMethod: 'Table 1 D based on integral width of the strongest XRD line; not particle size', precursorHydroxideGrainRange: '0.16-0.40', precursorHydroxideGrainRangeUnit: 'mm', precursorSizeScope: 'Mg(OH)2 intermediate before calcination; not final MgO particle size' },
    unknowns: ['exact tested aliquot/route specimen identity', 'final MgO particle-size distribution', 'recovered/accepted MgO mass', 'accepted grade or product cut', 'density/porosity specification', 'identity with the computed JARVIS JVASP-116 record'],
    admission: { physicalSpecimenJoin: 'not-admitted', computedStructureJoin: 'not-admitted', acceptedYieldOrGrade: 'not-established', costDenominator: 'not-established' },
  },
};

function validProjectId(projectId         )                      {
  return typeof projectId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(projectId);
}
/** A route save must use the project/revision that was visible when its control was rendered. */
export function assertMgoRouteCallerContext(callerProjectId         , callerRevision         ,
  activeProjectId         , activeRevision         )       {
  if (!validProjectId(callerProjectId) || !Number.isSafeInteger(callerRevision) || Number(callerRevision) < 1
    || !validProjectId(activeProjectId) || !Number.isSafeInteger(activeRevision) || Number(activeRevision) < 1
    || callerProjectId !== activeProjectId || callerRevision !== activeRevision) {
    fail('Documentary route action was rendered for a stale or different project revision; no route was saved.');
  }
}
/** Reject an action rendered for another active project/revision before any source validation or append. */
export function assertMgoPhaseFormCallerContext(callerProjectId         , callerRevision         ,
  activeProjectId         , activeRevision         )       {
  if (!validProjectId(callerProjectId) || !Number.isSafeInteger(callerRevision) || Number(callerRevision) < 1
    || !validProjectId(activeProjectId) || !Number.isSafeInteger(activeRevision) || Number(activeRevision) < 1
    || callerProjectId !== activeProjectId || callerRevision !== activeRevision) {
    fail('Phase/form action was rendered for a stale or different project revision; no observation was saved.');
  }
}
function exactRecordKeys(value                         , expected                   )          {
  return Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}
function phaseFormObservationBody(projectId        , route            )             {
  const routeId = route.id, routeBindingSHA256 = route.bindingSHA256;
  if (!validProjectId(projectId) || route.kind !== 'literature-process-route-reference' || routeId !== mgoRouteReferenceId
    || typeof routeBindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(routeBindingSHA256)) {
    fail('A current same-project saved Batch II fraction-II route reference is required.');
  }
  const facts = structuredClone(phaseFormObservationFacts);
  return {
    kind: mgoPhaseFormObservationKind, version: 1,
    id: `${mgoPhaseFormObservationKind}:${routeBindingSHA256}`,
    projectId,
    label: 'documentary Batch II MgO phase/form observation',
    route: { id: routeId, bindingSHA256: routeBindingSHA256 },
    ...facts,
  };
}

/** Build an additive documentary observation from an already verified saved route. */
export async function buildMgoPhaseFormObservation(projectId        , route            ,
  hashText                                   )                      {
  if (!await verifyMgoLiteratureRouteReference(route, hashText)) fail('The saved MgO route failed source-bound validation.');
  const body = phaseFormObservationBody(projectId, route);
  return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
}

export async function verifyMgoPhaseFormObservation(value         , hashText                                   )                   {
  if (!record(value) || value.kind !== mgoPhaseFormObservationKind || value.version !== 1 || !validProjectId(value.projectId)
    || typeof value.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.bindingSHA256)) return false;
  const { bindingSHA256, ...body } = value;
  if (!record(body.route) || !exactRecordKeys(body, ['kind', 'version', 'id', 'projectId', 'label', 'route', 'source', 'observation'])
    || !exactRecordKeys(body.route, ['id', 'bindingSHA256']) || typeof body.route.id !== 'string'
    || typeof body.route.bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(body.route.bindingSHA256)) return false;
  try {
    const expected = { ...phaseFormObservationBody(body.projectId          , { kind: 'literature-process-route-reference', id: body.route.id,
      bindingSHA256: body.route.bindingSHA256 }), bindingSHA256 };
    return canonicalPackJson(body) === canonicalPackJson(Object.fromEntries(Object.entries(expected).filter(([key]) => key !== 'bindingSHA256')))
      && await hashText(canonicalPackJson(body)) === bindingSHA256;
  } catch { return false; }
}

                                                                                                                                         

/** Resolve only within this project's authored records and its already verified route readback. */
export async function resolveMgoPhaseFormObservations(authoredRecords                       , projectId        ,
  validRoutes                       , hashText                                   )                                           {
  const candidates = authoredRecords.map((value, index) => ({ value, index })).filter(entry => entry.value.kind === mgoPhaseFormObservationKind);
  if (!candidates.length) return { observations: [], issues: [] };
  if (candidates.length > 1) return { observations: [], issues: candidates.slice(0, 100).map(({ value, index }) => ({ status: 'invalid', position: index + 1,
    id: typeof value.id === 'string' ? value.id.slice(0, 100) : '(missing)', reason: 'Duplicate documentary phase/form observations are present; none is presented as valid.' })) };
  const { value, index } = candidates[0];
  const issue = (reason        )                                  => ({ observations: [], issues: [{ status: 'invalid', position: index + 1,
    id: typeof value.id === 'string' ? value.id.slice(0, 100) : '(missing)', reason }] });
  if (!await verifyMgoPhaseFormObservation(value, hashText)) return issue('Saved phase/form observation failed integrity/source-fact validation; original bytes remain unchanged.');
  if (value.projectId !== projectId) return issue('Saved phase/form observation belongs to another project and remains inert.');
  const routeRef = value.route                           ;
  const routes = validRoutes.filter(route => route.id === routeRef.id && route.bindingSHA256 === routeRef.bindingSHA256);
  if (routes.length !== 1) return issue('Bound source route is missing, ambiguous, or differs from current verified project readback.');
  return { observations: [value], issues: [] };
}

/** Plan one append or an identical idempotent confirmation; invalid history is never repaired. */
export async function planMgoPhaseFormObservationAppend(authoredRecords                       , projectId        , route            ,
  hashText                                   )                                                                      {
  const existing = authoredRecords.filter(value => value.kind === mgoPhaseFormObservationKind);
  if (existing.length > 1) fail('Duplicate phase/form observations are present; stored history was not changed.');
  const proposed = await buildMgoPhaseFormObservation(projectId, route, hashText);
  if (!existing.length) return { record: proposed, created: true };
  const resolved = await resolveMgoPhaseFormObservations(authoredRecords, projectId, [route], hashText);
  if (resolved.observations.length !== 1 || canonicalPackJson(existing[0]) !== canonicalPackJson(proposed)) {
    fail('Existing phase/form observation conflicts with the current route or source contract; stored bytes were preserved.');
  }
  return { record: existing[0], created: false };
}

export function buildMgoCostWorksheet(input                       , version        , assumptions        , arithmetic                      )             {
  if (!Number.isSafeInteger(version) || version < 1 || version > 100) fail('Cost worksheet version is outside the bounded project history.');
  if (!record(input.batchCostAssumptions) || Object.keys(input.batchCostAssumptions).sort().join(',') !== [...mgoCostCategories].sort().join(',')) fail('Cost worksheet categories do not match the bounded MgO case.');
  if (input.currency !== null && (typeof input.currency !== 'string' || !['CAD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CNY', 'CHF'].includes(input.currency))) fail('Choose an explicit supported currency or leave it unknown.');
  if (input.priceDate !== null && (typeof input.priceDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.priceDate) || !Number.isFinite(Date.parse(input.priceDate)) || new Date(input.priceDate).toISOString().slice(0, 10) !== input.priceDate)) fail('Enter a valid explicit price date or leave it unknown.');
  if (input.location !== null && (typeof input.location !== 'string' || !input.location.trim() || input.location.length > 256)) fail('Enter a bounded location or leave it unknown.');
  if (typeof assumptions !== 'string' || assumptions.length > 1000) fail('Cost assumption rationale exceeds the bounded note size.');
  if (input.scenarioCases !== undefined && !arithmetic) fail('Scenario validation requires the existing host-injected financial arithmetic service.');
  if (input.scenarioCases !== undefined && !validateScenarioCases(input.scenarioCases, arithmetic)) fail('Scenario input is invalid. Check structured declarations, positive quantities, entered-value rationales, and low ≤ base ≤ high ordering.');
  const savedScenarioCases                                                                   = input.scenarioCases === undefined ? undefined
    : [cloneScenarioCase(input.scenarioCases[0]), cloneScenarioCase(input.scenarioCases[1])];
  const lineItems = mgoCostCategories.map(category => {
    const value = input.batchCostAssumptions[category];
    if (value !== null && (typeof value !== 'string' || !decimal(value) || value.length > 83)) fail('Batch-cost assumptions must be finite nonnegative decimal strings.');
    if (/^0(?:\.0+)?$/.test(value ?? '') && !assumptions.trim()) fail('Explicit zero cost assumptions require a rationale.');
    return { category, value, status: value === null ? 'unknown' : 'user-assumption', currency: value === null ? null : input.currency,
      basis: 'user-entered cost per declared study batch; accepted MgO mass is not established', review: 'unreviewed' };
  });
  const missing = [
    ...(input.currency === null ? ['currency'] : []), ...(input.priceDate === null ? ['priceDate'] : []), ...(input.location === null ? ['location'] : []),
    ...lineItems.filter(item => item.value === null).map(item => item.category), 'actual-recovered-MgO-mass', 'accepted-MgO-grade-and-form',
    'measured-or-qualified-energy', 'cost-to-accepted-output-mapping', 'resolved-calcination-air-flow',
  ];
  return {
    kind: 'mgo-process-cost-worksheet', version, id: mgoRouteReferenceId + ':cost:v' + version, routeReferenceId: mgoRouteReferenceId,
    authority: 'user-input', review: 'unreviewed', label: 'base', currency: input.currency, priceDate: input.priceDate, location: input.location,
    batchCostAssumptions: lineItems, rationale: assumptions,
    productBasis: 'accepted kg of periclase MgO powder; user must supply the actual accepted mass and grade/form',
    reportedRouteOutput: { status: 'unknown', reason: 'The paper reports a 5 g Mg(OH)2 calcination charge but not recovered MgO mass.' },
    result: { status: 'not-evaluated', completeness: 'unknown', financiallyRankable: false, costTotal: null, costPerAcceptedKg: null, missing },
    limitations: ['User assumptions are not supplier quotations.', 'No cost arithmetic or financial ranking is performed by this evidence worksheet.', 'An assumption cannot fill the source-reported missing MgO output or settle the source air-flow discrepancy.'],
    ...(savedScenarioCases === undefined ? {} : { scenarioCases: { schemaVersion: 1, cases: savedScenarioCases } }),
  };
}

export function validateMgoCostWorksheet(value         , arithmetic                      )          {
  if (!record(value) || !Array.isArray(value.batchCostAssumptions)) return false;
  try {
    const rows                     = value.batchCostAssumptions;
    const assumptions                                         = Object.fromEntries(mgoCostCategories.map((category, index) => {
      const item = rows[index];
      if (!record(item) || item.category !== category) fail('Invalid saved cost assumption row.');
      const itemValue = item.value;
      if (typeof itemValue !== 'string' && itemValue !== null) fail('Invalid saved cost assumption value.');
      return [category, itemValue];
    }))                                          ;
    const scenarioRoot = value.scenarioCases;
    const scenarioCases = scenarioRoot === undefined ? undefined : scenarioCasesFromRecord(scenarioRoot, arithmetic);
    if (scenarioRoot !== undefined && !scenarioCases) return false;
    const expected = buildMgoCostWorksheet({ currency: value.currency                 , priceDate: value.priceDate                 ,
      location: value.location                 , batchCostAssumptions: assumptions, ...(scenarioCases ? { scenarioCases } : {}) }, Number(value.version), value.rationale          , arithmetic);
    return canonicalPackJson(value) === canonicalPackJson(expected);
  } catch { return false; }
}

                                                                                
function scenarioCasesFromRecord(value         , arithmetic                      )                                  {
  if (!record(value) || value.schemaVersion !== 1 || !validateScenarioCases(value.cases, arithmetic)) return undefined;
  const cases = value.cases;
  return [cloneScenarioCase(cases[0]), cloneScenarioCase(cases[1])];
}

/** Validate the entire saved history in document order; on any conflict, keep the source records but present none as valid. */
                                          
                                                                                                                                                                                      
 

export function validateMgoCostWorksheetHistory(authoredRecords                    , arithmetic                      )                          {
  const candidates = authoredRecords.filter(value => record(value) && value.kind === 'mgo-process-cost-worksheet');
  const issues           = [];
  const invalidPositions           = [];
  if (candidates.length > 100) issues.push('Cost worksheet history exceeds the 100-version limit.');
  const seenIds = new Set        (), seenVersions = new Set        ();
  for (let index = 0; index < Math.min(candidates.length, 100); index += 1) {
    const value = candidates[index];
    if (!record(value) || value.routeReferenceId !== mgoRouteReferenceId) {
      const routeId = record(value) && typeof value.routeReferenceId === 'string' ? value.routeReferenceId.slice(0, 80) : '(missing or invalid)';
      issues.push(`Worksheet ${index + 1} has a mismatched route reference ID (${routeId}).`);
      invalidPositions.push(index + 1);
      continue;
    }
    if (!validateMgoCostWorksheet(value, arithmetic)) {
      const id = typeof value.id === 'string' ? value.id.slice(0, 80) : '(missing or invalid)';
      issues.push(`Worksheet ${index + 1} (${id}) failed row or record validation.`);
      invalidPositions.push(index + 1);
      continue;
    }
    const id = String(value.id), version = Number(value.version);
    if (seenIds.has(id)) { issues.push(`Worksheet ${index + 1} duplicates ID ${id.slice(0, 80)}.`); invalidPositions.push(index + 1); }
    if (seenVersions.has(version)) { issues.push(`Worksheet ${index + 1} duplicates version ${version}.`); invalidPositions.push(index + 1); }
    seenIds.add(id); seenVersions.add(version);
    if (version !== index + 1) { issues.push(`Worksheet at document position ${index + 1} has version ${version}; history must be contiguous and ordered from version 1.`); invalidPositions.push(index + 1); }
  }
  const valid = issues.length === 0;
  return { valid, worksheets: Object.freeze(valid ? [...candidates]                 : []), issues: Object.freeze(issues), recordCount: candidates.length,
    invalidPositions: Object.freeze([...new Set(invalidPositions)]) };
}

/** Plan one append only from a fully valid, ordered history; identical latest input reuses its existing record. */
export function prepareMgoCostWorksheetAppend(history                         , input                       , rationale        , arithmetic                      )                                                                {
  if (!history.valid) fail(`Cannot append to invalid worksheet history: ${history.issues.join(' ')}`);
  const lastWorksheet = history.worksheets.at(-1);
  if (lastWorksheet) {
    const sameVersion = buildMgoCostWorksheet(input, Number(lastWorksheet.version), rationale, arithmetic);
    if (canonicalPackJson(lastWorksheet) === canonicalPackJson(sameVersion)) return { worksheet: lastWorksheet, created: false };
  }
  const nextVersion = lastWorksheet ? Number(lastWorksheet.version) + 1 : 1;
  if (nextVersion > 100) fail('MgO cost worksheet history reached the 100-version limit.');
  return { worksheet: buildMgoCostWorksheet(input, nextVersion, rationale, arithmetic), created: true };
}

/** Convert one already-validated saved worksheet to editable form values; invalid/missing data maps to blank user inputs. */
export function initializeMgoCostWorksheetForm(value         , arithmetic                      )                             {
  const batchCostAssumptions = Object.fromEntries(mgoCostCategories.map(category => [category, '']))                                   ;
  if (!validateMgoCostWorksheet(value, arithmetic) || !record(value)) return { currency: '', priceDate: '', location: '', rationale: '', batchCostAssumptions };
  for (const category of mgoCostCategories) {
    const line = (value.batchCostAssumptions                                  ).find(item => item.category === category);
    batchCostAssumptions[category] = typeof line?.value === 'string' ? line.value : '';
  }
  const form                             = { currency: typeof value.currency === 'string' ? value.currency : '', priceDate: typeof value.priceDate === 'string' ? value.priceDate : '',
    location: typeof value.location === 'string' ? value.location : '', rationale: typeof value.rationale === 'string' ? value.rationale : '', batchCostAssumptions };
  const scenarios = scenarioCasesFromRecord(value.scenarioCases, arithmetic);
  if (scenarios) {
    return { ...form, scenarioCases: scenarios };
  }
  return form;
}

function addDecimalStrings(values                   )         {
  if (!values.length) throw new Error('At least one declared decimal is required for addition.');
  const fractions = values.map(value => value.split('.')[1] ?? '');
  const scale = Math.max(...fractions.map(value => value.length));
  let total = 0n;
  for (let index = 0; index < values.length; index += 1) {
    const [whole, fraction = ''] = values[index].split('.');
    const integer = BigInt(whole) * 10n ** BigInt(scale);
    const fractional = fraction ? BigInt(fraction.padEnd(scale, '0')) : 0n;
    total += integer + fractional;
  }
  const factor = 10n ** BigInt(scale);
  const whole = (total / factor).toString();
  const fraction = scale ? (total % factor).toString().padStart(scale, '0').replace(/0+$/, '') : '';
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Derived, read-only arithmetic over one validated worksheet; it never edits or upgrades the saved record. */
export function summarizeMgoCostWorksheet(value         , arithmetic                      )                         {
  const validSource = validateMgoCostWorksheet(value, arithmetic) && record(value);
  const missingContext                                = [];
  if (!validSource) return { validSource: false, status: 'invalid-source', label: 'sum-of-entered-assumptions', subtotal: null, currency: null,
    coveredCategories: [], missingCategories: [...mgoCostCategories], missingContext: ['price-date', 'location'], missingProcessBasis: ['invalid-worksheet'],
    basis: 'per-declared-study-batch', fullCost: false };
  const worksheet = value                           ;
  const rows = worksheet.batchCostAssumptions                                  ;
  const byCategory = new Map(rows.map(row => [row.category                   , row.value]));
  const coveredCategories = mgoCostCategories.filter(category => typeof byCategory.get(category) === 'string');
  const missingCategories = mgoCostCategories.filter(category => byCategory.get(category) === null);
  if (worksheet.priceDate === null) missingContext.push('price-date');
  if (worksheet.location === null) missingContext.push('location');
  const allMissing = Array.isArray((worksheet.result                           ).missing) ? (worksheet.result                           ).missing             : [];
  const excludedMissing = new Set        ([...mgoCostCategories, 'currency', 'priceDate', 'location']);
  const missingProcessBasis = allMissing.filter(item => !excludedMissing.has(item));
  const currency = typeof worksheet.currency === 'string' ? worksheet.currency : null;
  const values = coveredCategories.map(category => byCategory.get(category)          );
  const subtotal = currency && values.length ? addDecimalStrings(values) : null;
  const status = !currency ? 'currency-unknown' : !values.length ? 'no-entered-assumptions' : 'partial-subtotal';
  return { validSource: true, status, label: 'sum-of-entered-assumptions', subtotal, currency,
    coveredCategories, missingCategories, missingContext, missingProcessBasis, basis: 'per-declared-study-batch', fullCost: false };
}

                                           
                                                                                                          
                                                         
 
                                         
                                                           
                                                                                        
 
                                        
                                                                                                                               
                                                                                                           
 
                                                     
                                           
                                                                                     
                                                                
                                                                                                                                            
                                                                                                         
                                                                                                                            
                                            
 
                                         
                                                                  
                                                                                                            
                                                                                                              
                                                                                            
                                                                                                                                              
                                                                                                                                           
                                                                                                                            
                                                                                                                                                                                                    
                                                                                                                                           
                                                                                                                              
 
function sameBasisDeclaration(left                             , right                             )          {
  return left.status === 'user-assumption' && right.status === 'user-assumption' && left.value === right.value;
}
function sameAnnualOutputDeclaration(left                                    , right                                    )          {
  if (left.status !== right.status || left.status === 'unknown' || right.status === 'unknown') return false;
  return left.status === 'user-assumption' && right.status === 'user-assumption'
    ? left.quantity === right.quantity && left.unit === right.unit : left.status === right.status;
}
const knownComparisonBasis = (item                          ) => scenarioBasisKeys.every(key => basisKnown(item.basis[key])) && annualOutputKnown(item.basis.annualOutput);
const sameDeclaredBatch = (left                          , right                          ) => scenarioBasisKeys.every(key => sameBasisDeclaration(left.basis[key], right.basis[key]))
  && sameAnnualOutputDeclaration(left.basis.annualOutput, right.basis.annualOutput)
  && left.assumedAcceptedOutputKg.status === right.assumedAcceptedOutputKg.status
  && (left.assumedAcceptedOutputKg.status !== 'user-assumption' || right.assumedAcceptedOutputKg.status === 'user-assumption' && left.assumedAcceptedOutputKg.value === right.assumedAcceptedOutputKg.value);
const sameFunctionalOutput = (left                          , right                          ) =>
  sameBasisDeclaration(left.basis.productForm, right.basis.productForm) && sameBasisDeclaration(left.basis.productGrade, right.basis.productGrade)
    && sameBasisDeclaration(left.basis.qualityBasis, right.basis.qualityBasis);
function sumScenarioAmounts(amounts                   , arithmetic                     )                {
  if (!amounts.length) return null;
  return amounts.slice(1).reduce((sum, value) => arithmetic.add(sum, value), amounts[0]);
}
function summarizeScenarioPair(cases                                                               , currencyValue         ,
  priceDateValue         , locationValue         , arithmetic                     ,
  binding                                                                           )                         {
  const empty                           = { sumOfEnteredAssumptions: null, coveredCategories: [], missingCategories: [...mgoCostCategories] };
  const [caseA, caseB] = cases;
  const summaries = cases.map(item => ({ id: item.id, label: item.label, variants: Object.fromEntries(scenarioVariants.map(variant => {
    const coveredCategories = mgoCostCategories.filter(category => item.costs[category][variant].status === 'user-assumption');
    const missingCategories = mgoCostCategories.filter(category => item.costs[category][variant].status === 'unknown');
    const amounts = coveredCategories.map(category => (item.costs[category][variant]                                                                      ).value);
    const subtotal = typeof currencyValue === 'string' ? sumScenarioAmounts(amounts, arithmetic) : null;
    return [variant, { sumOfEnteredAssumptions: subtotal, coveredCategories, missingCategories }];
  }))                                                             }));
  const requiredBasisKnown = cases.every(knownComparisonBasis);
  const sameBatch = binding.sameRoute && requiredBasisKnown && sameDeclaredBatch(caseA, caseB);
  const compatibleFunctionalOutput = requiredBasisKnown && sameFunctionalOutput(caseA, caseB);
  const outputBasis = !sameBatch && compatibleFunctionalOutput && cases.every(item => item.assumedAcceptedOutputKg.status === 'user-assumption');
  const contextComplete = typeof currencyValue === 'string' && typeof priceDateValue === 'string' && typeof locationValue === 'string';
  const comparisons = scenarioVariants.map(variant => {
    const left = summaries[0].variants[variant], right = summaries[1].variants[variant];
    if (!contextComplete) return { variant, status: 'abstained'         , differenceBMinusA: null, basis: null, reason: 'Explicit common currency, price date, and location are required.' };
    if (!requiredBasisKnown) return { variant, status: 'abstained'         , differenceBMinusA: null, basis: null, reason: 'A required route, batch input/material, product, scale/utilization, yield/energy, or annual-output declaration is unknown.' };
    if (!binding.capitalAllocationKnown) return { variant, status: 'abstained'         , differenceBMinusA: null, basis: null, reason: 'An explicit per-case equipment/capital allocation basis is required; unknown allocation remains unknown.' };
    if (left.missingCategories.length || right.missingCategories.length) return { variant, status: 'abstained'         , differenceBMinusA: null, basis: null, reason: 'All seven categories must be entered for both cases at this assumption level.' };
    if (sameBatch) {
      return { variant, status: 'per-declared-batch'         ,
        differenceBMinusA: arithmetic.sub(right.sumOfEnteredAssumptions , left.sumOfEnteredAssumptions ),
        basis: 'user-declared same route, batch, product form/grade/quality, scale, utilization, yield, and energy basis', reason: null };
    }
    if (outputBasis) {
      const leftKg = (cases[0].assumedAcceptedOutputKg                                                                       ).value;
      const rightKg = (cases[1].assumedAcceptedOutputKg                                                                       ).value;
      const leftPerKg = arithmetic.div(left.sumOfEnteredAssumptions , leftKg);
      const rightPerKg = arithmetic.div(right.sumOfEnteredAssumptions , rightKg);
      return { variant, status: 'per-user-assumed-output-kg'         , differenceBMinusA: arithmetic.sub(rightPerKg, leftPerKg),
        basis: 'conditional on matching declared product form/grade/quality and positive user-assumed accepted-output kg for each case', reason: null };
    }
    return { variant, status: 'abstained'         , differenceBMinusA: null, basis: null,
      reason: 'Cases do not share a declared batch basis and lack compatible functional product output with positive user-assumed accepted-output kg.' };
  });
  return { validSource: true, currency: typeof currencyValue === 'string' ? currencyValue : null, cases: summaries,
    comparisons, storedCostTotal: null, storedCostPerAcceptedKg: null, financiallyRankable: false };
}

// Only called after complete same-project history and price binding verification.
// These are conditional accounting projections, never saved actual costs.
function projectVerifiedSourceEnergyCosts(saved            , summary                        , arithmetic                     )                                                {
  const cases = saved.cases                                                                                ;
  const scenarios = [cases[0].scenario, cases[1].scenario]         ;
  const sameRoute = cases[0].routeReference.id === cases[1].routeReference.id
    && cases[0].routeReference.bindingSHA256 === cases[1].routeReference.bindingSHA256;
  const basisKnownForBoth = scenarios.every(knownComparisonBasis);
  const sameBatch = sameRoute && basisKnownForBoth && sameDeclaredBatch(...scenarios);
  const outputBasis = !sameBatch && basisKnownForBoth && sameFunctionalOutput(...scenarios)
    && scenarios.every(item => item.assumedAcceptedOutputKg.status === 'user-assumption'
      && arithmetic.compare(item.assumedAcceptedOutputKg.value, '0') > 0);
  const contextKnown = saved.currency === 'USD' && typeof saved.priceDate === 'string' && saved.priceDate.length > 0
    && typeof saved.location === 'string' && saved.location.length > 0;
  const allocationKnown = cases.every(item => item.equipmentCapitalAllocationBasis.status === 'user-assumption');
  return scenarioVariants.map((variant)                                     => {
    const abstain = (reason        )                                     => ({
      variant, status: 'abstained', reason, basis: null, cases: [], differenceBMinusA: null
    });
    if (!contextKnown) return abstain('A common USD currency, price date and location are required.');
    if (!basisKnownForBoth) return abstain('All required process and annual-output basis declarations are required.');
    if (!allocationKnown) return abstain('An explicit equipment/capital allocation basis is required for each case.');
    if (!sameBatch && !outputBasis) return abstain('A shared declared batch or compatible product form, grade and quality with positive user-assumed output kg is required.');
    const estimates = cases.map(item => summary.sourceEnergyEstimates?.find(entry => entry.caseId === item.id)?.variants[variant]);
    if (estimates.some(entry => !entry || entry.status !== 'assumption-derived' || entry.currency !== 'USD'
      || entry.amount === null || entry.assumedKwh === null || !entry.sourceReferenceId))
      return abstain('Both cases require a verified EIA price binding and supported currency, period, location and positive user-assumed kWh.');
    const categories = mgoCostCategories.filter(category => category !== 'energy');
    if (scenarios.some(item => categories.some(category => item.costs[category][variant].status !== 'user-assumption')))
      return abstain('All six non-energy categories must be explicitly entered for both cases.');
    const projected = cases.map((item, index) => {
      const estimate = estimates[index] ;
      const amounts = categories.map(category =>
        (item.scenario.costs[category][variant]                                                                      ).value);
      const enteredNonEnergy = sumScenarioAmounts(amounts, arithmetic) ;
      const conditionalBatchAmount = arithmetic.add(enteredNonEnergy, estimate.amount );
      const assumedOutputKg = item.scenario.assumedAcceptedOutputKg.status === 'user-assumption'
        ? item.scenario.assumedAcceptedOutputKg.value : null;
      const comparisonAmount = sameBatch ? conditionalBatchAmount : arithmetic.div(conditionalBatchAmount, assumedOutputKg );
      return { caseId: item.id, sourceReferenceId: item.energyBenchmarkUse .sourceReference.id,
        sourceBindingSHA256: item.energyBenchmarkUse .sourceReference.bindingSHA256, assumedKwh: estimate.assumedKwh ,
        sourceDerivedEnergy: estimate.amount , enteredNonEnergy, conditionalBatchAmount, assumedOutputKg, comparisonAmount };
    });
    return { variant, status: sameBatch ? 'per-declared-batch' : 'per-user-assumed-output-kg', reason: null,
      basis: sameBatch ? 'Matching declared route and batch basis' : 'Matching declared product form, grade and quality with user-assumed accepted-output kg',
      cases: projected, differenceBMinusA: arithmetic.sub(projected[1].comparisonAmount, projected[0].comparisonAmount) };
  });
}
/** Read-only conditional arithmetic. It never writes the source worksheet result fields. */
export function summarizeMgoCostScenarios(value         , arithmetic                     )                         {
  const empty                           = { sumOfEnteredAssumptions: null, coveredCategories: [], missingCategories: [...mgoCostCategories] };
  const blankCases = [{ id: 'case-a'         , label: '', variants: { low: empty, base: empty, high: empty } }, { id: 'case-b'         , label: '', variants: { low: empty, base: empty, high: empty } }];
  if (!validateMgoCostWorksheet(value, arithmetic) || !record(value)) {
    return { validSource: false, currency: null, cases: blankCases, comparisons: scenarioVariants.map(variant => ({ variant, status: 'abstained', differenceBMinusA: null, basis: null, reason: 'A saved worksheet with two validated scenario cases is required.' })),
      storedCostTotal: null, storedCostPerAcceptedKg: null, financiallyRankable: false };
  }
  const cases = scenarioCasesFromRecord(value.scenarioCases, arithmetic);
  if (!cases) return { validSource: false, currency: null, cases: blankCases, comparisons: scenarioVariants.map(variant => ({ variant, status: 'abstained', differenceBMinusA: null, basis: null, reason: 'A saved worksheet with two validated scenario cases is required.' })),
    storedCostTotal: null, storedCostPerAcceptedKg: null, financiallyRankable: false };
  return summarizeScenarioPair(cases, value.currency, value.priceDate, value.location, arithmetic, { sameRoute: true, capitalAllocationKnown: true });
}

/** Same conditional arithmetic for a comparison record after route identities and capital declarations validate. */
export function summarizeMgoRouteCostScenarioComparison(value         , arithmetic                     , priceReferences                        = [],
  supplierPriceReferences                        = [])                         {
  if (!validateMgoRouteCostScenarioComparison(value, arithmetic) || !record(value)) {
    return summarizeMgoCostScenarios(undefined, arithmetic);
  }
  const boundCases = value.cases                                ;
  const scenarios = [cloneScenarioCase(boundCases[0].scenario), cloneScenarioCase(boundCases[1].scenario)]         ;
  const sameRoute = boundCases[0].routeReference.id === boundCases[1].routeReference.id
    && boundCases[0].routeReference.bindingSHA256 === boundCases[1].routeReference.bindingSHA256;
  const capitalAllocationKnown = boundCases.every(item => item.equipmentCapitalAllocationBasis.status === 'user-assumption');
  const summary = summarizeScenarioPair(scenarios, value.currency, value.priceDate, value.location, arithmetic, { sameRoute, capitalAllocationKnown });
  const withEnergy = boundCases.some(item => item.energyBenchmarkUse);
  const sourceEnergyEstimates = withEnergy ? boundCases.map(item => ({ caseId: item.id, variants: Object.fromEntries(scenarioVariants.map(variant => {
    const use = item.energyBenchmarkUse;
    if (!use) return [variant, { status: 'not-applied'         , amount: null, currency: null, assumedKwh: null, sourceReferenceId: null, reason: null }];
    const reference = priceReferences.filter(candidate => record(candidate) && candidate.id === use.sourceReference.id
      && candidate.bindingSHA256 === use.sourceReference.bindingSHA256 && candidate.projectId === value.projectId);
    if (reference.length !== 1) return [variant, { status: 'abstained'         , amount: null, currency: null, assumedKwh: null,
      sourceReferenceId: use.sourceReference.id, reason: 'One validated source-price record bound to this active project is required.' }];
    const price = eiaPriceValues[use.sourceReference.id];
    if (!price || reference[0].value !== price) return [variant, { status: 'abstained'         , amount: null, currency: null, assumedKwh: null,
      sourceReferenceId: use.sourceReference.id, reason: 'The selected EIA price is not a recognized source value.' }];
    if (value.currency !== 'USD' || use.currencyMapping.status !== 'user-assumption' || use.currencyMapping.targetCurrency !== 'USD'
      || use.currencyMapping.sourceCentsPerCurrencyUnit !== '100') return [variant, { status: 'abstained'         , amount: null, currency: null, assumedKwh: null,
        sourceReferenceId: use.sourceReference.id, reason: 'An explicit USD comparison and user-declared 100-cent-to-USD mapping are required.' }];
    if (use.periodApplicability.status !== 'user-assumption' || use.locationApplicability.status !== 'user-assumption') return [variant,
      { status: 'abstained'         , amount: null, currency: null, assumedKwh: null, sourceReferenceId: use.sourceReference.id,
        reason: 'Explicit user declarations are required for applying the selected 2025 annual period and geography to this scenario.' }];
    const energy = use.assumedEnergyKwh[variant];
    if (energy.status !== 'user-assumption') return [variant, { status: 'abstained'         , amount: null, currency: null, assumedKwh: null,
      sourceReferenceId: use.sourceReference.id, reason: energy.rationale || 'Positive user-assumed kWh and rationale are required.' }];
    if (energy.unit !== 'kWh' || arithmetic.compare(energy.quantity, '0') <= 0) return [variant, { status: 'abstained'         , amount: null, currency: null,
      assumedKwh: null, sourceReferenceId: use.sourceReference.id, reason: 'A positive user-assumed quantity in kWh is required; unsupported units or nonpositive quantities are not calculated.' }];
    const amount = arithmetic.div(arithmetic.mul(price, energy.quantity), '100');
    return [variant, { status: 'assumption-derived'         , amount, currency: 'USD'         , assumedKwh: energy.quantity,
      sourceReferenceId: use.sourceReference.id, reason: 'Conditional accounting only: source average applied to user-assumed energy under explicit currency, period, and location assumptions.' }];
  }))                                                                                                                                         
                                                                                                                                                      })) : undefined;
  const withPackUse = boundCases.some(item => item.materialPackBenchmarkUse);
  const sourcePackOutlays = withPackUse ? boundCases.map(item => ({ caseId: item.id, label: 'conditional-assumed-listed-pack-outlay'         ,
    variants: Object.fromEntries(scenarioVariants.map(variant => {
      const use = item.materialPackBenchmarkUse;
      if (!use) return [variant, { status: 'not-applied'         , amount: null, currency: null, assumedPacks: null, sourceReferenceId: null, reason: null }];
      const references = supplierPriceReferences.filter(candidate => record(candidate) && candidate.id === use.sourceReference.id
        && candidate.bindingSHA256 === use.sourceReference.bindingSHA256 && candidate.projectId === value.projectId);
      if (references.length !== 1) return [variant, { status: 'abstained'         , amount: null, currency: null, assumedPacks: null,
        sourceReferenceId: use.sourceReference.id, reason: 'One exact current-project validated supplier reference is required.' }];
      if (value.currency !== 'USD') return [variant, { status: 'abstained'         , amount: null, currency: null, assumedPacks: null,
        sourceReferenceId: use.sourceReference.id, reason: 'The observed catalogue amount is USD; no FX conversion is supported.' }];
      if (use.productApplicability.status !== 'user-assumption' || use.priceDateApplicability.status !== 'user-assumption'
        || use.locationApplicability.status !== 'user-assumption') return [variant, { status: 'abstained'         , amount: null, currency: null,
          assumedPacks: null, sourceReferenceId: use.sourceReference.id, reason: 'Explicit product, price-date, and location applicability declarations are required.' }];
      const packs = use.assumedPackCounts[variant];
      if (packs.status !== 'user-assumption') return [variant, { status: 'abstained'         , amount: null, currency: null, assumedPacks: null,
        sourceReferenceId: use.sourceReference.id, reason: packs.rationale || 'A positive user-assumed whole-pack count is required.' }];
      return [variant, { status: 'assumption-derived'         , amount: arithmetic.mul('163.20', packs.count), currency: 'USD'         ,
        assumedPacks: packs.count, sourceReferenceId: use.sourceReference.id,
        reason: 'Hypothetical procurement arithmetic only; the listing is mutable, nonbinding, and not validated for this route or feed grade.' }];
    }))                                                                                                                                         
                                                                                                                                                          })) : undefined;
  return { ...summary, ...(sourceEnergyEstimates ? { sourceEnergyEstimates: Object.freeze(sourceEnergyEstimates) } : {}),
    ...(sourcePackOutlays ? { sourcePackOutlays: Object.freeze(sourcePackOutlays) } : {}) };
}
