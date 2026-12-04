import assert from 'node:assert/strict';

// The electronic library is already bound by its own SHA-256 and site-inventory
// entry. Keep the site-release document small by summarizing quantities instead
// of duplicating every field's id, byte count, and hash a second time.
export function compactSiteReleaseDatasetSummary(datasets) {
  assert.ok(Array.isArray(datasets));
  return datasets.map(dataset => {
    assert.ok(Array.isArray(dataset.fields));
    const quantities = {};
    for (const field of dataset.fields) {
      assert.equal(typeof field.quantity, 'string');
      quantities[field.quantity] = (quantities[field.quantity] || 0) + 1;
    }
    return {
      id: dataset.id,
      providerId: dataset.providerId,
      origin: dataset.origin,
      atoms: dataset.atoms,
      fieldCount: dataset.fields.length,
      quantities,
    };
  });
}
