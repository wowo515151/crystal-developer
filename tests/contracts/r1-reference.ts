import type { StudyContext } from "@crystal/sdk";

export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("tutorial-solid-state@1");
  const scenario = await ctx.inputs.costScenario("baseline");

  const found = await ctx.materials.search({
    catalog,
    properties: [{
      id: "zt",
      at: { temperatureK: 500 },
      minimum: 0.5
    }],
    evidencePolicy: "tutorial-records",
    unknown: "separate",
    limit: 100
  });

  const paths = await ctx.synthesis.plan({
    catalog,
    targets: found.matches,
    scenario,
    product: { form: "dense-polycrystalline-pellet", acceptedMassKg: 1 },
    limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 }
  });

  const evaluated = await ctx.cost.evaluate({
    routes: paths.routes,
    scenario,
    missingInputs: "separate"
  });

  const ranked = await ctx.rank.pareto({
    rows: evaluated,
    objectives: [
      { field: "cost.perKgAccepted", direction: "minimize" },
      { field: "properties.zt", direction: "maximize" }
    ],
    unknown: "separate"
  });

  await ctx.view.table({ id: "frontier", data: ranked.frontier });
  await ctx.view.scatter({
    id: "cost-performance",
    data: evaluated,
    x: "cost.perKgAccepted",
    y: "properties.zt",
    highlight: ranked.frontier
  });

  const page = await ctx.results.page(ranked.frontier, { offset: 0, limit: 1 });
  const first = page.rows[0];
  if (first) {
    if (first.structureId) {
      await ctx.view.crystal({
        id: "selected-crystal",
        structureId: first.structureId,
        repeat: [2, 2, 2],
        showUnitCell: true
      });
    }
    await ctx.view.routes({ id: "selected-route", routeId: first.routeId });
    await ctx.view.costs({ id: "selected-cost", evaluationId: first.id });
  }

  await ctx.output.table({ name: "evaluations", data: evaluated });
  await ctx.output.json({
    name: "study-summary",
    value: {
      materialCoverage: found.coverage,
      routeCompletion: paths.completion,
      routeStopReason: paths.stopReason,
      optimality: paths.optimality,
      frontierCount: ranked.frontier.count,
      unknownCount: ranked.unknown.count
    }
  });
}
