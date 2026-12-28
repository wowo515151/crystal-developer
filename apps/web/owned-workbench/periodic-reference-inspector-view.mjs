import { inspectPeriodicBandSources } from '../../../packages/sdk/src/periodic-band-source-selection-native.mjs';
import { periodicBandTargets } from '../../../packages/data/src/periodic-band-source-selection.ts';

const knownTargets = new Set(periodicBandTargets);
const safeHttps = value => typeof value === 'string' && /^https:\/\//u.test(value);

function appendText(documentObject, parent, tag, value, attributes = {}) {
  const node = documentObject.createElement(tag);
  node.textContent = String(value ?? 'unknown');
  for (const [key, item] of Object.entries(attributes)) node.setAttribute(key, item);
  parent.append(node);
  return node;
}

function appendLinks(documentObject, parent, urls, label = null) {
  const links = Array.isArray(urls) ? urls : [urls];
  links.filter(safeHttps).forEach((url, index) => {
    if (index) parent.append(documentObject.createTextNode(' · '));
    const link = documentObject.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = (label || new URL(url).hostname) + (links.length > 1 ? ` (${index + 1})` : '');
    parent.append(link);
  });
}

function appendTable(documentObject, parent, caption, headers, rows) {
  const table = documentObject.createElement('table');
  const cap = documentObject.createElement('caption'); cap.textContent = caption; table.append(cap);
  const head = documentObject.createElement('thead'), headRow = documentObject.createElement('tr');
  for (const value of headers) appendText(documentObject, headRow, 'th', value, { scope: 'col' });
  head.append(headRow); table.append(head);
  const body = documentObject.createElement('tbody');
  for (const values of rows) {
    const row = documentObject.createElement('tr');
    for (const value of values) appendText(documentObject, row, 'td', value);
    body.append(row);
  }
  table.append(body); parent.append(table); return table;
}

const fixed = value => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : 'not reported';

function renderPublishedFacts(documentObject, root, screening, targetId) {
  const section = documentObject.createElement('section');
  section.setAttribute('aria-label', 'Published reference facts');
  appendText(documentObject, section, 'h4', `Published screening facts for ${targetId}`);
  appendText(documentObject, section, 'p', screening.scope);
  appendText(documentObject, section, 'p', 'These cited values are screening references only. They are not project scores, calculation validation, or task admission.');
  const anchor = screening.anchor;
  if (screening.anchorId === 'diamondSi' && anchor) {
    appendText(documentObject, section, 'p', `Energy zero: ${anchor.zero}. Source calculations: ${anchor.source}.`);
    const experiments = anchor.quotedExperiment;
    const rows = anchor.states.map((state, index) => [state,
      fixed(anchor.calculations.soininenLDA[index]), fixed(anchor.calculations.soininenGWJ40[index]),
      fixed(anchor.calculations.kangLDA[index]), fixed(anchor.calculations.kangGWGPP[index]),
      Object.hasOwn(experiments, state) ? fixed(experiments[state]) : 'ambiguous; excluded']);
    appendTable(documentObject, section, 'Si state energies (eV) by cited calculation',
      ['State', 'Soininen LDA', 'Soininen GW-J40', 'Kang LDA', 'Kang GW-GPP', 'Quoted experiment'], rows);
    appendTable(documentObject, section, 'Selected calculated-minus-quoted differences (meV)',
      ['Calculation', 'State', 'Difference (meV)'], screening.siQuotedExperimentDifferences.flatMap(method => method.comparisons.map(row =>
        [method.method, row.state, row.calculatedMinusQuotedExperimentMilliEV])));
    const qiao = anchor.orbitalScalar;
    appendText(documentObject, section, 'h5', 'Independent orbital scalar reference');
    appendText(documentObject, section, 'p', `CBM PAO projectability: ${qiao.comparison.baselinePseudopotential.toFixed(2)} (3s/3p) versus ${qiao.comparison.regeneratedIncluding3d.toFixed(2)} (regenerated pseudopotential adding 3d). ${qiao.meaning}`);
    const qiaoLinks = documentObject.createElement('p'); appendLinks(documentObject, qiaoLinks, [qiao.reference, qiao.archiveRecord]); section.append(qiaoLinks);
    appendText(documentObject, section, 'p', `Archive member ${qiao.archiveMember} (${qiao.archiveSize}) is ${qiao.archiveStatus}; no member bytes are included.`);
    appendText(documentObject, section, 'h5', 'Partial printed PROCAR state');
    const procar = screening.ntuPrintedProcar;
    if (procar) {
      const procarLink = documentObject.createElement('p'); appendLinks(documentObject, procarLink, procar.source); section.append(procarLink);
      appendText(documentObject, section, 'p', `${procar.locator}. Calculation context: ${procar.context}. Header: ${procar.header}; spin: unknown; energy zero: unknown.`);
      appendText(documentObject, section, 'p', `${procar.kCount} points and ${procar.bandCount} bands in the figure description; prose says ${procar.narrativePointCount} points with weight ${procar.narrativeWeight}. First displayed state: k ${procar.kPointOneBased} at (${procar.reciprocal.join(', ')}), weight ${procar.kWeight}; band ${procar.bandOneBased}, ${procar.energyEV} eV, occupation ${procar.occupation}. EIGENVAL rounds to ${procar.eigenvalRoundedEV} eV.`);
      appendTable(documentObject, section, 'Printed aggregate channels (thousandths of raw weight)',
        ['Row', ...procar.axes], procar.rows.map(row => [row.row, ...row.thousandthsOfRawWeight.map(value => (value / 1000).toFixed(3))]));
      for (const reason of procar.unsupported) appendText(documentObject, section, 'p', `Withheld: ${reason}`);
    }
    for (const ambiguity of anchor.ambiguities) appendText(documentObject, section, 'p', `Ambiguity: ${ambiguity}`);
    const refs = documentObject.createElement('p'); appendLinks(documentObject, refs, anchor.references); section.append(refs);
  } else if (screening.anchorId === 'rutileTiO2' && anchor) {
    const tableRows = anchor.points.map((point, index) => [point, fixed(anchor.gwValence[index]), fixed(anchor.gwConduction[index]), fixed(anchor.gwDirectPrinted[index])]);
    appendText(documentObject, section, 'p', `Source: ${anchor.source}; energy zero: ${anchor.zero}.`);
    appendTable(documentObject, section, 'GW rutile values by printed point (eV)', ['Point', 'Valence', 'Conduction', 'Printed direct gap'], tableRows);
    appendText(documentObject, section, 'p', `Gamma-to-R indirect gap: ${fixed(anchor.gwGammaToR)} eV. ${anchor.ambiguity}`);
    const secondary = anchor.secondaryPublishedReference;
    appendText(documentObject, section, 'h5', 'Separate LDA/BZW bulk-rutile reference');
    appendText(documentObject, section, 'p', `${secondary.source}; ${secondary.method}. Indirect ${secondary.indirectTransition} gap ${fixed(secondary.indirectGapEV)} eV; direct Gamma gap ${fixed(secondary.directGapGammaEV)} eV.`);
    const table = secondary.tableIII;
    appendText(documentObject, section, 'p', `${table.sourceTable}; energy zero: ${table.energyZero}.`);
    appendTable(documentObject, section, 'Table III band edges and same-point direct differences (eV)',
      ['Point', 'Valence top', 'Conduction bottom', 'Direct difference'], table.points.map((point, index) =>
        [point, fixed(table.valenceTopEV[index]), fixed(table.conductionBottomEV[index]), fixed(screening.rutilePerKDirectEV[index])]));
    if (screening.rutileIndirect) appendText(documentObject, section, 'p',
      `Table III extrema: valence maximum ${fixed(screening.rutileIndirect.valenceEV)} eV at ${screening.rutileIndirect.valencePoint}; conduction minimum ${fixed(screening.rutileIndirect.conductionEV)} eV at ${screening.rutileIndirect.conductionPoint}; indirect difference ${fixed(screening.rutileIndirect.gapEV)} eV. The direct Gamma difference is ${fixed(screening.rutilePerKDirectEV[0])} eV.`);
    const inputCell = secondary.experimentalCalculationInputCell, optimizedCell = secondary.optimizedCell;
    appendText(documentObject, section, 'p', `Calculation input: ${inputCell.locator}, a ${fixed(inputCell.aAngstrom)} Å, c ${fixed(inputCell.cAngstrom)} Å, u ${inputCell.oxygenInternalParameter}.`);
    appendText(documentObject, section, 'p', `Separately reported optimized cell: ${optimizedCell.locator}, a ${fixed(optimizedCell.aAngstrom)} Å, c ${fixed(optimizedCell.cAngstrom)} Å, u ${optimizedCell.oxygenInternalParameter}; abstract-rounded optimization values are a ${fixed(secondary.latticeAAngstrom)} Å, c ${fixed(secondary.latticeCAngstrom)} Å, u ${secondary.oxygenInternalParameter}. Bulk modulus ${secondary.bulkModulusGPa} GPa. Reported valence character: ${secondary.qualitativeCharacter}.`);
    appendText(documentObject, section, 'p', `Withheld: ${secondary.scope}. No site-resolved projection facts are included.`);
    const refs = documentObject.createElement('p'); appendLinks(documentObject, refs, [anchor.reference, secondary.reference]); section.append(refs);
  } else if (screening.anchorId === 'graphite' && anchor) {
    appendText(documentObject, section, 'p', `Source: ${anchor.source}. Observable: ${anchor.observable}.`);
    appendTable(documentObject, section, 'Published graphite K-point valence separation (eV)', ['ARPES', 'ARPES uncertainty', 'GW', 'LDA'],
      [[fixed(anchor.arpes), fixed(anchor.arpesUncertainty), fixed(anchor.gw), fixed(anchor.lda)]]);
    const table = anchor.publishedGraphiteGWTable;
    appendText(documentObject, section, 'h5', table.source);
    appendText(documentObject, section, 'p', `${table.phase}. Energy reference: ${table.tableEnergyZero}. The listed GW values are the published reference; TB-GW is a fit to GW, not an independent prediction. No orbital weights are included.`);
    appendTable(documentObject, section, 'Published π-band eigenvalues (eV), retained by point and method',
      ['Point', 'Method', ...table.bandLabels], Object.entries(table.points).flatMap(([point, values]) => [
        [point, 'GW', ...values.gw.map(fixed)], [point, 'TB-GW fit', ...values.tbGW.map(fixed)]
      ]));
    appendText(documentObject, section, 'p', `At printed precision: K π1-to-π2 separation ${fixed(screening.graphiteChecks.kPi1ToPi2EV)} eV; K π2/π3 ${screening.graphiteChecks.kPi2Pi3DegenerateAtPrintedPrecision ? 'degenerate' : 'not degenerate'}. H π2-to-π3 splitting ${fixed(screening.graphiteChecks.hPi2ToPi3EV)} eV; H π1/π2 ${screening.graphiteChecks.hPi1Pi2DegenerateAtPrintedPrecision ? 'degenerate' : 'not degenerate'}, π3/π4 ${screening.graphiteChecks.hPi3Pi4DegenerateAtPrintedPrecision ? 'degenerate' : 'not degenerate'}.`);
    const record = anchor.tuWienRecord;
    appendText(documentObject, section, 'h5', 'Separate TU Wien graphite reference metadata');
    appendText(documentObject, section, 'p', `${record.credit}; ${record.doi}; ${record.version}, ${record.published}. Data terms: ${record.dataLicense}. ${record.pseudopotential}. ${record.scope}.`);
    appendText(documentObject, section, 'p', `Figure 4: direct PBE step ${record.figure4.pbeDirectStep} is compared with PBE Wannier step ${record.figure4.pbeWannierStep}; GW0 Wannier step ${record.figure4.gw0WannierStep} is separate. Plot offsets are PBE ${record.figure4.pbePlotOffsetEV.toFixed(3)} eV and GW ${record.figure4.gwPlotOffsetEV.toFixed(3)} eV, manually chosen to place the Dirac point at K at zero; neither is an OUTCAR Fermi level. Listed band files contain ${record.figure4.columns}. Member states: ${record.figure4.memberStates.join('; ')}. Verified points ${record.figure4.verifiedPoints}.`);
    appendText(documentObject, section, 'p', `Figure 5: ${record.figure5.phase}; VASP PBE, path ${record.figure5.pathLabels.join('–')}, LORBIT ${record.figure5.settings.LORBIT}, Fermi ${record.figure5.bandCalculationFermiEV.toFixed(6)} eV for band calculation versus ${record.figure5.scfFermiEV.toFixed(4)} eV for SCF. Indexed member ${record.figure5.expectedMember}; described as ${record.figure5.expectedColumns}. Member status: ${record.figure5.memberState}; raw hash ${record.figure5.rawSHA256 ?? 'unknown'}. ${record.figure5.phaseBinding}`);
    const recordLink = documentObject.createElement('p'); appendLinks(documentObject, recordLink, record.source); section.append(recordLink);
    const refs = documentObject.createElement('p'); appendLinks(documentObject, refs, anchor.reference); section.append(refs);
  }
  if (!screening.ntuPrintedProcar && screening.anchorId !== 'diamondSi')
    appendText(documentObject, section, 'p', 'No site/ion-resolved projection state is included for this target.');
  appendText(documentObject, section, 'p', 'Project score: none. Scientific validation: not performed. Holdout admission: none.');
  root.append(section);
}

export function mountPeriodicReferenceInspector(root, { inspect = inspectPeriodicBandSources, documentObject = globalThis.document } = {}) {
  if (!root || !documentObject) throw new TypeError('Reference inspector root and document are required.');
  const el = name => root.querySelector(`[data-reference="${name}"]`);
  const target = el('target'), inspectButton = el('inspect'), status = el('status'), report = el('report');
  if (![target, inspectButton, status, report].every(Boolean)) throw new TypeError('Reference inspector controls are incomplete.');
  target.replaceChildren();
  const emptyOption = documentObject.createElement('option'); emptyOption.value = ''; emptyOption.textContent = 'Choose an exact target'; target.append(emptyOption);
  for (const targetId of periodicBandTargets) {
    const option = documentObject.createElement('option'); option.value = targetId; option.textContent = targetId; target.append(option);
  }
  target.value = '';
  let generation = 0, disposed = false;
  const clear = message => {
    generation++;
    report.replaceChildren();
    report.hidden = true;
    status.textContent = message;
    inspectButton.disabled = !knownTargets.has(target.value);
  };
  const onTargetChange = () => clear(knownTargets.has(target.value) ? 'Target changed. Inspect to read published references.' : 'Choose an exact target; prior reference output is cleared.');
  const onInspect = async () => {
    const targetId = target.value, token = ++generation;
    report.replaceChildren(); report.hidden = true;
    if (!knownTargets.has(targetId)) { clear('Choose an exact target; no reference was inspected.'); return; }
    inspectButton.disabled = true;
    status.textContent = `Inspecting offline published references for ${targetId}…`;
    try {
      const value = await inspect({ mode: 'record-first', targetId });
      if (disposed || token !== generation) return;
      if (value.targetId !== targetId || !value.publishedScreening || value.publishedScreening.targetId !== targetId)
        throw Object.assign(Error('Target identity changed during reference inspection.'), { code: 'STALE_SELECTION' });
      report.replaceChildren();
      renderPublishedFacts(documentObject, report, value.publishedScreening, targetId);
      const sourceTable = documentObject.createElement('table');
      const caption = documentObject.createElement('caption'); caption.textContent = 'Reviewed source choices and withholding'; sourceTable.append(caption);
      const head = documentObject.createElement('thead'), header = documentObject.createElement('tr');
      for (const text of ['Source', 'State', 'Terms', 'Scope']) appendText(documentObject, header, 'th', text, { scope: 'col' });
      head.append(header); sourceTable.append(head);
      const body = documentObject.createElement('tbody');
      for (const row of value.rows) {
        const line = documentObject.createElement('tr');
        const label = documentObject.createElement('td');
        if (safeHttps(row.primaryUrl)) appendLinks(documentObject, label, row.primaryUrl, row.label); else label.textContent = row.label;
        line.append(label);
        appendText(documentObject, line, 'td', row.state);
        appendText(documentObject, line, 'td', row.license);
        appendText(documentObject, line, 'td', `Target applicability: ${row.exactTargets}. ${row.reason}`);
        body.append(line);
      }
      sourceTable.append(body); report.append(sourceTable);
      report.hidden = false;
      status.textContent = `Published references inspected for exact target ${targetId}. Screening only; no project score or scientific validation.`;
    } catch (error) {
      if (disposed || token !== generation) return;
      report.replaceChildren(); report.hidden = true;
      const code = error?.code || 'INSPECTION_UNAVAILABLE';
      status.textContent = `Reference inspection withheld · ${code}. No source bytes were opened.`;
    } finally {
      if (!disposed && token === generation) inspectButton.disabled = !knownTargets.has(target.value);
    }
  };
  target.addEventListener('change', onTargetChange);
  inspectButton.addEventListener('click', onInspect);
  clear('Choose an exact target to inspect published screening references.');
  return Object.freeze({ dispose() { disposed = true; generation++; target.removeEventListener('change', onTargetChange); inspectButton.removeEventListener('click', onInspect); report.replaceChildren(); } });
}
