import type { StudyContext, EvaluationRow, MaterialRow, RouteRow, CostRow, PropertyRow, TypedResultPage, TypedCollectionRef, CollectionRef, Coverage, JsonValue, Composition } from '@crystal/sdk';
export async function checkTypedPaging(ctx: StudyContext, evaluated: TypedCollectionRef<'evaluation'>, material: TypedCollectionRef<'material'>, routes: TypedCollectionRef<'route'>, costs: TypedCollectionRef<'cost'>, observations: TypedCollectionRef<'property'>, generic: CollectionRef): Promise<void> {
  const page: TypedResultPage<'evaluation'> = await ctx.results.page(evaluated, { offset: 0, limit: 1 });
  const first: EvaluationRow | undefined = page.rows[0];
  if (first) { const evaluationId: string = first.id, routeId: string = first.routeId; const structureId: string | undefined = first.structureId; void evaluationId; void routeId; void structureId;
    const proofCalls: number = first.cost.proof.actualFlowEvaluations; const sourceFlowHash: string = first.cost.proof.sourceFlowHash; void proofCalls; void sourceFlowHash;
    const provenance = first.provenance, financialCompleteness = first.cost.completeness, balance = first.flowChecks.balance.status; void provenance; void financialCompleteness; void balance;
    if (first.cost.perKgAccepted.status === 'known') { const money: string = first.cost.perKgAccepted.value; void money;
      // @ts-expect-error Financial outputs are decimal strings, never implicit binary money.
      const moneyNumber: number = first.cost.perKgAccepted.value; void moneyNumber;
    }
    // @ts-expect-error Concrete evaluation rows do not gain arbitrary scientific fields.
    const invented: string = first.inventedScientificCertificate; void invented;
  }
  const materialRow: MaterialRow | undefined = (await ctx.results.page(material, { offset: 0, limit: 1 })).rows[0];
  const routeRow: RouteRow | undefined = (await ctx.results.page(routes, { offset: 0, limit: 1 })).rows[0];
  const costRow: CostRow | undefined = (await ctx.results.page(costs, { offset: 0, limit: 1 })).rows[0];
  const propertyRow: PropertyRow | undefined = (await ctx.results.page(observations, { offset: 0, limit: 1 })).rows[0];
  void materialRow; void routeRow; void costRow; void propertyRow;
  const genericPage = await ctx.results.page(generic, { offset: 0, limit: 1 });
  if (genericPage.rows[0]) {
    // @ts-expect-error Generic or projected JSON rows cannot claim typed route identity.
    const unsafeRouteId: string = genericPage.rows[0].routeId; void unsafeRouteId;
  }
  const projected = await ctx.results.select({ data: evaluated, fields: ['id'], filters: [], unknown: 'separate', limit: 1 });
  const projectedPage = await ctx.results.page(projected.matches, { offset: 0, limit: 1 });
  if (projectedPage.rows[0]) {
    // @ts-expect-error Projection does not preserve full required evaluation fields.
    const projectedRoute: string = projectedPage.rows[0].routeId; void projectedRoute;
  }
  // @ts-expect-error A material collection is not an evaluated route collection.
  await ctx.rank.pareto({ rows: material, objectives: [{ field: 'properties.zt', direction: 'maximize' }], unknown: 'separate' });
  // @ts-expect-error R2 prediction remains an unavailable never-argument contract.
  await ctx.properties.predict({ model: 'invented-model', candidates: material });
}

// Generated interface-backed DTOs remain structural JSON without an unsafe index signature.
export function coverageIsJson(coverage: Coverage): JsonValue { return coverage; }
export function compositionRetainsNonemptyTuple(composition: Composition): unknown {
  const first = <T extends readonly [unknown, ...unknown[]]>(items: T): T[0] => items[0];
  return first(composition.elements);
}
// @ts-expect-error Native objects/functions remain outside serialized JSON data.
const nativeMapIsNotJson: JsonValue = new Map<string, string>();
void nativeMapIsNotJson;
