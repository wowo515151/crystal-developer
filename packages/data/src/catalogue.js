                                                                                                             
import { inspectJson } from '../../contracts/src/json.js';
import { normalizeComposition,                           } from '../../core/src/composition.js';
                                                                     
import { validatePhase, validateStructure, validateSpecimen, validateIdentityRecords,                         } from '../../core/src/structures.js';
import { validatePropertyRecord,                                              } from '../../core/src/properties.js';
import { canonicalPackJson, PackLoader,                                                                        } from './pack.js';
import { buildProducerIndex,                       } from '../../planner/src/index.js';
import { planRoutes,                     } from '../../planner/src/search.js';
import { evaluateMaterialFlow,                                                     } from '../../core/src/material-flow.js';
import { normalizeCostScenario,                   } from '../../economics/src/scenario.js';
                                                                          
import { reviewSolidStateRecipe,                                                  } from '../../../recipe-pipeline/semantic-review.js';
import { buildLiteratureDataset, readLiteratureReference,                                                           } from './literature-reference.js';
import adoptedLiteraturePin from '../../../literature-pipeline/adopted-pin.json' with { type: 'json' };
import { readReferenceExtensionIndex, referenceExtensionSourceId, resolveReferenceExtension,                                                              } from './reference-extension.js';

export class CatalogueError extends Error {
           code                                                                                                                                         ;
  constructor(code                        , message        ) { super(message); this.name = 'CatalogueError'; this.code = code; }
}
                                                                                                            
                                                                                                                                                         
export const catalogueBudget                  = Object.freeze({ maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 5000 });
                                                                           
                                                                                                  
                                                                                 
                                                         
                             
                                             
                                                      
                                                   
                                                                                       
                                                   
 
                                    
                                                                                                        
                                                                                                                                                                                                                           
                                                                                                                
                                                                               
 
                                                                                                                                        
                                                                                                      
                                                                                                                                        
                                                                                                                                                                                                        
                                                                                                                                     
                                                                                                                                                                               
                                                                                                         
                                                                                                                        
                                                                                                                                               
                                                                                                                                                                                                          
                                    
                                                                                                                     
                                                                                                                        
                                                                                                                                 
                                                                                               
                                                                               
 
                                  
                                                                                                       
                                                                                                         
                                                           
                                                                                                                       
 
                                                                                                                                                                    
                                                            
const states = new WeakMap                                    ();
const registries = new WeakMap                                                                                                                                 ();
const aliases = { 'tutorial-solid-state@1': { id: 'crystal:synthetic:curated-v1', content: 'synthetic' }, 'jarvis-curated@1': { id: 'crystal:real:curated-v1', content: 'real' } }         ;
const neededKinds                  = ['compositions', 'phases', 'structures', 'specimens', 'properties'];
                                                      
const loadedKinds               = [...neededKinds, 'recipes', 'index'];
export function immutableData   (value   )    { if (value && typeof value === 'object') { for (const child of Object.values(value)) immutableData(child); Object.freeze(value); } return value; }
const copied =    (value   )    => immutableData(JSON.parse(JSON.stringify(value))     );
function fail(code                        , message        )        { throw new CatalogueError(code, message); }
function readonlyTable   (table                )                         {
  const view                         = Object.freeze({ get size() { return table.size; }, get: (key        ) => table.get(key),
    has: (key        ) => table.has(key), keys: () => table.keys(), values: () => table.values(), entries: () => table.entries(),
    [Symbol.iterator]: () => table[Symbol.iterator](), forEach: (action                                                              , thisArg          ) => table.forEach((value, key) => action.call(thisArg, value, key, view)) });
  return view;
}
function exactKeys(value         , allowed                   , required                    = allowed)                          {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('DATA_CORRUPT', 'Native pack metadata object required');
  const record = value                           ;
  if (Object.keys(record).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(record, key))) fail('DATA_CORRUPT', 'Unknown/missing native pack metadata field');
  return record;
}
function contextFromWire(value             )                      {
  exactKeys(value, ['equipment', 'molarMasses', 'reactionRecords'], ['equipment', 'reactionRecords']);
  if (!Array.isArray(value.reactionRecords) || value.reactionRecords.length > 64) fail('DATA_CORRUPT', 'Bounded native reaction context required');
  const records = new Map                 ();
  for (const entry of value.reactionRecords) { if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || records.has(entry[0])) fail('DATA_CORRUPT', 'Unique native reaction context entries required'); records.set(entry[0], entry[1]); }
  return Object.freeze({ equipment: value.equipment, ...(value.molarMasses ? { molarMasses: value.molarMasses } : {}), reactionRecords: readonlyTable(records) });
}
function readRecipe(raw         , content                      , validators                     , services                   )                     {
  inspectJson(raw, { maxBytes: 2 * 1024 * 1024, maxNodes: 200000, maxArrayLength: 20000, maxDepth: 64 });
  const record = raw                           ;
  if (content === 'real') {
    if (record.kind === 'literature-reference-study') {
      const reference = readLiteratureReference(raw, adoptedLiteraturePin                        , validators, services.createArithmetic);
      return Object.freeze({ id: reference.record.id, kind: 'literature-reference-study', reference });
    }
    exactKeys(raw, ['id', 'schema', 'kind', 'content', 'projection', 'review', 'provenance', 'links', 'limitations']);
    if (record.kind !== 'source-recipe-metadata' || record.content !== 'real' || record.schema !== 1) fail('DATA_CORRUPT', 'Real recipes are quarantined source metadata only');
    const review = reviewSolidStateRecipe(record.projection, validators, services.createArithmetic, { sha256: '4be37c9ab9aa23d7ceaaec692e6900f391e628b175d56b89995fa501a5130ab0' });
    if (canonicalPackJson(review) !== canonicalPackJson(record.review) || canonicalPackJson(review.provenance) !== canonicalPackJson(record.provenance)
        || record.id !== review.id || review.planning !== 'quarantined' || review.phaseMatch !== 'unresolved') fail('DATA_CORRUPT', 'Source recipe review cannot claim planning/phase authority');
    const links = exactKeys(record.links, ['targetLabel', 'compositionIds', 'match', 'phaseMatch', 'plannerEligible']);
    if (links.match !== 'composition_only' || links.phaseMatch !== 'unresolved' || links.plannerEligible !== false || typeof links.targetLabel !== 'string' || !links.targetLabel.length || links.targetLabel.length > 256
        || !Array.isArray(links.compositionIds) || links.compositionIds.length > 2 || links.compositionIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id))) fail('DATA_CORRUPT', 'Only unresolved composition recipe links supported');
    return copied({ id: review.id, kind: 'source-recipe-metadata', source: { id: review.id, projection: record.projection                        , review,
      links: record.links                                } });
  }
  if (record.kind === 'synthetic-planning-fixture') {
    exactKeys(raw, ['id', 'kind', 'content', 'catalogue', 'request', 'context', 'expected', 'observedProducerSets', 'limitations']);
    if (record.content !== 'synthetic') fail('DATA_CORRUPT', 'Synthetic planning input must remain explicitly synthetic');
    const context = contextFromWire(record.context               );
    buildProducerIndex(record.catalogue, validators, services.createArithmetic, context);
    return copied({ id: record.id          , kind: 'synthetic-planning-fixture', catalogue: record.catalogue                    , request: record.request                  , context: record.context                });
  }
  exactKeys(raw, ['id', 'kind', 'content', 'specimenId', 'phaseId', 'grade', 'catalogue', 'request', 'context', 'recipeId', 'costScenario', 'costFlow', 'binding', 'expected', 'observed', 'limitations']);
  if (record.kind !== 'synthetic-reference-study' || record.content !== 'synthetic') fail('DATA_CORRUPT', 'Synthetic reference study required');
  for (const field of ['specimenId', 'phaseId', 'recipeId']) if (typeof record[field] !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(record[field]          )) fail('DATA_CORRUPT', 'Bounded reference study identities required');
  const createMoney = services.createMoney;
  if (!createMoney) fail('UNSUPPORTED_CAPABILITY', 'Native monetary validator required to open study inputs');
  const context = contextFromWire(record.context               );
  buildProducerIndex(record.catalogue, validators, services.createArithmetic, context);
  const costs = normalizeCostScenario(record.costScenario, validators, createMoney());
  const flow = record.costFlow                        ; evaluateMaterialFlow(flow, validators, services.createArithmetic(), context);
  const binding = exactKeys(record.binding, ['outputSpecimenId', 'processingHistoryIds', 'allowedProducerIds', 'stableCostOperationId', 'rule']);
  if (typeof binding.rule !== 'string' || !binding.rule.length || binding.rule.length > 2048) fail('DATA_CORRUPT', 'Bounded binding explanation required');
  if (binding.outputSpecimenId !== record.specimenId || !Array.isArray(binding.allowedProducerIds) || binding.allowedProducerIds.length !== 1
      || !Array.isArray(binding.processingHistoryIds) || binding.processingHistoryIds.length !== 1 || binding.processingHistoryIds[0] !== record.recipeId
      || (record.catalogue                    ).scope.allowedProducerIds.length !== 1 || (record.catalogue                    ).scope.allowedProducerIds[0] !== binding.allowedProducerIds[0]
      || flow.operations.length !== 1 || flow.operations[0].id !== binding.stableCostOperationId || flow.operations[0].recipe.id !== record.recipeId) fail('DATA_CORRUPT', 'Explicit specimen/history/producer/cost-flow binding failed');
  // Intentionally omit expected/observed/grade/status/oracle fields before native storage.
  return copied({ id: record.id          , kind: 'synthetic-reference-study', study: { id: record.id          , specimenId: record.specimenId          , phaseId: record.phaseId          ,
    recipeId: record.recipeId          , binding: record.binding                                , catalogue: record.catalogue                    ,
    request: record.request                  , context: record.context               , costScenario: costs, costFlow: flow } });
}
function readIndex(raw         , content                      )                       {
  inspectJson(raw, { maxBytes: 2 * 1024 * 1024, maxNodes: 200000, maxArrayLength: 20000 });
  const record = raw                           ;
  if (record.schema !== 1 || record.content !== content || typeof record.id !== 'string') fail('DATA_CORRUPT', 'Known immutable index metadata required');
  if (record.kind === 'source-reference-extension' && content === 'real') return readReferenceExtensionIndex(raw);
  if (record.kind === 'curated-coverage' && content === 'real') {
    exactKeys(raw, ['id', 'kind', 'content', 'schema', 'selection', 'records', 'recipeLinks', 'limitations']);
    if (!Array.isArray(record.recipeLinks) || record.recipeLinks.length > 28 || !Array.isArray(record.records) || record.records.length > 28 || !Array.isArray(record.selection) || record.selection.length !== 14) fail('DATA_CORRUPT', 'Bounded real coverage index required');
    for (const rawLink of record.recipeLinks) { const link = exactKeys(rawLink, ['recipeId', 'targetLabel', 'compositionIds', 'match', 'phaseMatch', 'plannerEligible']); if (link.match !== 'composition_only' || link.phaseMatch !== 'unresolved' || link.plannerEligible !== false) fail('DATA_CORRUPT', 'Index cannot upgrade recipe phase/planning authority'); }
    return copied({ id: record.id, kind: record.kind, content, schema: 1, selection: record.selection, records: record.records, recipeLinks: record.recipeLinks })                        ;
  }
  if (record.kind === 'synthetic-coverage' && content === 'synthetic') {
    exactKeys(raw, ['id', 'kind', 'content', 'schema', 'cases', 'limitations']);
    return copied({ id: record.id, kind: record.kind, content, schema: 1 });
  }
  exactKeys(raw, ['id', 'schema', 'kind', 'content', 'publicCatalogueAlias', 'costScenarioAlias', 'observations', 'expectedParetoSpecimenIds', 'nativeSpecimenRanking', 'limitations']);
  if (record.kind !== 'synthetic-reference-coverage' || content !== 'synthetic' || record.publicCatalogueAlias !== 'tutorial-solid-state@1' || record.costScenarioAlias !== 'baseline') fail('DATA_CORRUPT', 'Unapproved reference catalogue/scenario alias');
  return copied({ id: record.id          , kind: record.kind, content, schema: 1, publicCatalogueAlias: record.publicCatalogueAlias, costScenarioAlias: record.costScenarioAlias });
}
export function checkedBudget(input                  = catalogueBudget)                  {
  inspectJson(input); if (Object.keys(input).sort().join(',') !== 'maxBytes,maxMilliseconds,maxRecords,maxShards') fail('VALIDATION_FAILED', 'Exact catalogue budget fields required');
  for (const [key, ceiling] of [['maxRecords', 10000], ['maxShards', 128], ['maxBytes', 64 * 1024 * 1024], ['maxMilliseconds', 30000]]         ) if (!Number.isSafeInteger(input[key]) || input[key] < 1 || input[key] > ceiling) fail('RESOURCE_LIMIT', 'Catalogue budget outside profile');
  return copied(input);
}

/** Native configuration only. Queries receive an alias, never a URL, path or manifest hash. */
export class CatalogueRegistry {
  constructor(origin        , approved                                              , services                   , validators                     ,
    options                                                 = {}) {
    inspectJson(approved, { maxBytes: 8192 });
    inspectJson(options); if (Object.keys(options).some(key => key !== 'allowLoopbackTestOrigin') || options.allowLoopbackTestOrigin !== undefined && typeof options.allowLoopbackTestOrigin !== 'boolean') fail('VALIDATION_FAILED', 'Native origin options invalid');
    const site = new URL(origin), loopback = options.allowLoopbackTestOrigin === true && site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname);
    if (site.origin !== origin || site.protocol !== 'https:' && !loopback) fail('VALIDATION_FAILED', 'Native HTTPS same-origin base required');
    const pointers = new Map                             ();
    for (const [alias, value] of Object.entries(approved)) {
      if (!Object.hasOwn(aliases, alias)) fail('UNSUPPORTED_CAPABILITY', 'Unapproved catalogue alias');
      const known = alias                  , pointer = copied(value );
      const url = new URL(pointer.baseURL);
      if (url.origin !== origin || url.search || url.hash || url.username || url.password || !/^\/crystal-developer\/data-packs\/packs\/(?:real|synthetic)_v1-[a-f0-9]{64}\/$/.test(url.pathname)
          || pointer.id !== aliases[known].id || pointer.manifestPath !== 'manifest.json' || !/^[a-f0-9]{64}$/.test(pointer.manifestSHA256)) fail('VALIDATION_FAILED', 'Unapproved native catalogue pointer');
      pointers.set(known, pointer);
    }
    registries.set(this, { pointers, services: Object.freeze({ ...services, allowLoopbackTestOrigin: options.allowLoopbackTestOrigin === true }), validators: Object.freeze({ ...validators, elements: Object.freeze([...validators.elements]) }) }); Object.freeze(this);
  }
  open(alias                , options                                                     = {})                           { return NativeCatalogue.open(this, alias, options); }
}

export class NativeCatalogue {
          constructor(snapshot                   ) { states.set(this, snapshot); Object.freeze(this); }
  static async open(registry                   , alias                , options                                                     = {})                           {
    const native = registries.get(registry); if (!native) fail('VALIDATION_FAILED', 'Native registry required');
    const pointer = native.pointers.get(alias); if (!pointer) fail('COVERAGE_UNAVAILABLE', 'Named catalogue is not installed in this release');
    const budget = checkedBudget(options.budget), start = native.services.now();
    const tables = { compositions: new Map                     (), phases: new Map               (), structures: new Map                   (), specimens: new Map                  (), properties: new Map                        (),
      recipes: new Map                            (), index: new Map                              () };
    let recordCount = 0, bytes = 0, status                             = 'complete-needed-kinds';
    let approvedSources                          = [];
    let referenceExtension                                        ;
    const visited           = [], missing                                   = [];
    const stop = () => options.signal?.aborted ? 'cancelled' : native.services.now() - start > budget.maxMilliseconds ? 'limited' : null;
    const loader = new PackLoader({ ...native.services, validateRecord(kind, record, content, sourceIds) {
      if (content !== aliases[alias].content) fail('DATA_CORRUPT', 'Catalogue real/synthetic scope differs');
      if (!loadedKinds.includes(kind              )) fail('UNSUPPORTED_CAPABILITY', 'Pack kind outside native catalogue profile');
      if (recordCount >= budget.maxRecords) fail('RESOURCE_LIMIT', 'Catalogue record budget reached');
      if (kind === 'recipes' || kind === 'index') {
        const normalized = kind === 'recipes' ? readRecipe(record, content, native.validators, native.services) : readIndex(record, content);
        if (Object.values(tables).some(table => table.has(normalized.id))) fail('DATA_CORRUPT', 'Duplicate catalogue metadata identity');
        if (kind === 'recipes') tables.recipes.set(normalized.id, normalized                      ); else tables.index.set(normalized.id, normalized                        );
        if (kind === 'index' && normalized.kind === 'source-reference-extension') {
          if (![referenceExtensionSourceId, adoptedLiteraturePin.id].every(id => sourceIds.includes(id) && approvedSources.some(source => source.id === id)))
            fail('DATA_CORRUPT', 'Reference index must declare both its historical-property and HP literature source dependencies');
        }
        if (kind === 'recipes' && (normalized                      ).kind === 'source-recipe-metadata') {
          for (const source of ((normalized                                                                   ).source.review.provenance.sources)) {
            const approved = approvedSources.find(item => item.id === source.id);
            if (!sourceIds.includes(source.id) || !approved || source.snapshotHash !== approved.sha256 || source.snapshotVersion !== approved.version || source.license !== approved.license || source.url !== approved.url) fail('DATA_CORRUPT', 'Recipe source identity differs from manifest');
          }
        }
        if (kind === 'recipes' && (normalized                      ).kind === 'literature-reference-study') {
          for (const source of (normalized                                                                       ).reference.record.provenance.sources) {
            const approved = approvedSources.find(item => item.id === source.id);
            if (!sourceIds.includes(source.id) || !approved || source.snapshotHash !== approved.sha256 || source.snapshotVersion !== approved.version
              || source.license !== approved.license || source.url !== approved.url) fail('DATA_CORRUPT', 'Literature source identity differs from manifest');
          }
        }
        recordCount++; return;
      }
      let normalized                                                             ;
      if (kind === 'compositions') normalized = normalizeComposition(record, native.validators, native.services.createArithmetic());
      else if (kind === 'phases') normalized = copied(validatePhase(record, native.validators))         ;
      else if (kind === 'structures') normalized = copied(validateStructure(record, native.validators).structure)             ;
      else if (kind === 'specimens') normalized = copied(validateSpecimen(record, native.validators))            ;
      else normalized = validatePropertyRecord(record, native.validators);
      if ((normalized.provenance.origin === 'synthetic_fixture') !== (content === 'synthetic')) fail('DATA_CORRUPT', 'Scientific and synthetic records cannot mix');
      for (const source of normalized.provenance.sources) {
        const approved = approvedSources.find(value => value.id === source.id);
        if (!sourceIds.includes(source.id) || !approved || source.snapshotHash !== approved.sha256 || source.snapshotVersion !== approved.version
            || source.license !== approved.license || source.url !== approved.url) fail('DATA_CORRUPT', 'Record source rights/version/hash differ from verified manifest');
      }
      if (content === 'real' && !normalized.provenance.sources.length) fail('DATA_CORRUPT', 'Real scientific record requires a manifest-bound source');
      const table = tables[kind                 ]                                  ;
      if (Object.values(tables).some(other => other.has(normalized.id))) fail('DATA_CORRUPT', 'Duplicate catalogue record identity');
      table.set(normalized.id, copied(normalized)); recordCount++;
    } });
    if (options.signal?.aborted) fail('CANCELLED', 'Catalogue opening cancelled');
    const loaded = await loader.manifest(pointer, options.signal), manifest = loaded.value;
    approvedSources = manifest.sources;
    if (manifest.content !== aliases[alias].content) fail('DATA_CORRUPT', 'Catalogue content scope differs');
    for (const shard of manifest.shards.filter(shard => loadedKinds.includes(shard.kind              ))) {
      const stopped = stop(); if (stopped) { status = stopped; break; }
      if (visited.length >= budget.maxShards || bytes + shard.bytes > budget.maxBytes || recordCount + shard.records > budget.maxRecords) { status = 'limited'; break; }
      // Validate a shard transactionally: invalid later records must not leave a partial shard accepted.
      const before = Object.fromEntries(loadedKinds.map(kind => [kind, new Set(tables[kind].keys())]))                                   ;
      const oldCount = recordCount;
      try { await loader.shard(manifest, shard.id, options.signal); visited.push(shard.id); bytes += shard.bytes; }
      catch (error) {
        for (const kind of loadedKinds) for (const id of tables[kind].keys()) if (!before[kind].has(id)) tables[kind].delete(id);
        recordCount = oldCount; status = options.signal?.aborted ? 'cancelled' : 'partial';
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'DATA_CORRUPT';
        missing.push({ id: shard.id, reason: ['COVERAGE_UNAVAILABLE', 'DATA_CORRUPT', 'RESOURCE_LIMIT', 'CANCELLED', 'UNSUPPORTED_CAPABILITY'].includes(code) ? code : 'DATA_CORRUPT' });
        if (status === 'cancelled') break;
      }
      await native.services.yieldControl();
    }
    const finalStop = stop(); if (finalStop) status = finalStop;
    if (status === 'complete-needed-kinds') {
      try { validateIdentityRecords({ compositionIds: [...tables.compositions.keys()], phases: [...tables.phases.values()], structures: [...tables.structures.values()], specimens: [...tables.specimens.values()] }, native.validators); }
      catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'RESOURCE_LIMIT') fail('RESOURCE_LIMIT', 'Loaded graph exceeds native identity profile'); fail('DATA_CORRUPT', 'Complete catalogue identity graph failed native validation'); }
      for (const property of tables.properties.values()) {
        const subjects = property.subject.kind === 'phase' ? tables.phases : property.subject.kind === 'structure' ? tables.structures : tables.specimens;
        if (!subjects.has(property.subject.id)) fail('DATA_CORRUPT', 'Property subject missing from complete catalogue graph');
      }
      const baselineScenarios = new Set        ();
      for (const recipe of tables.recipes.values()) {
        if (recipe.kind === 'source-recipe-metadata') {
          for (const id of recipe.source.links.compositionIds) if (!tables.compositions.has(id)) fail('DATA_CORRUPT', 'Source recipe composition link is unresolved in loaded pack');
          continue;
        }
        if (recipe.kind === 'literature-reference-study') {
          const expected = buildLiteratureDataset(adoptedLiteraturePin                        , native.validators, native.services.createArithmetic);
          const reference = recipe.reference.record;
          for (const composition of expected.compositions) { const actual = tables.compositions.get(composition.id); if (!actual || canonicalPackJson(actual) !== canonicalPackJson(composition)) fail('DATA_CORRUPT', 'Literature nominal composition link differs from reviewed record'); }
          const phase = expected.phases.find(value => value.id === reference.phaseId), specimen = expected.specimens.find(value => value.id === reference.specimenId), property = expected.properties.find(value => value.id === reference.densityRecordId);
          const actualPhase = tables.phases.get(reference.phaseId), actualSpecimen = tables.specimens.get(reference.specimenId), actualProperty = tables.properties.get(reference.densityRecordId);
          if (!phase || !specimen || !property || !actualPhase || !actualSpecimen || !actualProperty || canonicalPackJson(actualPhase) !== canonicalPackJson(phase)
            || canonicalPackJson(actualSpecimen) !== canonicalPackJson(specimen)
            || canonicalPackJson(actualProperty) !== canonicalPackJson(property)) fail('DATA_CORRUPT', 'Literature phase/specimen/history/property links differ from reviewed records');
          continue;
        }
        const wire = recipe.kind === 'synthetic-reference-study' ? recipe.study : recipe;
        for (const species of wire.catalogue.species) {
          const composition = tables.compositions.get(species.composition.id), normalized = normalizeComposition(species.composition, native.validators, native.services.createArithmetic());
          if (!composition || canonicalPackJson(composition) !== canonicalPackJson(normalized) || species.phaseId !== undefined && tables.phases.get(species.phaseId)?.compositionId !== composition.id) fail('DATA_CORRUPT', 'Planning species must resolve to complete loaded composition/phase identities');
        }
        const context = contextFromWire(wire.context), index = buildProducerIndex(wire.catalogue, native.validators, native.services.createArithmetic, context);
        const planned = await planRoutes(index, wire.request, { context, createArithmetic: native.services.createArithmetic, digest: native.services.hashText,
          now: native.services.now, yieldControl: native.services.yieldControl, signal: options.signal });
        if (planned.outcomes.some(outcome => outcome.state === 'cancelled')) { status = 'cancelled'; break; }
        if (recipe.kind !== 'synthetic-reference-study') continue;
        const study = recipe.study, specimen = tables.specimens.get(study.specimenId), phase = tables.phases.get(study.phaseId), target = study.request.targets[0]?.spec;
        if (!specimen || !phase || specimen.phaseId !== phase.id || canonicalPackJson(specimen.processingHistoryIds) !== canonicalPackJson(study.binding.processingHistoryIds)
            || !target || target.target.compositionId !== phase.compositionId || target.target.phaseId !== phase.id || target.target.phaseMatchPolicy !== 'exact'
            || target.form.status !== 'known' || target.form.value !== specimen.form || target.grade.status !== 'known' || target.grade.value !== specimen.conditions.grade) fail('DATA_CORRUPT', 'Study specimen/phase/history/ProductSpec binding failed');
        baselineScenarios.add(canonicalPackJson(study.costScenario));
      }
      if (baselineScenarios.size > 1) fail('DATA_CORRUPT', 'One immutable tutorial baseline cannot vary by study');
      for (const index of tables.index.values()) if (index.kind === 'curated-coverage') {
        for (const raw of index.records ?? []) {
          const row = exactKeys(raw, ['sourceRecord', 'targetLabel', 'reducedCountKey', 'compositionId', 'phaseId', 'structureId', 'externalPhaseMatch', 'recipeMatch']);
          const phase = typeof row.phaseId === 'string' ? tables.phases.get(row.phaseId) : undefined;
          const structure = typeof row.structureId === 'string' ? tables.structures.get(row.structureId) : undefined;
          if (!phase || !structure || !tables.compositions.has(row.compositionId          ) || phase.compositionId !== row.compositionId || structure.phaseId !== phase.id || row.externalPhaseMatch !== 'unresolved') fail('DATA_CORRUPT', 'Index cannot invent material/phase relationships');
        }
        for (const raw of index.recipeLinks ?? []) {
          const link = raw                           , recipe = tables.recipes.get(link.recipeId          );
          if (!recipe || recipe.kind !== 'source-recipe-metadata' || canonicalPackJson(recipe.source.links.compositionIds) !== canonicalPackJson(link.compositionIds)) fail('DATA_CORRUPT', 'Index recipe link differs from re-reviewed metadata');
        }
      }
      const extensions = [...tables.index.values()].filter(index => index.kind === 'source-reference-extension');
      if (extensions.length > 1) fail('DATA_CORRUPT', 'One exact source reference extension index is supported');
      if (manifest.sources.some(source => source.id === referenceExtensionSourceId) && extensions.length !== 1)
        fail('DATA_CORRUPT', 'Historical source declaration requires its complete reviewed reference index');
      if (extensions.length) {
        const stopped = stop();
        if (stopped) status = stopped;
        else {
          const referenceAudit = native.services.referenceAudit;
          if (!referenceAudit) fail('UNSUPPORTED_CAPABILITY', 'Source reference audit requires reviewed native financial adapters');
          const resolved = await resolveReferenceExtension(extensions[0], tables, {
            contracts: native.validators, createArithmetic: native.services.createArithmetic,
            hashText: native.services.hashText, referenceAudit,
          });
          const afterAudit = stop();
          if (afterAudit) status = afterAudit;
          else referenceExtension = resolved;
        }
      }
    }
    const hash = await native.services.hashText(canonicalPackJson({ id: manifest.id, version: manifest.version, manifestSHA256: pointer.manifestSHA256 }));
    if (!/^[a-f0-9]{64}$/.test(hash)) fail('DATA_CORRUPT', 'Catalogue hash provider failed');
    const hashStop = stop(); if (hashStop) status = hashStop;
    const coverage                    = copied({ alias, packId: manifest.id, version: manifest.version, manifestSHA256: pointer.manifestSHA256,
      content: manifest.content, state: status, visitedShards: visited, missingShards: missing,
      unvisitedKinds: [...new Set(manifest.shards.filter(shard => !loadedKinds.includes(shard.kind              )).map(shard => shard.kind))],
      records: recordCount, bytes, scope: 'named-finite-pack', limitations: ['Only this named finite immutable snapshot; no universal material coverage.', 'Cooperative yielding is not Worker CPU isolation.'] });
    const readonlyTables                  = { compositions: readonlyTable(tables.compositions), phases: readonlyTable(tables.phases),
      structures: readonlyTable(tables.structures), specimens: readonlyTable(tables.specimens), properties: readonlyTable(tables.properties), recipes: readonlyTable(tables.recipes), index: readonlyTable(tables.index) };
    return new NativeCatalogue(Object.freeze({ hash, manifest, coverage, tables: Object.freeze(readonlyTables),
      ...(status === 'complete-needed-kinds' && referenceExtension ? { referenceExtension } : {}) }));
  }
  describe()                                                                                                                             
                                                                                                   {
    const data = catalogueSnapshot(this), references = data.coverage.state === 'complete-needed-kinds' ? this.referenceStudies().map(value => value.summary) : [];
    return copied({ hash: data.hash, manifest: data.manifest, coverage: data.coverage, ...(references.length ? { literatureReferences: references } : {}),
      ...(data.coverage.state === 'complete-needed-kinds' && data.referenceExtension ? data.referenceExtension : {}) });
  }
  /** Read-only references remain separate from executable studies and producers. */
  referenceStudies()                                       {
    const data = catalogueSnapshot(this);
    if (data.coverage.state !== 'complete-needed-kinds') fail('COVERAGE_UNAVAILABLE', 'Complete literature identity coverage required');
    return Object.freeze([...data.tables.recipes.values()].filter((record)                                                                                => record.kind === 'literature-reference-study')
      .map(value => Object.freeze({ ...value.reference, context: Object.freeze({ ...value.reference.context, reactionRecords: readonlyTable(new Map(value.reference.context.reactionRecords)) }) })));
  }
  studies()                               {
    const state = catalogueSnapshot(this);
    if (state.coverage.state !== 'complete-needed-kinds') fail('COVERAGE_UNAVAILABLE', 'Complete validated study/identity coverage required');
    return Object.freeze([...state.tables.recipes.values()].filter((record)                                                                               => record.kind === 'synthetic-reference-study')
      .map(record => Object.freeze({ ...record.study, context: contextFromWire(record.study.context) })));
  }
  sourceRecipes()                                { return Object.freeze([...catalogueSnapshot(this).tables.recipes.values()].filter((record)                                                                            => record.kind === 'source-recipe-metadata').map(record => record.source)); }
  indexes()                                  { return Object.freeze([...catalogueSnapshot(this).tables.index.values()]); }
  get(kind               , id        )                                                              {
    if (!neededKinds.includes(kind) || typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id)) fail('VALIDATION_FAILED', 'Bounded record kind/identity required');
    const data = catalogueSnapshot(this), value = data.tables[kind].get(id);
    if (!value) fail(data.coverage.state === 'complete-needed-kinds' ? 'NOT_FOUND' : 'COVERAGE_UNAVAILABLE', 'Record unavailable in named snapshot');
    return value;
  }
}
/** Native internal view; broker code must retain the class behind a run-owned handle. */
export function catalogueSnapshot(value                 )                    { const state = states.get(value); if (!state) fail('VALIDATION_FAILED', 'Verified native catalogue instance required'); return state; }
