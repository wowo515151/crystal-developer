/** Context for the fixed periclase comparison. No process or cost inputs are inferred. */
export function describeMgoProductApplicability() {
  return {
    status: 'not-established',
    conditions: [
      { condition: 'composition', status: 'nominal-match', basis: 'MgO formula only' },
      { condition: 'temperature', status: 'unmatched', basis: '300 K model; exact specimen temperature unestablished' },
      { condition: 'pressure', status: 'unmatched', basis: 'Reference row pressure; product pressure unreported' },
      { condition: 'form-and-specimen', status: 'unmatched', basis: 'Hot-pressed reference; no bound product specimen or form' },
      { condition: 'process-and-cost', status: 'unmatched', basis: 'No route, accepted quantity or cost binding' },
    ],
    productDensity: 'unavailable', acceptedYield: 'unavailable', productCost: 'unavailable',
  };
}

/** Render the already-computed comparison without transferring values to a product study. */
export function renderMgoProductContext(target, result) {
  const doc = target.ownerDocument;
  const add = (tag, text, parent) => { const node = doc.createElement(tag); node.textContent = text; parent.append(node); return node; };
  add('p', 'Model: ' + result.modelSource?.doi + ' · ' + result.modelSHA256 + ' · reference: ' + result.sourceDOI, target);
  add('p', 'Product applicability · ' + result.productApplicability.status + '. No product density, accepted yield or cost is supplied.', target);
  for (const item of result.productApplicability.conditions) add('p', item.condition + ' · ' + item.status + ' · ' + item.basis, target);
  const table = add('table', '', target), header = add('tr', '', table);
  for (const label of ['Pressure (GPa)', 'Reference (g/cm³)', 'Model (kg/m³)', 'Relative screen']) add('th', label, header);
  for (const row of result.rows) {
    const tr = add('tr', '', table);
    for (const value of [row.pressureGPa, row.densityGPerCm3, row.predictedKgM3, row.screen]) add('td', String(value), tr);
  }
  const a = result.accounting;
  add('p', a.succeeded + ' pass · ' + a.failed + ' fail · ' + a.excluded + ' excluded by fixed table selection · ' + a.attempted + ' total', target);
}
