import type { StudyContext } from "@crystal/sdk";

/** Source inspection only. Unknown evidence is retained, never promoted. */
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("jarvis-curated@1");
  const description = await ctx.catalog.describe(catalog);
  const structures = await ctx.materials.search({ catalog, subjectKinds: ["structure"], evidencePolicy: "reviewed-source", unknown: "separate", limit: 100 });
  const phases = await ctx.materials.search({ catalog, subjectKinds: ["phase"], evidencePolicy: "reviewed-source", unknown: "separate", limit: 100 });
  const gaps = await ctx.properties.select({ catalog, subjects: structures.unknown, properties: [{ id: "band_gap" }], evidencePolicy: "reviewed-source", unknown: "separate", limit: 100 });
  const propertyPage = await ctx.results.page(gaps.unknown, { offset: 0, limit: 100 });
  const firstPage = await ctx.results.page(structures.unknown, { offset: 0, limit: 1 });
  const first = firstPage.rows[0];
  if (first && typeof first.id === "string") await ctx.materials.get({ catalog, id: first.id });
  await ctx.view.table({ id: "real-structure-evidence", data: structures.unknown });
  await ctx.output.table({ name: "real-structures", data: structures.unknown });
  await ctx.output.table({ name: "real-phases", data: phases.unknown });
  await ctx.output.table({ name: "real-source-properties", data: gaps.unknown });
  await ctx.output.json({ name: "real-source-scope", value: {
    purpose: "Exact published first-principles source inspection. No experimental phase match, novel prediction or real manufacturing quote.",
    description, structureMatches: structures.matches.count, structureUnknown: structures.unknown.count,
    phaseMatches: phases.matches.count, phaseUnknown: phases.unknown.count,
    propertySelected: gaps.selected.count, propertyUnknown: gaps.unknown.count,
    materialCoverage: structures.coverage, phaseCoverage: phases.coverage, propertyCoverage: gaps.coverage,
    propertyDiagnostics: gaps.diagnostics, retainedPropertyRows: propertyPage.rows.length,
  } });
}
