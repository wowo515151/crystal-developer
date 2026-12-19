import type { StudyContext } from '@crystal/sdk';

type Selectors = {
  projectId: string;
  expectedRevision: number;
  measurementBindingSHA256: string;
  referenceBindingSHA256: string;
};

/** Compare saved synthetic fixture rows with exact NIST certificate knots. */
export default async function main(ctx: StudyContext): Promise<void> {
  // The native SDK bootstrap supplies the captured inputsSnapshot.
  const inputs = (ctx as StudyContext & { readonly inputsSnapshot: { readonly nistComparison: Selectors } }).inputsSnapshot;
  const selectors = inputs.nistComparison;
  const rows: Record<string, any>[] = [];
  let summary: Record<string, any> | null = null;
  for (let offset = 0; offset < 32; offset += 20) {
    const page = await ctx.studies.compareNistSeebeck({ ...selectors, offset, limit: 20 }) as Record<string, any>;
    const { points, ...metadata } = page;
    if (page.total !== 32 || !Array.isArray(points) || points.length !== Math.min(20, 32 - offset)
      || page.projectId !== selectors.projectId || page.projectRevision !== selectors.expectedRevision
      || page.measurementBindingSHA256 !== selectors.measurementBindingSHA256
      || page.referenceBindingSHA256 !== selectors.referenceBindingSHA256) throw new Error('Unexpected comparison binding or page.');
    if (summary && (summary.maeVPerK !== page.maeVPerK || summary.rmseVPerK !== page.rmseVPerK))
      throw new Error('Comparison changed between pages.');
    summary = metadata;
    for (const point of points) rows.push({ ...point, projectId: selectors.projectId,
      measurementBindingSHA256: selectors.measurementBindingSHA256, referenceBindingSHA256: selectors.referenceBindingSHA256,
      method: page.method, scope: page.scope, unit: page.unit });
  }
  await ctx.output.table({ name: 'nist-exact-knot-residuals', data: { rows } });
  await ctx.output.json({ name: 'nist-comparison-summary', value: {
    ...summary, scope: 'numerical-comparison-only', origin: 'synthetic-fixture',
    limitation: 'No calibration verdict, significance, physical identity or interpolation is established.'
  } });
}
