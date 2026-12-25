import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { queryRetainedElectronicCandidates, searchRetainedElectronicRows,
  type RetainedElectronicQuery, type RetainedElectronicSearch } from '../../../packages/data/src/retained-electronic-candidates.ts';
import { inspectRetainedStructure, openRetainedCatalogue } from './retained-structure-host.ts';

/** Runtime-selectable filename index over the exact retained catalogue. No files are opened. */
export async function inspectRetainedElectronicCandidates(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
  inspectJson(request, { maxBytes: 2048, maxDepth: 4, maxNodes: 16 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const input = request as Record<string, unknown>;
  let query: RetainedElectronicQuery | RetainedElectronicSearch;
  if (input.operation === 'browse' && Object.keys(input).join(',') === 'operation') query = { operation: 'browse' };
  else if (input.operation === 'lookup' && Object.keys(input).sort().join(',') === 'id,operation' && typeof input.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/.test(input.id))
    query = { operation: 'lookup', id: input.id };
  else if (input.operation === 'filter' && Object.keys(input).sort().join(',') === 'candidatesOnly,method,operation' && input.candidatesOnly === true && typeof input.method === 'string')
    query = { operation: 'filter', method: input.method, candidatesOnly: true };
  else if (input.operation === 'search' && Object.keys(input).sort().join(',') === 'availability,formula,operation,text' &&
      typeof input.text === 'string' && input.text.length <= 64 && typeof input.formula === 'string' && input.formula.length <= 64 &&
      (input.availability === 'all' || input.availability === 'listed' || input.availability === 'absent'))
    query = { operation: 'search', text: input.text, formula: input.formula, availability: input.availability };
  else throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const listing = await inspectRetainedStructure({ operation: 'list' }, signal);
  const rows = listing.structures.map(item => ({ structureId: item.structureId,
    id: item.structureId.split(':').at(-2)!, formula: item.formula, sites: item.sites }));
  if (query.operation === 'search') {
    const catalogue = await openRetainedCatalogue(signal);
    const elements = new Map<string, Set<string>>();
    for (const { structureId } of rows) {
      const sites = catalogue.get('structures', structureId).sites;
      elements.set(structureId, new Set(sites.flatMap(site => site.species.map(atom => atom.element.toUpperCase()))));
    }
    const selected = searchRetainedElectronicRows(rows, query, elements);
    const result = queryRetainedElectronicCandidates(selected, { operation: 'browse' });
    return Object.freeze({ schema: 'retained-electronic-search@1', ...result, catalogueSize: rows.length,
      scope: 'Retained metadata only. Coverage counts describe the filtered rows. Archives unopened.' });
  }
  const result = queryRetainedElectronicCandidates(rows, query);
  return Object.freeze({ schema: 'retained-electronic-candidate-lookup@1', ...result,
    scope: 'filename-and-same-record-reference metadata only; archive unopened; no model admitted' });
}
