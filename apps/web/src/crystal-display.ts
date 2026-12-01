import type { Vec3 } from '../../../packages/contracts/generated/dtos.js';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { diagonalSupercell, fractionalToCartesian, requireOrderedStructure, type StructureContracts, type SupercellStep } from '../../../packages/core/src/structures.ts';

export const maximumDisplaySites = 5000;
export interface CrystalDisplay {
  readonly originalId: string;
  readonly displayId: string;
  readonly repeat: Readonly<Vec3>;
  readonly derived: boolean;
  readonly points: readonly { readonly id: string; readonly parentSiteId: string; readonly element: string; readonly cartesian: Readonly<Vec3> }[];
  readonly corners: readonly Readonly<Vec3>[];
  readonly history: readonly SupercellStep[];
}
export class CrystalDisplayError extends Error {
  constructor(readonly code: 'DISPLAY_SITE_LIMIT' | 'DISPLAY_REPEAT_INVALID') { super(code); this.name = 'CrystalDisplayError'; }
}

/** Bounded presentation projection. It never persists a new record or issues a handle. */
export function prepareCrystalDisplay(value: unknown, repeatInput: Readonly<Vec3>, displayId: string, contracts: StructureContracts): CrystalDisplay {
  inspectJson(repeatInput, { maxBytes: 256, maxDepth: 1, maxArrayLength: 3 });
  if (!Array.isArray(repeatInput) || repeatInput.length !== 3 || !repeatInput.every(value => Number.isSafeInteger(value) && value >= 1 && value <= 10)) throw new CrystalDisplayError('DISPLAY_REPEAT_INVALID');
  const original = requireOrderedStructure(value, contracts);
  const count = original.sites.length * repeatInput[0] * repeatInput[1] * repeatInput[2];
  if (!Number.isSafeInteger(count) || count > maximumDisplaySites) throw new CrystalDisplayError('DISPLAY_SITE_LIMIT');
  const repeat = Object.freeze([...repeatInput]) as Readonly<Vec3>;
  const derived = repeat.some(value => value !== 1);
  const transformed = derived ? diagonalSupercell(original, repeat, { id: displayId, siteIdPrefix: displayId }, contracts) : undefined;
  const structure = transformed?.structure ?? original;
  const history = transformed?.history ?? [];
  const lineage = new Map(history.at(-1)?.siteImages.map(image => [image.siteId, image.parentSiteId]) ?? []);
  const points = structure.sites.map(site => Object.freeze({ id: site.id, parentSiteId: lineage.get(site.id) ?? site.id,
    element: site.species[0].element, cartesian: fractionalToCartesian(structure.lattice, site.fractional) }));
  const corners = Array.from({ length: 8 }, (_, corner) => fractionalToCartesian(structure.lattice,
    [corner & 1 ? 1 : 0, corner & 2 ? 1 : 0, corner & 4 ? 1 : 0]));
  return Object.freeze({ originalId: original.id, displayId: structure.id, repeat, derived,
    points: Object.freeze(points), corners: Object.freeze(corners), history });
}
