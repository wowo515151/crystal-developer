/** Keep structure-specific actions available only for an exact current choice. */
export function syncRetainedSelectionActions({ structureId, choices, inspectCell, inspectEligibility }) {
  const selected = typeof structureId === 'string' && structureId.length > 0
    ? choices.find(choice => choice.structureId === structureId) ?? null : null;
  inspectCell.disabled = !selected;
  inspectEligibility.disabled = !selected;
  return selected;
}
