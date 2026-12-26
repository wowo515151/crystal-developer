import { chooseRetainedElectronicOutput } from '../../../packages/data/src/retained-electronic-chooser.ts';
import { inspectRetainedStructure, openRetainedCatalogue } from './retained-structure-host.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained electronic chooser unavailable'), { code }); };
export function validateRetainedElectronicChooserCatalogue(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !('pack' in value) || !value.pack || typeof value.pack !== 'object' || Array.isArray(value.pack) ||
      !('structures' in value) || !Array.isArray(value.structures)) fail('DATA_CORRUPT');
  return value as { pack: object; structures: readonly { structureId: string; formula: string; sites: number }[] };
}

export async function inspectRetainedElectronicChooser(request: unknown, signal?: AbortSignal) {
  return chooseRetainedElectronicOutput(request, async includeElements => {
    const listing = validateRetainedElectronicChooserCatalogue(await inspectRetainedStructure({ operation: 'list' }, signal));
    if (signal?.aborted) fail('CANCELLED');
    const rows = listing.structures.map(item => ({
      structureId: item.structureId, id: item.structureId.split(':').at(-2)!, formula: item.formula, sites: item.sites
    }));
    const elements = new Map<string, ReadonlySet<string>>();
    if (includeElements) {
      const catalogue = await openRetainedCatalogue(signal);
      if (signal?.aborted) fail('CANCELLED');
      for (const row of rows) {
        const sites = catalogue.get('structures', row.structureId).sites;
        elements.set(row.structureId, new Set(sites.flatMap(site => site.species.map(atom => atom.element.toUpperCase()))));
      }
    }
    return { rows, elements };
  }, signal);
}
