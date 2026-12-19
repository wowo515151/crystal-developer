import type { StudyContext } from '@crystal/sdk';

/** Compare saved synthetic fixture rows with exact NIST certificate knots. */
export default async function main(ctx: StudyContext): Promise<void> {
  const selection = ctx.inputsSnapshot.nistComparison;
  if (!selection || typeof selection !== 'object' || !('projectId' in selection) || typeof selection.projectId !== 'string'
    || !('expectedRevision' in selection) || typeof selection.expectedRevision !== 'number'
    || !('measurementBindingSHA256' in selection) || typeof selection.measurementBindingSHA256 !== 'string'
    || !('referenceBindingSHA256' in selection) || typeof selection.referenceBindingSHA256 !== 'string') throw new Error('Invalid NIST comparison selectors.');
  const selectors = { projectId: selection.projectId, expectedRevision: selection.expectedRevision,
    measurementBindingSHA256: selection.measurementBindingSHA256, referenceBindingSHA256: selection.referenceBindingSHA256 };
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
