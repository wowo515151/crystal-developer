// Independent geometry fixture only. No property/phase transfer from the synthetic specimens.
export default async function main(ctx: StudyContext): Promise<void> {
  await originalMain(ctx);
  const real = await ctx.catalog.open("jarvis-curated@1");
  const structureId = __VERIFIED_REAL_STRUCTURE_ID__;
  const record = await ctx.materials.get({ catalog: real, id: structureId });
  if (record.kind !== "structure-summary" || record.id !== structureId) {
    throw new Error("The exact reviewed real structure was not returned");
  }
  await ctx.view.crystal({
    id: "independent-real-crystal",
    structureId: record.id,
    repeat: [1, 1, 1],
    showUnitCell: true
  });
}
