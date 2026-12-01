import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const rational = value => {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,39}(?:\/[1-9][0-9]{0,39})?$/.test(value)) return null;
  const [n, d = '1'] = value.split('/'); return [BigInt(n), BigInt(d)];
};
/** Explicit source stoichiometry only. Labels/provider polymorph lookups never establish a phase join. */
export function exactTargetMatches(target, expected) {
  if (!target || !Array.isArray(target.composition) || target.composition.length !== 1 || target.oxygenDeficiency !== false
      || !Array.isArray(target.amountVariables) || target.amountVariables.length || !Array.isArray(target.elementVariables) || target.elementVariables.length
      || !target.additives || target.additives.status !== 'source-labels' || !Array.isArray(target.additives.values)
      || target.additives.values.length || target.additives.omitted !== 0) return false;
  const part = target.composition[0];
  if (part.unknownElementKeys !== 0 || part.amount?.status !== 'exact-nominal' || !rational(part.amount.value) || !Array.isArray(part.elements)) return false;
  const entries = part.elements.map(entry => ({ element: entry.element, amount: entry.amount?.status === 'exact-nominal' ? rational(entry.amount.value) : null }));
  if (entries.some(entry => !entry.amount) || new Set(entries.map(entry => entry.element)).size !== entries.length
      || entries.length !== Object.keys(expected).length || entries.some(entry => !Object.hasOwn(expected, entry.element))) return false;
  const first = entries[0];
  return entries.every(entry => entry.amount[0] * first.amount[1] * BigInt(expected[first.element]) === first.amount[0] * entry.amount[1] * BigInt(expected[entry.element]));
}

export async function selectRecipeMetadata(policy, selectedStructures, api) {
  assert.equal(policy.maximumRecipes, 28);
  const filename = 'recipe-evidence/normalized-source-metadata.jsonl';
  const pin = JSON.parse(readFileSync('recipe-pipeline/reviewed-pins.json', 'utf8'));
  const normalized = JSON.parse(readFileSync('recipe-evidence/report.json', 'utf8'));
  const audited = JSON.parse(readFileSync('recipe-check-evidence/report.json', 'utf8'));
  for (const report of [normalized, audited]) for (const [key, env] of [['sourceRepository', 'GITHUB_REPOSITORY'], ['sourceCommit', 'GITHUB_SHA'], ['sourceRef', 'GITHUB_REF'], ['workflowRunId', 'GITHUB_RUN_ID'], ['workflowRunAttempt', 'GITHUB_RUN_ATTEMPT']]) assert.equal(report[key], process.env[env]);
  assert.equal(pin.source.sha256, '4be37c9ab9aa23d7ceaaec692e6900f391e628b175d56b89995fa501a5130ab0');
  assert.equal(normalized.state, 'normalized-source-metadata-only'); assert.equal(audited.state, 'succeeded');
  assert.equal(audited.actualSource.sha256, pin.source.sha256); assert.equal(normalized.acquisition.sha256, pin.source.sha256);
  assert.equal(audited.actualSource.counts.executablePlannerInputs, 0); assert.equal(audited.actualSource.counts.nativeReviewed, 19488);
  assert.equal(audited.actualSource.normalizedSHA256, normalized.normalization.normalizedSHA256);
  const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 256 * 1024 * 1024);
  assert.equal(realpathSync(filename), path.resolve(filename));
  const { reviewSolidStateRecipe } = await import('../recipe-pipeline/semantic-review.ts');
  const { parseFormula } = await import('../packages/core/src/formula.ts');
  const slots = policy.targets.map(target => ({ target, records: [], exactCandidates: 0, rejectedNativeOrSize: 0 }));
  const hash = createHash('sha256'); let bytes = 0, lines = 0, lastOrdinal = -1, pending = [], pendingBytes = 0;
  const inspect = line => {
    assert.ok(line.length > 0 && line.length <= 1024 * 1024); lines++; assert.ok(lines <= 100000);
    const projection = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line));
    api.inspectJson(projection, { maxBytes: 1024 * 1024, maxDepth: 40, maxNodes: 50000, maxArrayLength: 2048 });
    assert.ok(Number.isSafeInteger(projection.sourceOrdinal) && projection.sourceOrdinal > lastOrdinal); lastOrdinal = projection.sourceOrdinal;
    for (const slot of slots) {
      if (!exactTargetMatches(projection.target, slot.target.elements)) continue;
      slot.exactCandidates++;
      if (slot.records.length >= 2) continue;
      try {
        const parsed = parseFormula(projection.target.formula, api.validators.elements, api.arithmetic());
        const check = { ...projection.target, composition: [{ ...projection.target.composition[0],
          elements: parsed.elements.map(entry => ({ element: entry.element, amount: { status: 'exact-nominal', value: entry.amount } })) }] };
        if (!exactTargetMatches(check, slot.target.elements)) { slot.rejectedNativeOrSize++; continue; }
      } catch { slot.rejectedNativeOrSize++; continue; }
      const review = reviewSolidStateRecipe(projection, api.validators, api.arithmetic, { sha256: pin.source.sha256 });
      if (review.elementBalance !== 'nominal-conserved') { slot.rejectedNativeOrSize++; continue; }
      assert.equal(review.planning, 'quarantined'); assert.equal(review.phaseMatch, 'unresolved');
      const compositionIds = selectedStructures.index[0].records.filter(row => row.targetLabel === slot.target.label).map(row => row.compositionId);
      const record = { id: projection.id, schema: 1, kind: 'source-recipe-metadata', content: 'real', projection, review,
        provenance: review.provenance, links: { targetLabel: slot.target.label, compositionIds, match: 'composition_only', phaseMatch: 'unresolved', plannerEligible: false },
        limitations: ['Normalized text-mined source metadata only; no experimental phase identity, operation chronology, known net charge or executable route export.'] };
      try { api.canonicalPackJson(record); } catch { slot.rejectedNativeOrSize++; continue; }
      slot.records.push(record);
    }
  };
  for await (const chunk of createReadStream(filename, { highWaterMark: 65536 })) {
    bytes += chunk.length; assert.ok(bytes <= 256 * 1024 * 1024); hash.update(chunk);
    let start = 0;
    for (;;) { const end = chunk.indexOf(10, start); if (end < 0) break; const tail = chunk.subarray(start, end);
      assert.ok(pendingBytes + tail.length <= 1024 * 1024); inspect(pending.length ? Buffer.concat([...pending, tail], pendingBytes + tail.length) : tail);
      pending = []; pendingBytes = 0; start = end + 1; }
    if (start < chunk.length) { pending.push(chunk.subarray(start)); pendingBytes += chunk.length - start; assert.ok(pendingBytes <= 1024 * 1024); }
  }
  assert.equal(pendingBytes, 0); assert.equal(lines, audited.actualSource.counts.nativeReviewed); const actualHash = hash.digest('hex'); assert.equal(actualHash, audited.actualSource.normalizedSHA256);
  const recipes = slots.flatMap(slot => slot.records); assert.ok(recipes.length > 0 && recipes.length <= 28);
  const publisher = { id: pin.source.id, version: 'figshare-v3', sha256: pin.source.sha256, url: pin.source.metadataURL,
    license: pin.source.license, licenseURL: pin.source.licenseURL, attribution: 'Kononova et al.2019, DOI10.6084/m9.figshare.9722159.v3; normalized text-mined metadata; original paper DOI retained per record; no source paragraphs' };
  const perRecordSources = recipes.flatMap(record => record.provenance.sources).map(source => ({ id: source.id, version: source.snapshotVersion, sha256: source.snapshotHash,
    url: source.url, license: source.license, licenseURL: pin.source.licenseURL, attribution: 'Text-mined recipe metadata; ' + source.originalRecord }));
  return { recipes, sources: [publisher, ...perRecordSources], coverage: slots.map(slot => ({ targetLabel: slot.target.label, exactCandidates: slot.exactCandidates,
    selected: slot.records.map(record => record.id), rejectedNativeOrSize: slot.rejectedNativeOrSize, status: slot.records.length ? 'composition-only-quarantined' : 'missing-under-reviewed-selection' })),
    audit: { sourceSHA256: pin.source.sha256, normalizedJSONLSHA256: actualHash, sourceRecords: lines, selected: recipes.length, executablePlannerInputs: 0 } };
}
