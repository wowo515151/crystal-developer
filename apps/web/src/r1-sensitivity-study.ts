/** Editable synthetic example. Loading this source does not run it. */
export const r1SensitivityStudy = `import type { StudyContext } from "@crystal/sdk";

export default async function main(ctx: StudyContext): Promise<void> {
  // Synthetic tutorial catalogue and product request; not a manufacturing study.
  // The named scenario is supplied by this run's approved input snapshot.
  const catalog = await ctx.catalog.open("tutorial-solid-state@1");
  // Choose a named scenario from this run's approved input snapshot.
  const scenario = await ctx.inputs.costScenario("baseline");
  const found = await ctx.materials.search({
    catalog,
    properties: [{ id: "zt", at: { temperatureK: 500 }, minimum: 0.5 }],
    evidencePolicy: "tutorial-records",
    unknown: "separate",
    limit: 2
  });
  const paths = await ctx.synthesis.plan({
    catalog,
    targets: found.matches,
    scenario,
    product: { form: "dense-polycrystalline-pellet", acceptedMassKg: 1 },
    limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 1 }
  });
  // Retain target outcomes even when no route can be evaluated.
  await ctx.view.table({ id: "route-outcomes", data: paths.targets });
  await ctx.output.table({ name: "route-outcomes", data: paths.targets });
  const routeDiagnostics = paths.diagnostics.map(d => ({
    code: d.code, severity: d.severity, message: d.message,
    path: d.path ?? null, evidenceIds: d.evidenceIds
  }));

  if (paths.routes.count === 0) {
    await ctx.output.json({ name: "sensitivity-scope", value: {
      studyKind: "synthetic-tutorial", catalogue: "tutorial-solid-state@1",
      status: "no-routes", scenarioId: scenario.id, scenarioHash: scenario.hash,
      targetOutcomesId: paths.targets.id, routeScope: paths.scope, routeDiagnostics,
      routeCompletion: paths.completion,
      routeStopReason: paths.stopReason, optimality: paths.optimality
    }});
    return;
  }

  // Recompute from the routes and scenario issued in this run. Named scenarios
  // use only their declared ranges; they are not confidence intervals.
  const sensitivity = await ctx.cost.sensitivity({
    routes: paths.routes, scenario, mode: "low-base-high", missingInputs: "separate"
  });
  await ctx.view.table({ id: "sensitivity", data: sensitivity.rows });
  await ctx.output.table({ name: "sensitivity-evaluations", data: sensitivity.rows });
  await ctx.output.json({ name: "sensitivity-scope", value: {
    studyKind: "synthetic-tutorial", catalogue: "tutorial-solid-state@1",
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    scenarioHash: scenario.hash, productSpecId: scenario.productSpecId,
    routeCollectionId: paths.routes.id, routeRunId: paths.routes.runId,
    routeCount: paths.routes.count, resultCollectionId: sensitivity.rows.id,
    targetOutcomesId: paths.targets.id, routeScope: paths.scope, routeDiagnostics,
    scenarioIds: sensitivity.scenarioIds, scope: sensitivity.scope,
    diagnostics: sensitivity.diagnostics.map(d => ({
      code: d.code, severity: d.severity, message: d.message,
      path: d.path ?? null, evidenceIds: d.evidenceIds
    })),
    routeCompletion: paths.completion, routeStopReason: paths.stopReason,
    optimality: paths.optimality
  }});
}
`;
