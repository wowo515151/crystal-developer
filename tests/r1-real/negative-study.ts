import type { StudyContext } from "@crystal/sdk";

function errorCode(error: unknown): string {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "UNCLASSIFIED";
}
/** Real-only missing/context/limit outcomes; no synthetic scenario is opened. */
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("jarvis-curated@1");
  const limited = await ctx.materials.search({ catalog, subjectKinds: ["structure"], evidencePolicy: "reviewed-source", unknown: "separate", limit: 1 });
  const zt = await ctx.materials.search({ catalog, subjectKinds: ["structure"], properties: [{ id: "zt", at: { temperatureK: 500 }, minimum: 0.5 }], evidencePolicy: "reviewed-source", unknown: "separate", limit: 100 });
  const optical = await ctx.materials.search({ catalog, subjectKinds: ["structure"], properties: [{ id: "optical_absorption_coefficient", at: { temperatureK: 300 } }], evidencePolicy: "reviewed-source", unknown: "separate", limit: 100 });
  const hotGap = await ctx.materials.search({ catalog, subjectKinds: ["structure"], properties: [{ id: "band_gap", at: { temperatureK: 500 } }], evidencePolicy: "reviewed-source", unknown: "separate", limit: 100 });
  const selectedZT = await ctx.properties.select({ catalog, subjects: zt.unknown, properties: [{ id: "zt", at: { temperatureK: 500 } }], evidencePolicy: "reviewed-source", unknown: "separate", limit: 100 });
  let scenarioCode = "NOT_ATTEMPTED", unsupportedCode = "NOT_ATTEMPTED";
  try { await ctx.inputs.costScenario("baseline"); scenarioCode = "UNEXPECTED_SCENARIO"; }
  catch (error) { scenarioCode = errorCode(error); }
  // An intentional static assertion does not grant runtime capability. The
  // actual generated bridge schema must reject this unsupported property ID.
  try {
    await ctx.materials.search({ catalog, properties: [{ id: "photovoltaic_efficiency" as "zt" }], evidencePolicy: "reviewed-source", unknown: "separate", limit: 1 });
    unsupportedCode = "UNEXPECTED_SUPPORTED_PROPERTY";
  } catch (error) { unsupportedCode = errorCode(error); }
  await ctx.output.table({ name: "real-zt-unknown", data: zt.unknown });
  await ctx.output.json({ name: "real-negative-outcomes", value: {
    purpose: "Unsupported and missing real evidence; these outcomes are not zero cost, zero performance or universal impossibility.",
    limitedMatches: limited.matches.count, limitedUnknown: limited.unknown.count, limitedCoverage: limited.coverage,
    ztMatches: zt.matches.count, ztUnknown: zt.unknown.count, ztCoverage: zt.coverage,
    opticalMatches: optical.matches.count, opticalUnknown: optical.unknown.count, opticalCoverage: optical.coverage,
    hotGapMatches: hotGap.matches.count, hotGapUnknown: hotGap.unknown.count, hotGapCoverage: hotGap.coverage,
    selectedZT: selectedZT.selected.count, retainedZT: selectedZT.unknown.count, ztDiagnostics: selectedZT.diagnostics,
    scenarioCode, unsupportedCode,
    routeAssessment: "Unavailable: no phase/specimen/history-bound executable real recipe or ProductSpec exists in this named snapshot.",
    costAssessment: "Unavailable: no admitted real route or accepted product quantity exists. Synthetic prices are not borrowed.",
  } });
}
