const FORMULA_KEYS = Object.freeze(['formula', 'chemicalFormula', 'molecularFormula', 'reducedFormula', 'chemicalFormulaReduced']);

export function recordFormula(metadata) {
  if (!metadata || typeof metadata !== 'object') return '';
  for (const key of FORMULA_KEYS) {
    const value = metadata[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function sourceIdentity(record) {
  const source = record?.source;
  if (typeof source === 'string') return source;
  if (typeof source?.id === 'string') return source.id;
  return typeof record?.sourceId === 'string' ? record.sourceId : '';
}

export function inheritBoundSearchFormula(loaded, summary) {
  const loadedId = String(loaded?.id ?? '');
  const summaryId = String(summary?.id ?? '');
  const loadedSource = sourceIdentity(loaded);
  const summarySource = sourceIdentity(summary);
  if (!loadedId || loadedId !== summaryId || !loadedSource || loadedSource !== summarySource) return loaded;

  const metadata = loaded?.metadata && typeof loaded.metadata === 'object' ? loaded.metadata : {};
  if (recordFormula(metadata)) return loaded;
  const formula = recordFormula(summary?.metadata);
  if (!formula) return loaded;
  return { ...loaded, metadata: { ...metadata, formula } };
}
