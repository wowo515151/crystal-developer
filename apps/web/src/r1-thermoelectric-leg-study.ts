import type { StudyContext, SynthesisPlanThermoelectricLegArguments } from '@crystal/sdk';

// Editable tutorial study. Scientific and economic records come from the opened
// catalogue. A matching leg and accepted batch are not guaranteed.
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open('tutorial-solid-state@1');
  const scenario = await ctx.inputs.costScenario('baseline');
  const found = await ctx.materials.search({ catalog, properties: [{ id: 'zt', at: { temperatureK: 500 } }],
    evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 });
  const product = { form: 'ceramic-body' as const, intent: 'thermoelectric-leg' as const, acceptedMassKg: 1,
    conditions: { temperature: { value: 500, unit: 'K' as const }, pressure: { value: 100000, unit: 'Pa' as const } } };
  const request = { catalog, targets: found.matches, scenario, product,
    limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 } };
  const summaries: { kind: string; routes: number; evaluations: number; views: number }[] = [];
  for (const kind of ['leg', 'scaled', 'legacy'] as const) {
    const { intent: _intent, ...legacyProduct } = product;
    const routes = kind === 'legacy' ? await ctx.synthesis.plan({ ...request, product: legacyProduct })
      : await ctx.synthesis.planThermoelectricLeg({ ...request, product: { ...product, acceptedMassKg: kind === 'scaled' ? 2 : 1 } });
    const evaluated = await ctx.cost.evaluate({ routes: routes.routes, scenario, missingInputs: 'separate' });
    const page = await ctx.results.page(evaluated, { offset: 0, limit: 2 });
    let views = 0;
    for (const row of page.rows) {
      await ctx.view.routes({ id: `leg-route:${kind}:${views}`, routeId: row.routeId });
      await ctx.view.costs({ id: `leg-study:${kind}:${views}`, evaluationId: row.id });
      views++;
    }
    const targets = await ctx.results.page(routes.targets, { offset: 0, limit: 16 });
    await ctx.output.json({ name: `leg-outcomes-${kind}`, value: {
      completion: routes.completion, stopReason: routes.stopReason, optimality: routes.optimality,
      targetCount: routes.targets.count, outcomes: targets.rows.map(row => ({ state: row.state,
        diagnostics: row.diagnostics.slice(0, 8).map(item => ({ code: item.code, message: item.message })) }))
    } });
    summaries.push({ kind, routes: routes.routes.count, evaluations: evaluated.count, views });
  }
  let invalidCode = 'unexpected-success';
  try {
    const invalid = { ...request, product: { ...product, intent: 'generic-leg' } } as unknown as SynthesisPlanThermoelectricLegArguments[0];
    await ctx.synthesis.planThermoelectricLeg(invalid);
  } catch (error) {
    invalidCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'other';
  }
  await ctx.output.json({ name: 'leg-consumer-summary', value: { scope: 'fictional-native-leg', summaries, invalidCode } });
}
