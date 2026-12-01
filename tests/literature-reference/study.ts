import type { StudyContext } from "@crystal/sdk";

/** Uses explicitly added unpriced literature scenarios, never tutorial prices. */
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("jarvis-curated@1");
  const description = await ctx.catalog.describe(catalog);
  for (const label of ["hp1", "hp2"]) {
    const found = await ctx.materials.search({ catalog, phaseIds: ["literature:ma14247674:phase:" + label + "-spinel"], subjectKinds: ["specimen"], evidencePolicy: "reviewed-source", unknown: "separate", limit: 10 });
    const properties = await ctx.properties.select({ catalog, subjects: found.matches, properties: [{ id: "density" }], evidencePolicy: "reviewed-source", unknown: "separate", limit: 10 });
    const scenario = await ctx.inputs.costScenario("literature-" + label);
    const planned = await ctx.synthesis.plan({ catalog, targets: found.matches, scenario, product: { form: "ceramic-body", acceptedMassKg: 1 }, limits: { maxSteps: 4, maxStates: 8, maxRoutesPerTarget: 1 } });
    const evaluated = await ctx.cost.evaluate({ routes: planned.routes, scenario, missingInputs: "separate" });
    const unsupported = await ctx.synthesis.plan({ catalog, targets: found.matches, scenario, product: { form: "single-crystal", acceptedMassKg: 1 }, limits: { maxSteps: 4, maxStates: 8, maxRoutesPerTarget: 1 } });
    await ctx.view.table({ id: label + "-outcomes", data: planned.targets });
    await ctx.output.table({ name: label + "-specimens", data: found.matches });
    await ctx.output.table({ name: label + "-density-observations", data: properties.unknown });
    await ctx.output.table({ name: label + "-route-outcomes", data: planned.targets });
    await ctx.output.table({ name: label + "-unsupported-targets", data: unsupported.targets });
    await ctx.output.json({ name: label + "-scope", value: { label, found: found.matches.count, unknownMaterials: found.unknown.count,
      selectedProperties: properties.selected.count, unknownProperties: properties.unknown.count, coverage: found.coverage,
      routeCompletion: planned.completion, routes: planned.routes.count, costEvaluations: evaluated.count, unsupportedRoutes: unsupported.routes.count,
      limitations: ["The 1 kg product is an explicit requested quantity, not reported experimental output or achieved scale.", "Reference scenario currency/date are explicit assumptions; prices, yields, purity and capacity remain unknown."] } });
  }
  await ctx.output.json({ name: "literature-reference-description", value: description });
}
