import type { Provenance, Structure } from '../../../packages/contracts/generated/dtos.js';

export const tutorialProvenance: Provenance = {
  origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
  sources: [], methodId: 'tutorial:two-site-cell', methodVersion: '1.0.0', inputIds: [],
  limitations: ['Hand-authored integration example, not an experimental material record.',
    'No stability, property, synthesis or cost evidence is supplied.'],
};
export const tutorialStructure: Structure = {
  id: 'tutorial:two-site-cell:v1', kind: 'structure', phaseId: 'tutorial:synthetic-phase:v1',
  lattice: { vectors: [[4.1, 0, 0], [0, 4.1, 0], [0, 0, 4.1]], unit: 'angstrom', convention: 'row_vectors' },
  sites: [
    { id: 'site:1', fractional: [0, 0, 0], species: [{ element: 'Cs', occupancy: 1 }] },
    { id: 'site:2', fractional: [0.5, 0.5, 0.5], species: [{ element: 'Cl', occupancy: 1 }] },
  ],
  periodic: [true, true, true], symmetry: { convention: 'explicitly-expanded-cell', expansion: 'none' },
  provenance: tutorialProvenance,
};
export const tutorialStudy = `import type { StudyContext } from "@crystal/sdk";

export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("tutorial:two-site-cell:v1");
  const cell = await ctx.materials.get({ id: "tutorial:two-site-cell:v1", catalog });
  if (cell.kind !== "structure-summary") throw new Error("Expected a structure");

  const rows = [{
    label: "Synthetic two-site cubic cell",
    sites: cell.siteCount,
    a: cell.lattice.vectors[0][0],
    origin: cell.provenance.origin
  }];
  await ctx.view.table({ id: "view:cell-table", data: { rows, columns: [
    { field: "label", label: "Example" },
    { field: "sites", label: "Sites" },
    { field: "a", label: "a", unit: "angstrom" },
    { field: "origin", label: "Evidence origin" }
  ] } });
  await ctx.view.crystal({ id: "view:cell-crystal", structureId: cell.id, showUnitCell: true });
  await ctx.output.json({ name: "cell-summary.json", value: rows });
}
`;
