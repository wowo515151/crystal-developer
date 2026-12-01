import type { StudyContext } from "@crystal/sdk";

/** Native SDK candidate study; historical raw data is deliberately exported as JSON. */
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("jarvis-curated@1");
  const description = await ctx.catalog.describe(catalog);
  const scenario = await ctx.inputs.costScenario("hp1-unpriced");
  const found = await ctx.materials.search({
    catalog,
    phaseIds: ["reference:nbs1967:phase:aggregate-alpha-alumina"],
    subjectKinds: ["phase"],
    properties: [{ id: "melting_temperature", minimum: 2000 }],
    evidencePolicy: "reviewed-source",
    unknown: "separate",
    limit: 10,
  });
  const properties = await ctx.properties.select({
    catalog,
    subjects: found.unknown,
    properties: [{ id: "melting_temperature" }],
    evidencePolicy: "reviewed-source",
    unknown: "separate",
    limit: 10,
  });
  const subjects = await ctx.results.page(found.unknown, { offset: 0, limit: 10 });
  await ctx.output.json({ name: "reference-description", value: description });
  await ctx.output.table({ name: "reference-unknown-subjects", data: found.unknown });
  await ctx.output.table({ name: "reference-typed-selected", data: properties.selected });
  await ctx.output.table({ name: "reference-typed-unknown", data: properties.unknown });
  const view = await ctx.view.table({ id: "reference-historical-subjects", data: found.unknown });
  await ctx.output.json({
    name: "reference-selection",
    value: {
      catalog,
      scenario,
      matchedMaterials: found.matches.count,
      unknownMaterials: found.unknown.count,
      subjectIds: subjects.rows.map(row => row.id),
      materialCoverage: found.coverage,
      selectedProperties: properties.selected.count,
      unknownTypedProperties: properties.unknown.count,
      propertyCoverage: properties.coverage,
      diagnostics: properties.diagnostics,
      view,
      limits: [
        "A raw historical observation is not a modern-K selected scalar.",
        "An omitted unsupported typed row is diagnosed; it is not evidence of a missing source observation.",
        "The unpriced input scenario is separate from the illustrative nominal audit described by the native catalogue.",
      ],
    },
  });
}
