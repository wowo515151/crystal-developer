import { formatPeriodicTransport } from './periodic-transport-report.mjs';
import { mountDFTBReviewPanel } from './dftb-review-panel.mjs';
import { runRetainedPlaneStudy, saveRetainedPlaneStudy, inspectRetainedPlaneRecords,
  exportRetainedPlaneProject, inspectRetainedPlanePackage } from '../../headless/src/retained-plane-project.ts';
import { projectVerifiedRetainedGeometry } from '../../../packages/chains/src/retained-geometry-projection.ts';
import { inspectVerifiedRetainedStructure } from '../../../packages/data/src/retained-structure.ts';
import { compareRetainedCellGeometry, inspectDeclaredBandRows, inspectDeclaredSpinorProjection, selectDeclaredBandShare } from '../../../packages/data/src/retained-cell-correspondence.ts';
import { inspectRetainedSpectralDensityMetadata } from '../../../packages/data/src/retained-spectral-density-metadata.ts';
import { buildSyntheticElectronMotionClaim, inspectBoundElectronMotionClaim, buildSyntheticRetainedStateDensity,
  inspectBoundRetainedStateDensity, renderRetainedStateDensityPlane } from './electron-motion-inspector.mjs';
import { canonical } from '../../../packages/imports/src/json.ts';
import { bindInversionPanel } from './motion-inversion-panel.mjs';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { retainedElectronicMethod, queryRetainedElectronicCandidates, searchRetainedElectronicRows } from '../../../packages/data/src/retained-electronic-candidates.ts';
import { syncRetainedSelectionActions } from './retained-selection-controls.mjs';
import { assessRetainedElectronicEligibility } from '../../../packages/data/src/retained-electronic-eligibility.ts';
import { chooseRetainedElectronicOutput } from '../../../packages/data/src/retained-electronic-chooser.ts';
import { inspectPeriodicOrbitalCoverage } from '../../../packages/sdk/src/periodic-orbital-coverage.mjs';
import { inspectPeriodicTransportReview } from '../../../packages/sdk/src/periodic-transport-review.mjs';
import { inspectPeriodicSubspaceReview } from '../../../packages/sdk/src/periodic-subspace-review.mjs';
import { inspectSelectedMaterialsCloudProducts } from '../../../packages/sdk/src/materials-cloud-product-inventory.mjs';
import { checkMultiChainNodeRetention } from '../../../packages/sdk/src/chain-invalidation-browser.mjs';
import { planRetainedElectronicInputEdit, retainedElectronicStudyIdentity, retainedElectronicFreshnessForIdentity,
  retainedElectronicOutputNode } from './retained-electronic-invalidation.mjs';

/** Mount the caller-supplied transport review controls used by the retained-plane view.
 * This keeps the actual click, cancellation and stale-result path testable with inert controls.
 */
export function mountPeriodicTransportReviewControls(root, host, activeBasis, inspectOther = () => {},
  inspectReview = inspectPeriodicTransportReview) {
  const el = part => root.querySelector('[data-part="' + part + '"]');
  let generation = 0, request;
  const clear = (message = 'Selection or supplied transport bytes changed. Inspect again.', clearInput = false) => {
    generation++;
    request?.abort();
    request = undefined;
    if (clearInput) el('periodic-coverage-input').value = '';
    el('periodic-coverage-report').textContent = '';
    el('periodic-coverage-status').textContent = message;
    el('cancel-periodic-coverage').disabled = true;
  };
  const inspect = async () => {
    clear('Checking supplied transport evidence.');
    const controller = request = new AbortController(), token = ++generation;
    const selected = activeBasis(), current = host.current(), revision = current?.state.project.revision;
    const structureId = el('structure').value, text = el('periodic-coverage-input').value;
    el('periodic-coverage-report').textContent = '';
    el('periodic-coverage-status').textContent = 'Checking the selected transport review against the exact active source and pack…';
    el('cancel-periodic-coverage').disabled = false;
    try {
      if (!selected || selected.structure.id !== structureId)
        throw Object.assign(Error('Inspect the current retained source cell before checking transport.'), { code: 'STALE_SELECTION' });
      if (!text.trim()) throw Object.assign(Error('Paste the caller supplied transport evidence.'), { code: 'VALIDATION_FAILED' });
      if (new TextEncoder().encode(text).length > 2097152)
        throw Object.assign(Error('Caller supplied transport review exceeds its 2 MiB bound.'), { code: 'RESOURCE_LIMIT' });
      const supplied = JSON.parse(text);
      if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied) ||
          !['reports,selected','numericalReview,reports,selected'].includes(Object.keys(supplied).sort().join(',')))
        throw Object.assign(Error('Transport input needs selected declarations, ordered reports and optional numericalReview.'), { code: 'VALIDATION_FAILED' });
      const identity = supplied.selected;
      if (!identity || typeof identity !== 'object' || Array.isArray(identity) ||
          (identity.structureId !== undefined && identity.structureId !== selected.structure.id) ||
          (identity.structureSHA256 !== undefined && identity.structureSHA256 !== selected.structureSHA256) ||
          (identity.sourceRecord !== undefined && identity.sourceRecord !== selected.structure.provenance.sources[0].originalRecord) ||
          (identity.structure?.id !== undefined && identity.structure.id !== selected.structure.id) ||
          (identity.pack?.manifestSHA256 !== undefined && identity.pack.manifestSHA256 !== selected.pack.manifestSHA256))
        throw Object.assign(Error('Caller review refers to a different retained selection or pack.'), { code: 'STALE_SELECTION' });
      const transportInput = { selected: { ...identity,
        structureId: selected.structure.id, structureSHA256: selected.structureSHA256,
        sourceRecord: selected.structure.provenance.sources[0].originalRecord }, reports: supplied.reports };
      if (Object.hasOwn(supplied, 'numericalReview')) transportInput.numericalReview = supplied.numericalReview;
      const report = await inspectReview(transportInput, controller.signal);
      if (controller.signal.aborted || token !== generation || text !== el('periodic-coverage-input').value ||
          el('periodic-review-kind').value !== 'transport' || activeBasis() !== selected ||
          el('structure').value !== structureId || host.current() !== current ||
          host.current()?.state.project.revision !== revision) {
        if (token === generation && !controller.signal.aborted)
          clear('The selected structure, pack, project revision or supplied bytes changed. Clear or re-inspect before reuse.', true);
        return;
      }
      el('periodic-coverage-report').textContent = formatPeriodicTransport(report);
      el('periodic-coverage-status').textContent = 'Caller supplied transport metadata inspected for the exact active selection. No archive opened; no solver run; zero models admitted.';
    } catch (error) {
      if (controller.signal.aborted || token !== generation) return;
      el('periodic-coverage-report').textContent = '';
      const code = ['CANCELLED', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'STALE_SELECTION', 'DEPENDENCY_UNAVAILABLE']
        .includes(error?.code) ? error.code : error instanceof SyntaxError ? 'INVALID_JSON' : 'INSPECTION_UNAVAILABLE';
      el('periodic-coverage-status').textContent = 'Review withheld · ' + code + '. ' + (error?.message || 'No result retained.');
    } finally {
      if (request === controller) {
        request = undefined;
        el('cancel-periodic-coverage').disabled = true;
      }
    }
  };
  el('periodic-coverage-input').addEventListener('input', () => clear('Caller supplied bytes changed. Inspect again before reusing a report.'));
  for (const event of ['input', 'change']) el('periodic-review-kind').addEventListener(event, () =>
    clear('Review type changed. Inspect the supplied bytes with the selected reader again.'));
  for (const event of ['input', 'change']) el('structure').addEventListener(event, () =>
    clear('Exact retained selection changed. Supplied bytes and prior report were cleared.', true));
  el('cancel-periodic-coverage').addEventListener('click', () => clear('Review cancelled. No report was retained.'));
  el('clear-periodic-coverage').addEventListener('click', () => clear('Caller supplied bytes and report cleared.', true));
  el('inspect-periodic-coverage').addEventListener('click', () =>
    el('periodic-review-kind').value === 'transport' ? inspect() : inspectOther());
  return Object.freeze({ inspect, clear, dispose: () => clear('Workbench closed. Caller supplied transport bytes and report cleared.', true) });
}

/** Explicit, disposable selection and execution in the owned workbench. */
export function mountRetainedPlaneView(root, host) {
  const el = part => root.querySelector('[data-part="' + part + '"]');
  const retainedPack = Object.freeze({ id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
    manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' });
  let generation = 0, controller, owner = Symbol('uninitialized'), revision, prepared, displayed;
  let periodicTransportControls;
  const status = text => { el('status').textContent = text; };
  let electronicChooserGeneration = 0, electronicChooserRequest;
  let electronicChooserResult;
  let periodicCoverageGeneration = 0, periodicCoverageRequest;
  let materialsProductReport;
  function clearElectronicChooser(message = 'Selection or filters changed. Refresh the chooser to recheck the exact scope.') {
    electronicChooserGeneration++;
    electronicChooserRequest?.abort();
    electronicChooserRequest = undefined;
    electronicChooserResult = undefined;
    el('electronic-chooser-rows').replaceChildren();
    el('electronic-chooser-description').textContent = '';
    el('electronic-chooser-status').textContent = message;
  }
  function clearPeriodicCoverage(message = 'Selection or supplied candidate rows changed. Inspect again before reusing a report.', clearInput = false) {
    periodicTransportControls?.clear(message, clearInput);
    periodicCoverageGeneration++;
    periodicCoverageRequest?.abort();
    periodicCoverageRequest = undefined;
    materialsProductReport = undefined;
    if (clearInput) el('periodic-coverage-input').value = '';
    el('materials-product-selection').replaceChildren(new Option('All supplied rows', 'all'));
    el('periodic-coverage-report').textContent = '';
    el('periodic-coverage-status').textContent = message;
    el('cancel-periodic-coverage').disabled = true;
  }
  function showMaterialsProductControls() {
    el('materials-product-controls').hidden = el('periodic-review-kind').value !== 'materials-products';
  }
  function renderPeriodicCoverage(report) {
    const lines = [
      'Exact retained selection: ' + report.structureId,
      'Structure SHA-256: ' + report.structureSHA256,
      'Method: ' + report.methodId,
      'Pack: ' + report.pack.id + ' · ' + report.pack.version + ' · manifest SHA-256 ' + report.pack.manifestSHA256,
      'Electronic models admitted: ' + report.modelAdmissionCount,
      'Physical qualification: ' + report.physicalQualification + ' · independent verification: ' + report.independentVerification
    ];
    for (const row of report.rows) {
      lines.push('', 'Candidate ' + row.index + ': ' + (row.candidateId ?? 'invalid or missing ID') +
        ' · sampling ' + row.sampling + ' · request digest ' + row.candidateSHA256);
      lines.push('Samples: ' + (row.declaredSampleCount ?? 'not checked') + ' · expected point/band pairs: ' +
        (row.expectedPairs ?? 'not checked') + ' · missing: ' + (row.missingPairs ?? 'not checked') +
        ' · outside declared window: ' + (row.outsidePairs ?? 'not checked'));
      lines.push('Missing selected pairs (point index is zero-based; band is the caller band ID): ' +
        (row.missingExamples.length ? row.missingExamples.map(pair => pair.pointIndex + '/' + pair.band).join(', ') : 'none reported'));
      lines.push('Undeclared projection row indices (zero-based): ' +
        (row.undeclaredRowIndices.length ? row.undeclaredRowIndices.join(', ') : 'none'));
      for (const [name, item] of [['Sampled projections', row.sampledProjections], ['Weighted mesh coverage', row.weightedWindow],
        ['Total DOS', row.totalDOS], ['Projected DOS', row.projectedDOS], ['Real-space state', row.realSpace], ['Bulk motion', row.bulkMotion]])
        lines.push(name + ': ' + item.status + (item.reasons.length ? ' · ' + item.reasons.join('; ') : ''));
      const interval = row.integratedInterval;
      if (interval.status === 'integrated-unverified') {
        lines.push('Integrated interval: ' + interval.energy.from + ' ≤ E < ' + interval.energy.to + ' eV relative to ' + interval.energy.zero +
          ' · site ' + interval.selection.siteId + ' orbital ' + interval.selection.orbitalIndex + ' (' + interval.selection.label + ')');
        lines.push('Weighted states per cell: total ' + interval.integratedStatesPerCell.total +
          ' · selected orbital ' + interval.integratedStatesPerCell.selectedOrbital +
          ' · selected site ' + interval.integratedStatesPerCell.selectedSite +
          ' · all declared orbitals ' + interval.integratedStatesPerCell.allDeclaredOrbitals +
          ' · omitted projection ' + interval.integratedStatesPerCell.omittedProjection +
          ' · signed residual ' + interval.integratedStatesPerCell.signedResidual);
        lines.push('Source: calculation ' + interval.provenance.calculationId + ' · file SHA-256 ' + interval.provenance.fileSHA256 +
          ' · grid ' + interval.provenance.grid.shape.join('×') + ' (' + interval.provenance.grid.pointCount + ' points)');
        lines.push(interval.semantics);
      } else {
        lines.push('Integrated interval: ' + interval.status + (interval.reasons.length ? ' · ' + interval.reasons.join('; ') : ''));
        if (interval.splitGroup) {
          const split = interval.splitGroup;
          lines.push('Declared split group ' + split.id + ' · k=' + JSON.stringify(split.k) +
            ' · requested window [' + split.bounds.fromEV + ', ' + split.bounds.toEV + ') eV');
          lines.push('Affected declared bands (band/member, energy eV, energy−lower, energy−upper, disposition): ' +
            split.members.map(member => member.band + '/' + member.memberIndex + ', ' + member.energyEV + ', ' +
              member.energyMinusLowerEV + ', ' + member.energyMinusUpperEV + ', ' + member.disposition).join(' · '));
          lines.push('Corrective choice: revise the interval explicitly to include every listed member or exclude every listed member, then inspect again. The supplied bounds were not changed.');
        }
      }
      if (row.sampling === 'line-path')
        lines.push('Line-path samples do not provide bulk quadrature; weighted mesh coverage is withheld.');
      else if (row.sampling === 'periodic-3d-mesh')
        lines.push('Periodic mesh coverage and any requested interval use the declared weights and point/band pairs. Provenance claims remain caller supplied; physical interpretation is unverified.');
    }
    el('periodic-coverage-report').textContent = lines.join('\n');
  }
  function renderPeriodicSubspace(report) {
    const lines = ['Exact retained selection: ' + report.structureId + ' · SHA-256 ' + report.structureSHA256,
      'Complete subspace comparison: ' + report.status + ' · multiplicity ' + report.multiplicity +
        ' · k=' + JSON.stringify(report.k) + ' · energy zero ' + report.energyZero + ' eV',
      'Frame SHA-256: ' + report.frameSHA256 + ' · projector basis SHA-256: ' + report.basisSHA256,
      'Comparison binds complete declared group sums only. It does not match individual bands or reconstruct states.'];
    for (const row of report.rows)
      lines.push('Record ' + row.index + ' · ' + (row.calculationId ?? 'unknown calculation') + ' · group ' +
        (row.groupId ?? 'unknown group') + ' · energy interval ' +
        (row.energyIntervalEV ? row.energyIntervalEV.join(' to ') + ' eV' : 'unavailable') +
        (row.reasons.length ? ' · reasons: ' + row.reasons.join('; ') : ' · no metadata blocker'));
    lines.push('Overall reasons: ' + (report.reasons.length ? report.reasons.join('; ') : 'none'));
    if (report.comparison) {
      for (const orbital of report.comparison.orbitals)
        lines.push('Orbital ' + orbital.orbitalIndex + ' · site ' + orbital.siteId + ' · ' + orbital.label +
          ' · left ' + orbital.left + ' · right ' + orbital.right + ' · right−left ' + orbital.rightMinusLeft);
      lines.push('Included aggregate: ' + report.comparison.included.left + ' → ' + report.comparison.included.right +
        ' · difference ' + report.comparison.included.rightMinusLeft + '; omitted: ' + report.comparison.omitted.left +
        ' → ' + report.comparison.omitted.right + ' · difference ' + report.comparison.omitted.rightMinusLeft);
    } else lines.push('No aggregate comparison is emitted while any record or common binding is withheld.');
    lines.push('Electronic models admitted: ' + report.modelAdmissionCount + ' · physical qualification: ' + report.physicalQualification);
    el('periodic-coverage-report').textContent = lines.join('\n');
  }
  function renderMaterialsCloudProducts(report = materialsProductReport) {
    if (!report) return;
    const query = el('materials-product-filter').value.trim().toLowerCase();
    const chosen = el('materials-product-selection').value;
    const rows = report.rows.filter(row => (chosen === 'all' || String(row.index) === chosen) &&
      (!query || JSON.stringify(row).toLowerCase().includes(query)));
    const lines = [
      'Supplied Materials Cloud product declarations · ' + report.purpose,
      'Exact active retained selection: ' + report.selection.structureId + ' · structure SHA-256 ' + report.selection.structureSHA256,
      'Pack: ' + report.selection.pack.id + ' · ' + report.selection.pack.version + ' · manifest SHA-256 ' + report.selection.pack.manifestSHA256,
      'Record: ' + report.selection.recordId + ' · record SHA-256 ' + report.selection.recordSHA256,
      'Workflow UUID: ' + report.selection.workflowUUID,
      'Rows received: ' + report.received + ' · retained: ' + report.retained + ' · shown: ' + rows.length + ' · truncated: ' + report.truncated,
      'Declared members: ' + report.declaredFiles + ' · declaration-matching rows: ' + report.reviewableBeforeLimit,
      'Archive bytes opened: ' + report.archiveBytesOpened + ' · file bytes verified: ' + report.filesVerified +
        ' · rights verified: ' + report.rightsVerified + ' · models admitted: ' + report.modelAdmissionCount,
      'Only caller-supplied normalized metadata is inspected. These counts do not verify files, terms, physical meaning or eligibility.'
    ];
    for (const row of rows) {
      lines.push('', 'Candidate ' + row.index + ' · record ' + (row.recordId ?? 'missing') +
        ' · workflow ' + (row.workflowUUID ?? 'missing') + ' · calculation ' +
        (row.calculationUUID ?? 'missing; parent-only label does not identify a calculation'));
      lines.push('Metadata screen: ' + row.metadataStatus + (row.checks
        ? ' · ' + Object.entries(row.checks).map(([name, check]) => name + '=' + check.state).join(', ')
        : ' · no complete metadata screen'));
      lines.push('Binding and metadata reasons: ' + (row.reasons.length ? row.reasons.join('; ') : 'none reported'));
      for (const product of row.products) {
        lines.push(product.kind + ': declared ' + product.declared + ' · binding-matching ' + product.matched +
          ' · with a declared but unverified rights claim ' + product.reviewable +
          (product.matchingIds.length ? ' · member IDs ' + product.matchingIds.join(', ') : ''));
      }
      lines.push('Hamiltonian and displacement pair: ' + row.review +
        (row.bundleReasons.length ? ' · ' + row.bundleReasons.join('; ') : ' · supplied pair declarations present'));
      if (!row.files.length) lines.push('No child file declarations were supplied for this row.');
      for (const file of row.files) {
        lines.push('Member ' + file.fileId + ' · ' + file.kind + ' · ' + file.scope + ' · ' +
          (file.bytes === null ? 'byte count unknown' : file.bytes + ' bytes') +
          ' · declaration ' + (file.declarationMatches ? 'matches' : 'withheld') +
          ' · rights ' + file.rights +
          (file.issues.length ? ' · reasons ' + file.issues.join('; ') : ''));
      }
      lines.push('Grids read: ' + row.gridsRead + ' · state resolved: ' + row.stateResolved +
        ' · physical checks: ' + row.physicalValidationCount);
    }
    if (!rows.length) lines.push('', 'No retained row matches the current selection and filter. Supplied identities were checked before display filtering.');
    lines.push('', report.scope, 'No archive, file content, grid, wavefunction or executable was opened or run.');
    el('periodic-coverage-report').textContent = lines.join('\n');
  }
  async function inspectPeriodicCoverage() {
    clearPeriodicCoverage('Checking supplied evidence.');
    const request = periodicCoverageRequest = new AbortController();
    const token = ++periodicCoverageGeneration;
    const selected = activeBasis(), current = host.current(), revision = current?.state.project.revision;
    const structureId = el('structure').value, text = el('periodic-coverage-input').value;
    const kind = el('periodic-review-kind').value;
    el('periodic-coverage-report').textContent = '';
    el('periodic-coverage-status').textContent = 'Checking the selected review against the exact active source and pack…';
    el('cancel-periodic-coverage').disabled = false;
    if (!selected || selected.structure.id !== structureId) {
      clearPeriodicCoverage('Inspect the current retained source cell before checking supplied coverage.', true);
      return;
    }
    try {
      const maxBytes = kind === 'transport' ? 2097152 : kind === 'subspace' ? 524288 : 1048576;
      if (!text.trim()) throw Object.assign(Error('Paste the caller supplied evidence for the selected review.'), { code: 'VALIDATION_FAILED' });
      if (new TextEncoder().encode(text).length > maxBytes)
        throw Object.assign(Error('Caller supplied review exceeds its ' + (maxBytes / 1048576) + ' MiB bound.'), { code: 'RESOURCE_LIMIT' });
      const supplied = JSON.parse(text);
      const assertActiveIdentity = value => {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          throw Object.assign(Error('Review identity is missing.'), { code: 'VALIDATION_FAILED' });
        if ((value.structureId !== undefined && value.structureId !== selected.structure.id) ||
            (value.structureSHA256 !== undefined && value.structureSHA256 !== selected.structureSHA256) ||
            (value.sourceRecord !== undefined && value.sourceRecord !== selected.structure.provenance.sources[0].originalRecord) ||
            (value.structure?.id !== undefined && value.structure.id !== selected.structure.id) ||
            (value.pack?.manifestSHA256 !== undefined && value.pack.manifestSHA256 !== selected.pack.manifestSHA256))
          throw Object.assign(Error('Caller review refers to a different retained selection or pack.'), { code: 'STALE_SELECTION' });
      };
      let report;
      if (kind === 'coverage') {
        report = await inspectPeriodicOrbitalCoverage({ selection: {
          structure: selected.structure, structureSHA256: selected.structureSHA256,
          methodId: retainedElectronicMethod, pack: selected.pack
        }, candidates: supplied }, request.signal);
      } else if (kind === 'subspace') {
        if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied) ||
            Object.keys(supplied).sort().join(',') !== 'records,selection')
          throw Object.assign(Error('Subspace input needs one selected declaration and two ordered records.'), { code: 'VALIDATION_FAILED' });
        assertActiveIdentity(supplied.selection);
        report = await inspectPeriodicSubspaceReview({ selection: { ...supplied.selection,
          structure: selected.structure, structureSHA256: selected.structureSHA256, pack: selected.pack },
          records: supplied.records }, request.signal);
      } else if (kind === 'materials-products') {
        if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied) ||
            Object.keys(supplied).sort().join(',') !== 'candidates,purpose,retain,selection')
          throw Object.assign(Error('Product review input needs an exact selection, candidate rows, retain limit and purpose.'), { code: 'VALIDATION_FAILED' });
        report = await inspectSelectedMaterialsCloudProducts(selected, supplied, request.signal);
      } else throw Object.assign(Error('Unknown supplied review mode.'), { code: 'VALIDATION_FAILED' });
      if (request.signal.aborted || token !== periodicCoverageGeneration || text !== el('periodic-coverage-input').value ||
          kind !== el('periodic-review-kind').value || activeBasis() !== selected || el('structure').value !== structureId || host.current() !== current ||
          host.current()?.state.project.revision !== revision) {
        if (token === periodicCoverageGeneration && !request.signal.aborted)
          clearPeriodicCoverage('The selected structure, pack, project revision or supplied bytes changed. Clear or re-inspect before reuse.', true);
        return;
      }
      if (kind === 'materials-products') {
        materialsProductReport = report;
        el('materials-product-selection').replaceChildren(new Option('All supplied rows', 'all'),
          ...report.rows.map(row => new Option('Candidate ' + row.index + ' · ' + (row.recordId ?? 'record missing') +
            ' · workflow ' + (row.workflowUUID ?? 'missing') + ' · calculation ' + (row.calculationUUID ?? 'missing'), String(row.index))));
      }
      if (kind === 'coverage') renderPeriodicCoverage(report);
      else if (kind === 'subspace') renderPeriodicSubspace(report);
      else renderMaterialsCloudProducts(report);
      el('periodic-coverage-status').textContent = 'Caller supplied ' + kind + ' metadata inspected for the exact active selection. No archive opened; no solver run; zero models admitted.';
    } catch (error) {
      if (request.signal.aborted || token !== periodicCoverageGeneration) return;
      el('periodic-coverage-report').textContent = '';
      const code = ['CANCELLED', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'STALE_SELECTION', 'DEPENDENCY_UNAVAILABLE']
        .includes(error?.code) ? error.code : error instanceof SyntaxError ? 'INVALID_JSON' : 'INSPECTION_UNAVAILABLE';
      el('periodic-coverage-status').textContent = 'Review withheld · ' + code + '. ' +
        (error?.message || 'No result retained.');
    } finally {
      if (periodicCoverageRequest === request) {
        periodicCoverageRequest = undefined;
        el('cancel-periodic-coverage').disabled = true;
      }
    }
  }
  function electronicChooserInput() {
    return { mode: el('electronic-chooser-mode').value, output: el('electronic-chooser-output-select').value,
      structureId: el('structure').value || null,
      scope: { text: el('record-query').value, formula: el('formula').value,
        availability: el('wtb').value || 'all' } };
  }
  function showElectronicChooser(result) {
    electronicChooserResult = result;
    const method = result.methodIdentity;
    const selection = result.selection;
    const output = result.output;
    el('electronic-chooser-description').textContent = [
      output.label + ' · ' + output.routeId,
      'Units: ' + output.unit,
      'Availability: ' + output.availability,
      'Exact selection: ' + selection.status + (selection.record ? ' · ' + selection.record.structureId : ''),
      'Method index: ' + method.id + ' (' + method.status + ')',
      'Scope: ' + result.scope,
      'Caller proof: ' + result.controls.callerProof,
      'Archives opened: ' + result.coverage.archiveOpened + ' · models admitted: ' + result.coverage.modelAdmissionCount
    ].join(' ');
    const body = el('electronic-chooser-rows');
    body.replaceChildren();
    for (const choice of result.choices) {
      const row = document.createElement('tr');
      const values = [choice.structureId, choice.formula, String(choice.sites)];
      for (const value of values) {
        const cell = document.createElement('td');
        if (value === choice.structureId) {
          const identity = document.createElement('code');
          identity.textContent = value;
          cell.append(identity);
        } else cell.textContent = value;
        row.append(cell);
      }
      const source = document.createElement('td');
      const candidate = choice.candidate;
      if (candidate) {
        source.textContent = candidate.method + ' · file ' + candidate.fileId + ' · ' +
          candidate.bytes + ' bytes · archive unopened';
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = candidate.evidence.directory === 'redirect-withheld'
          ? 'Directory check stopped at a storage redirect' : 'Directory uninspected';
        const rights = document.createElement('p');
        rights.textContent = 'DOI ' + candidate.article.doi + ' · DataCite lists ' +
          candidate.article.dataCiteDeclaration.identifier + ' for the article. ' +
          'File permissions and redistribution remain unverified.';
        const missing = document.createElement('p');
        missing.textContent = 'Reference only. The calculation, site mapping, orbital basis and spin convention are unknown.';
        details.append(summary, rights, missing);
        source.append(details);
      } else {
        source.textContent = 'No matching filename in the retained method index';
      }
      row.append(source);
      const actionCell = document.createElement('td');
      const select = document.createElement('button');
      select.type = 'button';
      select.textContent = 'Use exact record';
      select.setAttribute('aria-label', 'Use exact retained record ' + choice.structureId);
      select.addEventListener('click', () => useElectronicChooserRecord(choice, result.output.id));
      actionCell.append(select);
      row.append(actionCell);
      body.append(row);
    }
    el('electronic-chooser-status').textContent = result.coverage.scoped + ' exact records in this scope · ' +
      result.coverage.methodMatches + ' filename matches · 0 models admitted. Choosing a record does not inspect or open an archive.';
  }
  function inspectRetainedElectronicChooser(input, signal) {
    return chooseRetainedElectronicOutput(input, async () => ({ rows: choices, elements: structureElements }), signal);
  }
  async function refreshElectronicChooser() {
    if (!choices.length && !(await load())) return;
    electronicChooserRequest?.abort();
    const request = electronicChooserRequest = new AbortController();
    const token = ++electronicChooserGeneration;
    const input = electronicChooserInput();
    el('electronic-chooser-status').textContent = 'Checking the current retained metadata scope…';
    try {
      const result = await inspectRetainedElectronicChooser(input, request.signal);
      if (request.signal.aborted || token !== electronicChooserGeneration ||
          JSON.stringify(input) !== JSON.stringify(electronicChooserInput())) return;
      showElectronicChooser(result);
    } catch (error) {
      if (request.signal.aborted || token !== electronicChooserGeneration) return;
      electronicChooserResult = undefined;
      el('electronic-chooser-rows').replaceChildren();
      el('electronic-chooser-description').textContent = '';
      const code = ['CANCELLED', 'VALIDATION_FAILED', 'RESOURCE_LIMIT', 'DATA_CORRUPT'].includes(error?.code)
        ? error.code : 'UNCLASSIFIED';
      el('electronic-chooser-status').textContent = 'Chooser unavailable · ' + code + '. No archive was opened.';
    } finally {
      if (electronicChooserRequest === request) electronicChooserRequest = undefined;
    }
  }
  async function useElectronicChooserRecord(choice, outputId) {
    if (!electronicChooserResult || !choices.length && !(await load())) return;
    const needsSuppliedMetadata = electronicChooserResult.output.availability === 'needs-supplied-metadata';
    if (!electronicChooserResult.choices.some(row => row.structureId === choice.structureId) ||
        !choices.some(row => row.structureId === choice.structureId)) {
      clearElectronicChooser('Exact record is not in the current loaded scope. Refresh after changing filters; no substitute was selected.');
      return;
    }
    const structure = el('structure');
    if (![...structure.options].some(option => option.value === choice.structureId)) {
      clearElectronicChooser('Exact record is not present in the current structure selector. No formula match or substitute was selected.');
      return;
    }
    structure.value = choice.structureId;
    structure.dispatchEvent(new Event('input'));
    const reviewMode = ({ 'orbital-coverage': 'coverage', 'transport-review': 'transport', 'subspace-review': 'subspace' })[outputId];
    if (reviewMode) {
      el('periodic-coverage').open = true;
      el('periodic-review-kind').value = reviewMode;
      el('periodic-coverage-input').focus();
    }
    const capability = ({ orbital: 'orbital', density: 'density', spectrum: 'spectrum', motion: 'motion' })[outputId];
    if (capability && needsSuppliedMetadata) {
      el('capability-output').value = capability;
      el('capability-output').dispatchEvent(new Event('change'));
      routeCapability();
    }
    el('electronic-chooser-status').textContent = 'Exact structure ID selected: ' + choice.structureId +
      (reviewMode ? ' · exact-selection ' + reviewMode + ' review input focused; caller supplied evidence is still required.' :
        capability ? ' · existing ' + capability + ' input focused; supplied evidence is still required.' :
        ' · this output has no supported metadata-input handoff. Nothing was calculated.');
  }
  let inspection, reviewedText, studies;
  function compareSaved() {
    const panel = el('saved-comparison');
    panel.replaceChildren();
    if (!studies || !displayed?.current || displayed.current !== host.current() ||
        displayed.current.state.project.revision !== displayed.rev || displayed.token !== generation) return;
    const live = displayed.result;
    const input = live.result.inputs.projection;
    const indices = input.operatorInput.millerIndices;
    if (!studies.length) panel.textContent = 'No saved plane studies.';
    for (const entry of studies) {
      const row = document.createElement('p');
      panel.append(row);
      if (entry.status !== 'integrity-checked-untrusted') {
        row.textContent = 'Invalid record excluded.';
        continue;
      }
      const { selection, observation, baseRevision, sha256 } = entry.record;
      const id = selection.structureId.split(':').at(-2);
      const sameSelection = selection.structureId === input.structureId &&
        canonical(selection.millerIndices) === canonical(indices);
      const saved = observation.result;
      let outcome = 'Different selection. Comparison skipped.';
      if (sameSelection) {
        if (saved.inputsSHA256 !== live.result.inputsSHA256 || saved.definitionSHA256 !== live.result.definitionSHA256)
          outcome = 'Source, inputs or method differ. Comparison skipped.';
        else if (canonical(observation) === canonical(live))
          outcome = 'Exact observation match with the current calculation.';
        else
          outcome = 'Observation differs. Saved spacing ' + saved.outputs[0].artifact.value.plane.dSpacingAngstrom +
            ' Å, current spacing ' + live.result.outputs[0].artifact.value.plane.dSpacingAngstrom + ' Å.';
      }
      row.textContent = id + ' (' + selection.millerIndices.join(', ') + ') · base revision ' + baseRevision +
        ' · ' + sha256.slice(0, 12) + ' · ' + outcome;
    }
  }
  function resetInspection() {
    inspection?.abort();
    inspection = undefined;
    reviewedText = undefined;
    el('prepare-restore').disabled = true;
    el('inspection').textContent = '';
    el('inspection-status').textContent = '';
    el('inspect').disabled = !el('package').value.trim();
  }
  let eligibilityGeneration = 0, eligibilityReport;
  function clearEligibilityHints() {
    el('eligibility-sites').textContent = '';
    el('eligibility-checks').textContent = '';
  }
  const clear = () => { generation++; controller?.abort(); controller = undefined; prepared = undefined; displayed = undefined;
    clearSpectralDensity();
    el('saved-comparison').replaceChildren();
    eligibilityGeneration++; eligibilityReport = undefined;
    clearEligibilityHints();
    el('eligibility-report').textContent = '';
    el('eligibility-status').textContent = 'Selection changed. Run an explicit eligibility inspection.';
    syncRetainedSelectionActions({ structureId: el('structure').value, choices,
      inspectCell: el('inspect-cell'), inspectEligibility: el('inspect-eligibility') });
    el('export-eligibility').disabled = true;
    if (el('comparison-export')) el('comparison-export').value = '';
    el('preview').textContent = ''; el('result').textContent = ''; el('run').disabled = true; el('save').disabled = true; };
  let choices = [];
  let structureElements = new Map();
  let coverage = [], screenedIndices, comparing = false, comparisonInterrupted = false, historyGeneration = 0;
  const comparisonHistoryKey = 'crystal-developer:retained-plane-history:v1';
  function stopComparison() {
    if (!comparing) return;
    comparing = false;
    comparisonInterrupted = true;
    for (const row of coverage) if (row.state === 'dispatched') row.state = 'cancelled';
    if (screenedIndices) for (const row of coverage) setHistoryComparison(row, screenedIndices);
    const completed = coverage.filter(row => row.state === 'completed').length;
    const cancelled = coverage.filter(row => row.state === 'cancelled').length;
    const pending = coverage.filter(row => row.applicable && row.state === 'pending').length;
    el('comparison').textContent = completed
      ? 'Comparison stopped · ' + completed + ' completed retained · ' + cancelled + ' cancelled · ' + pending + ' pending. Explicitly retain or calculate again.'
      : cancelled
        ? 'Comparison stopped · no completed rows · ' + cancelled + ' cancelled · ' + pending + ' pending. No result is available to retain.'
        : 'Comparison stopped before any row was dispatched. No result is available to retain.';
    listCoverage();
    el('compare').disabled = !coverage.some(row => row.state === 'pending' || row.state === 'cancelled');
    el('retain-comparison').disabled = !coverage.some(row => row.state === 'completed');
  }
  function resetCoverage() {
    coverage = [];
    comparing = false;
    comparisonInterrupted = false;
    screenedIndices = undefined;
    el('comparison').textContent = '';
    if (el('comparison-export')) el('comparison-export').value = '';
    el('compare').disabled = true;
    el('retain-comparison').disabled = true;
    el('restore-comparison').disabled = true;
    el('screen-panel').hidden = true;
    el('screen-summary').textContent = '';
    el('screen-rows').replaceChildren();
    el('eligible-only').checked = false;
    el('screen').disabled = !choices.length;
  }
  function exportComparisonRows() {
    const output = el('comparison-export');
    if (!output || !coverage.length || !screenedIndices || comparing) return;
    const rows = coverage.map(row => {
      const status = !row.applicable ? 'excluded' : row.state === 'completed' ? 'completed' :
        row.state === 'failed' ? 'failed' : row.state === 'cancelled' ? 'cancelled' : 'withheld';
      return { structureId: row.choice.structureId,
        source: row.source ?? null,
        sourceHash: row.source?.structureSHA256 ?? null, bindingSHA256: row.binding ?? null,
        millerIndices: [...screenedIndices], status,
        reason: status === 'excluded' ? row.reason : status === 'failed' ? 'operator-failed' :
          status === 'cancelled' ? 'comparison-cancelled-after-dispatch' :
          status === 'withheld' ? (comparisonInterrupted ? 'comparison-cancelled-before-dispatch' : 'operator-not-run') : null,
        inputs: !row.applicable ? null : row.state === 'completed' ? row.inputs : { projection: row.projection },
        output: row.state === 'completed' ? row.output : null };
    });
    output.value = JSON.stringify({ schema: 'retained-plane-comparison-rows@1',
      scope: 'read-only retained-source-cell plane geometry', pack: retainedPack,
      millerIndices: [...screenedIndices], rows }, null, 2);
  }
  function setHistoryComparison(row, indices) {
    const prior = row.historyRecord;
    if (!prior) { delete row.historyComparison; return; }
    const current = { structureId: row.choice.structureId, millerIndices: [...indices],
      sourceBinding: row.binding ?? null, state: row.state, distance: row.distance ?? null,
      unit: row.state === 'completed' ? 'angstrom' : null, digest: row.digest ?? null };
    const comparison = { structureId: row.choice.structureId, millerIndices: [...indices],
      sourceBinding: row.binding ?? null, unit: prior.unit ?? 'angstrom', previousState: prior.state,
      currentState: row.state, previousDistance: prior.distance ?? null, previousDigest: prior.digest ?? null,
      currentDistance: current.distance, currentDigest: current.digest };
    if (prior.structureId !== current.structureId || canonical(prior.millerIndices) !== canonical(current.millerIndices) ||
        prior.sourceBinding !== current.sourceBinding || prior.unit !== 'angstrom') {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'source-selection-binding-changed' };
    } else if (!row.applicable) {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'excluded-no-plane-result' };
    } else if (prior.state !== 'completed') {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'previous-' + prior.state };
    } else if (row.state !== 'completed') {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'current-' + row.state };
    } else {
      const exact = prior.distance === current.distance && prior.digest === current.digest;
      row.historyComparison = { ...comparison, state: exact ? 'matched' : 'different',
        reason: exact ? 'exact-distance-and-artifact-match' : 'distance-or-artifact-differs' };
    }
  }
  function listCoverage() {
    const body = el('screen-rows');
    body.replaceChildren();
    for (const { choice, applicable, reason, state, distance, digest, history, historyRecord, historyComparison } of coverage) {
      if (el('eligible-only').checked && !applicable) continue;
      const row = body.insertRow();
      row.dataset.structureId = choice.structureId;
      row.dataset.applicable = String(applicable);
      row.dataset.state = state;
      if (historyComparison) row.dataset.historyCheck = historyComparison.state;
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = choice.formula + ' · ' + choice.id;
      row.append(label);
      row.insertCell().textContent = String(choice.sites);
      row.insertCell().textContent = applicable ? 'Eligible' : reason;
      const spacing = row.insertCell();
      spacing.textContent = !applicable ? 'Excluded' : state === 'completed' ? String(distance)
        : state === 'failed' ? 'Calculation failed' : state === 'cancelled' ? 'Cancelled; eligible to retry'
          : state === 'dispatched' ? 'Calculating' : 'Pending';
      if (digest) {
        const evidence = document.createElement('details');
        const label = document.createElement('summary');
        label.textContent = 'Artifact hash';
        evidence.append(label, document.createTextNode(digest));
        spacing.append(evidence);
      }
      if (history) {
        const prior = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Untrusted retained history';
        prior.append(summary, document.createTextNode('Prior display: ' + history.distance + ' Å · artifact ' + history.digest +
          '. This record is not resumed or used as calculation evidence.'));
        spacing.append(prior);
      } else if (historyRecord) {
        const prior = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Untrusted retained history: ' + historyRecord.state;
        prior.append(summary, document.createTextNode(choice.structureId + ' · [' + historyRecord.millerIndices.join(', ') +
          '] · source binding ' + (historyRecord.sourceBinding ?? 'unavailable') + ' · ' + historyRecord.state +
          ' has no completed distance. This record is not resumed or used as calculation evidence.'));
        spacing.append(prior);
      }
      if (historyComparison) {
        const check = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Recalculation check: ' + historyComparison.state;
        const previous = historyComparison.previousState === 'completed'
          ? 'previous ' + historyComparison.previousDistance + ' Å · artifact ' + historyComparison.previousDigest
          : 'previous state ' + historyComparison.previousState + ' · no completed distance';
        const current = historyComparison.currentState === 'completed'
          ? 'current ' + historyComparison.currentDistance + ' Å · artifact ' + historyComparison.currentDigest
          : 'current state ' + historyComparison.currentState + ' · no completed distance';
        check.append(summary, document.createTextNode(choice.structureId + ' · [' + historyComparison.millerIndices.join(', ') +
          '] · source binding ' + (historyComparison.sourceBinding ?? 'unavailable') + ' · unit angstrom · ' + previous + ' · ' +
          current + ' · ' + historyComparison.reason + '.'));
        spacing.append(check);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Select ' + choice.id;
      button.onclick = () => {
        el('structure').value = choice.structureId;
        el('structure').dispatchEvent(new Event('input'));
        el('structure').focus();
      };
      row.insertCell().append(button);
    }
  }
  async function retainComparisonHistory() {
    if (!coverage.length || comparing || !screenedIndices) return;
    const token = historyGeneration, batch = coverage, indices = screenedIndices;
    const body = {
      schema: 'retained-plane-history@3',
      projectId: host.current()?.state.project.id ?? null,
      pack: retainedPack,
      millerIndices: screenedIndices,
      rows: await Promise.all(coverage.map(async ({ choice, applicable, reason, binding, state, distance, digest }) => ({
        structureId: choice.structureId, sites: choice.sites, applicable, reason: reason ?? null,
        binding: binding ?? null, state, distance: distance ?? null, digest: digest ?? null,
        unit: state === 'completed' ? 'angstrom' : null,
        valueBindingSHA256: state === 'completed'
          ? await sha256Text(canonical({ schema: 'retained-plane-history-result@2', distance, unit: 'angstrom', artifactSHA256: digest }))
          : null
      })))
    };
    try {
      const text = JSON.stringify({ body, sha256: '' });
      if (text.length > 65536) throw Error('History exceeds the local 64 KiB limit.');
      // The envelope digest covers the exact canonical body; it detects accidental edits, not a malicious local author.
      const digest = await sha256Text(canonical(body));
      if (token !== historyGeneration || batch !== coverage || indices !== screenedIndices) return;
      const saved = JSON.stringify({ body, sha256: digest });
      if (saved.length > 65536) throw Error('History exceeds the local 64 KiB limit.');
      localStorage.setItem(comparisonHistoryKey, saved);
      el('comparison').textContent = 'Comparison history retained in this browser profile. Saved values remain untrusted and will not be resumed.';
      status('Local history saved. Reinspect it after restoring the same catalogue selection.');
    } catch (error) {
      if (token === historyGeneration) status(error?.message === 'History exceeds the local 64 KiB limit.'
        ? 'Local history exceeds the 64 KiB limit and was not saved.'
        : 'Local comparison history could not be saved.');
    }
  }
  async function inspectComparisonHistory() {
    if (!coverage.length || !screenedIndices || comparing) return;
    const token = historyGeneration, batch = coverage, indices = screenedIndices;
    let text;
    try { text = localStorage.getItem(comparisonHistoryKey); }
    catch {
      if (token === historyGeneration && batch === coverage && indices === screenedIndices)
        status('Local history storage is unavailable. Nothing was inspected or resumed.');
      return;
    }
    try {
      if (!text || text.length > 65536) throw Error();
      const envelope = JSON.parse(text);
      if (!envelope || typeof envelope !== 'object' || !envelope.body || !/^[a-f0-9]{64}$/.test(envelope.sha256)) throw Error();
      const body = envelope.body;
      const historyVersion = body.schema === 'retained-plane-history@3' ? 3 : body.schema === 'retained-plane-history@2' ? 2 : 0;
      if (!historyVersion || body.projectId !== (host.current()?.state.project.id ?? null) ||
          canonical(body.pack) !== canonical(retainedPack) || canonical(body.millerIndices) !== canonical(screenedIndices) ||
          !Array.isArray(body.rows) || body.rows.length !== coverage.length ||
          await sha256Text(canonical(body)) !== envelope.sha256 || token !== historyGeneration ||
          batch !== coverage || indices !== screenedIndices) throw Error();
      const byId = new Map(body.rows.map(row => [row.structureId, row]));
      if (byId.size !== coverage.length || coverage.some(row => !byId.has(row.choice.structureId))) throw Error();
      // Reject stale source-site summaries before reopening the catalogue for verification.
      if (coverage.some(row => byId.get(row.choice.structureId)?.sites !== row.choice.sites)) throw Error();
      const ctx = capture();
      status('Checking retained history against the current source cells…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid() || token !== historyGeneration || batch !== coverage || indices !== screenedIndices) return;
      const verified = await projectVerifiedRetainedGeometry(catalogue, {
        structureIds: coverage.map(row => row.choice.structureId), millerIndices: screenedIndices
      }, ctx.signal);
      if (!ctx.valid() || token !== historyGeneration || batch !== coverage || indices !== screenedIndices ||
          verified.operatorExecution !== 'not-run' || verified.entries.length !== coverage.length) return;
      for (const [i, current] of coverage.entries()) {
        const saved = byId.get(current.choice.structureId), now = verified.entries[i];
        const eligible = now.status === 'projected';
        checkPack(ctx.current, now.source?.pack);
        const invalidState = !['completed','failed','pending','cancelled','excluded'].includes(saved?.state) ||
          (eligible && saved?.state === 'excluded') || (!eligible && saved?.state !== 'excluded');
        const unit = historyVersion === 3 ? saved?.unit : (saved?.state === 'completed' ? 'angstrom' : null);
        const valueBinding = saved?.state === 'completed'
          ? await sha256Text(canonical(historyVersion === 3
            ? { schema: 'retained-plane-history-result@2', distance: saved.distance, unit, artifactSHA256: saved.digest }
            : { schema: 'retained-plane-history-result@1', distance: saved.distance, artifactSHA256: saved.digest })) : null;
        const invalidResult = saved?.state === 'completed'
          ? !Number.isFinite(saved.distance) || saved.distance <= 0 || !/^[a-f0-9]{64}$/.test(saved.digest) ||
            unit !== 'angstrom' || valueBinding !== saved.valueBindingSHA256
          : saved?.distance !== null || saved?.digest !== null || saved?.valueBindingSHA256 !== null ||
            (historyVersion === 3 && saved?.unit !== null);
        if (!saved || now.structureId !== current.choice.structureId || saved.sites !== current.choice.sites ||
            saved.applicable !== eligible || saved.reason !== (current.reason ?? null) ||
            saved.binding !== (now.bindingSHA256 ?? null) || invalidState || invalidResult ||
            (eligible && !/^[a-f0-9]{64}$/.test(saved.binding))) throw Error();
      }
      coverage.forEach(row => {
        const saved = byId.get(row.choice.structureId);
        row.historyRecord = { structureId: saved.structureId, millerIndices: [...body.millerIndices],
          sourceBinding: saved.binding ?? null, state: saved.state, distance: saved.distance,
          unit: historyVersion === 3 ? saved.unit : saved.state === 'completed' ? 'angstrom' : null, digest: saved.digest };
        row.history = saved.state === 'completed' ? { distance: saved.distance, unit: row.historyRecord.unit, digest: saved.digest } : undefined;
        delete row.historyComparison;
      });
      listCoverage();
      el('compare').disabled = !coverage.some(row => row.applicable && (row.historyRecord || row.state !== 'completed'));
      el('comparison').textContent = 'History identity matched. Prior results are untrusted and inert; existing live values are preserved. Choose Calculate to recompute every eligible row and compare exact values.';
      status('History inspected. No calculation ran.');
    } catch {
      if (token === historyGeneration && batch === coverage && indices === screenedIndices)
        status('History rejected. Its format, source, selection, structure identity or integrity did not match this screen.');
    }
  }
  function forgetComparisonHistory() {
    historyGeneration++;
    let removed = false;
    try { localStorage.removeItem(comparisonHistoryKey); removed = localStorage.getItem(comparisonHistoryKey) === null; }
    catch {}
    for (const row of coverage) { delete row.history; delete row.historyRecord; delete row.historyComparison; }
    listCoverage();
    el('comparison').textContent = removed ? 'Retained comparison history forgotten from this browser profile.'
      : 'Retained history display cleared; browser storage removal could not be confirmed.';
    status(removed ? 'Retained comparison history forgotten. Live comparison values remain on screen.'
      : 'Local history storage is unavailable. Retained display cleared; live comparison values remain on screen.');
  }
  async function screenPlane() {
    clear();
    resetCoverage();
    const millerIndices = ['h','k','l'].map(part => el(part).valueAsNumber);
    const requested = matchingStructures();
    if (choices.length && !requested.length) { status('No structures match the current filters.'); return; }
    if (!requested.length || millerIndices.some(x => !Number.isSafeInteger(x))) {
      status('Load structures and enter three integer indices.'); return;
    }
    let ctx;
    try {
      ctx = capture();
      status('Checking the matching cells…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const projected = await projectVerifiedRetainedGeometry(catalogue, {
        structureIds: requested.map(item => item.structureId), millerIndices
      }, ctx.signal);
      if (!ctx.valid()) return;
      if (projected.operatorExecution !== 'not-run' || projected.entries.length !== requested.length)
        throw Error('Incomplete screening result.');
      const rows = projected.entries.map((item, i) => {
        if (item.structureId !== requested[i].structureId || !item.source) throw Error('Cell identity unavailable.');
        checkPack(ctx.current, item.source.pack);
        return { choice: requested[i], applicable: item.status === 'projected', reason: item.reason ?? item.status,
          binding: item.bindingSHA256, source: item.source ?? null, projection: item.status === 'projected' ? item : null,
          state: item.status === 'projected' ? 'pending' : 'excluded' };
      });
      coverage = rows;
      screenedIndices = millerIndices;
      el('compare').disabled = !projected.counts.eligible;
      el('restore-comparison').disabled = !projected.counts.eligible;
      el('comparison').textContent = 'Each cell uses its own lattice basis. Comparison does not save studies.';
      listCoverage();
      el('screen-summary').textContent = projected.counts.eligible + ' of ' + requested.length +
        ' cells support plane [' + millerIndices.join(', ') + ']. No calculation has run.';
      el('screen-panel').hidden = false;
      status('Choose a cell, then check its applicability before calculating.');
    } catch (error) {
      if (!ctx || ctx.valid()) {
        resetCoverage();
        status(error?.code === 'VALIDATION_FAILED' ? 'Enter primitive integer indices from −20 to 20. The all-zero plane is invalid.'
          : 'Plane input screening unavailable.');
      }
    }
  }
  async function comparePlanes() {
    if (comparing || !screenedIndices || !coverage.length) return;
    clear();
    const comparingHistory = coverage.some(row => row.historyRecord);
    for (const row of coverage) {
      if (row.applicable && (comparingHistory || row.state === 'cancelled')) {
        row.state = 'pending'; delete row.distance; delete row.digest; delete row.inputs; delete row.output;
      }
    }
    const comparisonIndices = screenedIndices;
    for (const row of coverage) {
      delete row.historyComparison;
      // Excluded structures have no producer dispatch, but their retained
      // history still needs an explicit unknown result for this comparison.
      if (!row.applicable) setHistoryComparison(row, comparisonIndices);
    }
    comparisonInterrupted = false;
    const ctx = capture(), batch = coverage, indices = screenedIndices;
    const active = () => ctx.valid() && batch === coverage &&
      indices.every((index, i) => index === el(['h','k','l'][i]).valueAsNumber);
    comparing = true;
    el('compare').disabled = true;
    el('screen-summary').textContent = batch.filter(row => row.applicable).length + ' of ' + batch.length +
      ' eligible for [' + indices.join(', ') + '].';
    el('comparison').textContent = 'Calculating eligible rows. Cancel to retain the completed values on screen.';
    try {
      const catalogue = await host.openCatalogue();
      for (const row of batch) {
        if (!active()) return;
        if (row.state !== 'pending') continue;
        const structureId = row.choice.structureId;
        status('Calculating plane for ' + row.choice.id + '…');
        row.state = 'dispatched';
        listCoverage();
        try {
          const study = await runRetainedPlaneStudy(catalogue, { structureId, millerIndices: indices }, ctx.signal);
          if (!active()) return;
          const projection = study.result.inputs.projection;
          checkPack(ctx.current, projection.source.pack);
          if (projection.bindingSHA256 !== row.binding || projection.structureId !== structureId) throw Error('Binding mismatch.');
          const output = study.result.outputs[0].artifact;
          row.distance = output.value.plane.dSpacingAngstrom;
          row.digest = output.sha256;
          row.inputs = study.result.inputs;
          row.output = output;
          row.state = 'completed';
          setHistoryComparison(row, indices);
        } catch {
          if (!active()) return;
          row.state = 'failed';
          setHistoryComparison(row, indices);
        }
        listCoverage();
      }
      if (!active()) return;
      const count = state => batch.filter(row => row.state === state).length;
      el('comparison').textContent = count('completed') + ' completed · ' + count('excluded') +
        ' excluded · ' + count('failed') + ' failed. Each spacing uses the selected source basis.';
      status('Comparison complete. Select and run an individual plane to save a study.');
    } catch {
      if (active()) status('Catalogue unavailable for comparison.');
    } finally {
      if (batch === coverage && ctx.valid()) {
        comparing = false;
        el('compare').disabled = !batch.some(row => row.state === 'pending');
        el('retain-comparison').disabled = false;
        exportComparisonRows();
      }
    }
  }
  let referenceCell, referenceBinding, cellCheckGeneration = 0;
  let orbitalSelection;
  let projection, orbitalEvidence, densityEvidence, spectralEvidence, motionEvidence;
  let lastElectronicIdentity, invalidationPreview, invalidationGuard, invalidationRequest, invalidationGeneration = 0;
  let invalidationPending = false, invalidationBlockReason;
  const freshElectronicOutputs = new Map();
  const trackedElectronicInputs = new Map();
  let densityGeneration = 0;
  let spectralGeneration = 0;
  const projectionFields = ['projection-k','projection-spin','projection-band','projection-site','projection-orbital'];
  function exactElectronicIdentity(selection = activeBasis()) {
    if (!selection) return undefined;
    try {
      return retainedElectronicStudyIdentity({ projectId: selection.project?.state.project.id ?? 'project-free',
        projectRevision: selection.projectRevision ?? 0, structureId: selection.structure.id,
        structureSHA256: selection.structureSHA256, packSHA256: selection.pack?.manifestSHA256 });
    } catch { return undefined; }
  }
  function projectionSelectionText() {
    return JSON.stringify(projectionFields.map(part => [part, el(part).value]));
  }
  function spectralSelectionText() {
    return JSON.stringify([el('spectral-from').value, el('spectral-to').value]);
  }
  function outputRetention(outputId) {
    const nodeId = retainedElectronicOutputNode(outputId);
    if (!nodeId) return { status: 'not-supported' };
    if (invalidationPending) return { status: 'preview-pending', reason: 'Wait for the exact dependency preview before reuse.' };
    const current = exactElectronicIdentity();
    if (!current) return { status: 'stale', code: 'STALE_SELECTION', reason: 'Exact retained study identity is unavailable.' };
    const freshIdentity = freshElectronicOutputs.get(outputId);
    if (freshIdentity) return retainedElectronicFreshnessForIdentity(freshIdentity, current);
    if (invalidationBlockReason) return { status: 'stale', code: 'INVALIDATION_UNAVAILABLE', reason: invalidationBlockReason };
    if (!invalidationGuard) return { status: 'no-declared-edit' };
    if (JSON.stringify(current) !== JSON.stringify(invalidationGuard.studyIdentity))
      return { status: 'stale', code: 'STALE_SELECTION', reason: 'The exact project, structure, source hash or pack identity changed.' };
    try { return checkMultiChainNodeRetention(invalidationGuard.plan, nodeId, invalidationGuard.definitionSHA256); }
    catch (error) { return { status: 'stale', code: error?.code ?? 'STALE_DEPENDENCY', reason: error?.message ?? 'Stale output reuse is refused.' }; }
  }
  function showElectronicInvalidation(preview, transition) {
    invalidationPreview = preview;
    invalidationGuard = preview;
    const body = el('electronic-invalidation-rows');
    body.replaceChildren();
    const identity = preview.studyIdentity;
    const selectedAfter = transition?.afterStructureId ?? identity.structureId;
    el('electronic-invalidation-status').textContent = 'Stale preview for project ' + identity.projectId + ' revision ' +
      identity.projectRevision + ' · exact structure ' + identity.structureId + ' · source SHA-256 ' + identity.structureSHA256 +
      ' · selected after edit ' + selectedAfter + (selectedAfter === identity.structureId ? '' :
        ' (new source SHA awaits exact cell inspection)') + ' · edit ' + preview.edit.input + ' · value SHA-256 ' +
      preview.edit.beforeSHA256 + ' → ' + preview.edit.afterSHA256 + ' · no calculation performed.';
    for (const item of preview.plan.invalidated) {
      const row = document.createElement('li');
      row.textContent = 'Stale; reuse refused · ' + item.nodeId + ' · ' + item.reasons.map(reason =>
        reason.input + ': ' + reason.reason).join('; ');
      body.append(row);
    }
    for (const [outputId, retention] of Object.entries(preview.retention)) {
      if (retention.status !== 'independent-of-declared-input-changes') continue;
      const row = document.createElement('li');
      row.textContent = 'Independent branch preserved · ' + outputId + ' · exact definition unchanged; artifact integrity recheck required before reuse.';
      body.append(row);
    }
    if (!preview.plan.invalidated.length) {
      const row = document.createElement('li');
      row.textContent = 'No declared outputs depend on this edit. Existing outputs still require an exact identity and artifact integrity check.';
      body.append(row);
    }
  }
  async function previewElectronicInputEdit(inputId, afterValue, afterStructureId) {
    const beforeValue = trackedElectronicInputs.get(inputId) ?? '';
    trackedElectronicInputs.set(inputId, afterValue);
    if (beforeValue === afterValue) return;
    invalidationRequest?.abort();
    const request = invalidationRequest = new AbortController();
    const token = ++invalidationGeneration;
    freshElectronicOutputs.clear();
    invalidationPending = true;
    invalidationBlockReason = 'Dependency preview is pending; output reuse is temporarily refused.';
    const cancel = el('electronic-invalidation-cancel');
    cancel.disabled = false;
    el('electronic-invalidation-status').textContent = 'Building a shared typed dependency preview for the exact edited input…';
    const sourceIdentity = exactElectronicIdentity() ?? lastElectronicIdentity;
    if (!sourceIdentity) {
      invalidationPending = false;
      invalidationBlockReason = 'Exact retained source identity is unavailable; outputs cannot be reused until it is re-inspected.';
      if (token === invalidationGeneration) {
        el('electronic-invalidation-rows').replaceChildren();
        el('electronic-invalidation-status').textContent = 'Dependency preview unavailable until an exact retained cell source hash is inspected. Existing mismatched outputs remain unavailable; no reuse is permitted.';
      }
      if (invalidationRequest === request) { invalidationRequest = undefined; cancel.disabled = true; }
      return;
    }
    try {
      const [beforeSHA256, afterSHA256] = await Promise.all([sha256Text(beforeValue), sha256Text(afterValue)]);
      const preview = await planRetainedElectronicInputEdit(sourceIdentity, { input: inputId, beforeSHA256, afterSHA256 }, request.signal);
      if (request.signal.aborted || token !== invalidationGeneration) return;
      invalidationPending = false;
      invalidationBlockReason = undefined;
      freshElectronicOutputs.clear();
      for (const item of preview.plan.invalidated) {
        for (const [outputId, nodeId] of Object.entries({ projection: 'projection', density: 'densityView',
          spectrum: 'spectrumView', motion: 'motion', eligibility: 'eligibility', plane: 'planeGeometry', transport: 'transportView' }))
          if (nodeId === item.nodeId) freshElectronicOutputs.delete(outputId);
      }
      showElectronicInvalidation(preview, { afterStructureId });
    } catch (error) {
      if (!request.signal.aborted && token === invalidationGeneration) {
        invalidationPending = false;
        invalidationBlockReason = error?.message ?? 'Typed dependency preview failed closed.';
        el('electronic-invalidation-rows').replaceChildren();
        el('electronic-invalidation-status').textContent = error?.code === 'CANCELLED'
          ? 'Dependency preview cancelled; stale reuse remains refused.'
          : 'Dependency preview unavailable · ' + (error?.code ?? 'UNCLASSIFIED') + '. Stale reuse remains refused.';
      }
    } finally {
      if (invalidationRequest === request) { invalidationRequest = undefined; cancel.disabled = true; }
    }
  }
  function trackElectronicInput(part, inputId) {
    const field = el(part);
    trackedElectronicInputs.set(inputId, field.value);
    field.addEventListener('input', () => { void previewElectronicInputEdit(inputId, field.value,
      inputId === 'structure' ? field.value : undefined); });
    field.addEventListener('change', () => { void previewElectronicInputEdit(inputId, field.value,
      inputId === 'structure' ? field.value : undefined); });
  }
  function markElectronicOutputFresh(outputId) {
    const identity = exactElectronicIdentity();
    if (identity) freshElectronicOutputs.set(outputId, identity);
    else freshElectronicOutputs.delete(outputId);
  }
  function cancelElectronicInvalidationPreview() {
    if (invalidationPending) invalidationBlockReason = 'Dependency preview was cancelled; outputs require explicit reinspection before reuse.';
    invalidationPending = false;
    invalidationGeneration++;
    invalidationRequest?.abort();
    invalidationRequest = undefined;
    el('electronic-invalidation-cancel').disabled = true;
    el('electronic-invalidation-status').textContent = 'Pending preview cancelled. Existing invalidation checks remain active; stale reuse was not re-enabled.';
  }
  function resetElectronicInvalidationPreview() {
    cancelElectronicInvalidationPreview();
    invalidationPreview = undefined;
    el('electronic-invalidation-rows').replaceChildren();
    el('electronic-invalidation-status').textContent = 'Preview display reset. Existing output guards remain active; inspect the current exact identity and supplied input before reuse.';
  }
  function clearDensity(message = 'No supplied state-density product checked.') {
    densityGeneration++;
    densityEvidence = undefined;
    el('density-samples').replaceChildren();
    el('density-plane-svg').replaceChildren();
    el('density-summary').textContent = '';
    el('density-status').textContent = message;
    refreshCapabilities();
  }
  function clearSpectralDensity(message = 'No supplied spectral interval checked.') {
    spectralGeneration++;
    spectralEvidence = undefined;
    el('spectral-rows').replaceChildren();
    el('spectral-summary').textContent = '';
    el('spectral-status').textContent = message;
    refreshCapabilities();
  }
  function clearMotion(message = 'No motion claim checked.') {
    motionEvidence = undefined;
    el('motion-values').replaceChildren();
    el('motion-status').textContent = message;
    refreshCapabilities();
  }
  function clearProjection() {
    resetPair?.('Selection or band evidence changed. Inspect the current projection again.');
    clearDensity();
    clearMotion();
    clearSpectralDensity();
    projection = undefined;
    orbitalEvidence = undefined;
    el('projection-controls').hidden = true;
    el('projection-meter').value = 0;
    el('projection-comparison').replaceChildren();
    el('projection-caption').textContent = '';
    el('projection-points').replaceChildren();
    el('projection-points-caption').textContent = '';
    for (const field of projectionFields) el(field).replaceChildren();
    for (const field of ['projection-status','projection-energy','projection-share','projection-evidence']) el(field).textContent = '';
    refreshCapabilities();
  }
  function activeBasis() {
    const selected = orbitalSelection, current = host.current();
    return selected && selected.structure.id === el('structure').value && current === selected.project &&
      current?.state.project.revision === selected.projectRevision ? selected : undefined;
  }
  periodicTransportControls = mountPeriodicTransportReviewControls(root, host, activeBasis, inspectPeriodicCoverage);
  function refreshCapabilities() {
    const selected = choices.find(row => row.structureId === el('structure').value);
    const currentBasis = activeBasis();
    el('inspect-periodic-coverage').disabled = !currentBasis;
    const projectionRetention = outputRetention('projection');
    const densityRetention = outputRetention('density');
    const spectrumRetention = outputRetention('spectrum');
    const motionRetention = outputRetention('motion');
    const canReuse = retention => ['no-declared-edit', 'freshly-rechecked'].includes(retention.status);
    const candidate = selected
      ? queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id }).row?.candidate
      : undefined;
    const boundProjection = projection && currentBasis && projection.selection === currentBasis;
    const report = boundProjection && canReuse(projectionRetention) ? projection.report : undefined;
    const v2 = report?.schema === 'declared-projected-bands@2';
    const hasCompleteGroup = v2 && Array.isArray(report.groups) && report.groups.length > 0;
    const context = [
      selected ? 'Current crystal: ' + selected.id + ' · ' + selected.formula + ' · ' + selected.sites + ' sites' : 'Current crystal: none selected',
      'Inspected source cell: ' + (currentBasis ? 'yes' : 'no'),
      'Archive index: ' + (candidate ? 'filename candidate only' : 'no filename candidate') + '; archive not opened',
      'Prerequisite inspection: ' + (eligibilityReport && eligibilityReport.report.selection.structureId === selected?.structureId
        ? eligibilityReport.report.decision + ' · ' + eligibilityReport.report.blockerCount + ' failed progress rows · ' +
          (eligibilityReport.report.referenceOnlyPrerequisites
            ? eligibilityReport.report.referenceOnlyPrerequisites.filter(row => row.state === 'unavailable').length + ' unresolved reference-only verification obligations'
            : 'reference-only obligations not evaluated (no exact candidate)')
        : 'not inspected for this selection'),
      'Electronic models admitted: 0'
    ];
    el('capability-context').textContent = context.join(' · ') + '.';
    const routes = {
      orbital: { target: 'projection-input', detail: report
        ? (v2 ? 'Ready · inspected user-supplied v2 total-spinor rows; site/orbital values are declared and unverified.'
          : 'Ready · inspected user-supplied v1 exclusive-diagonal rows; v1 has an explicit spin field.')
        : boundProjection && projectionRetention.status === 'independent-of-declared-input-changes'
          ? 'Preserved branch · re-inspect the exact supplied rows and basis before reuse. ' + projectionRetention.integrityRecheckRequired
        : currentBasis ? 'Needs input · declare a complete ordered orbital basis, then supply rows bound to this exact selection.'
          : 'Needs input · inspect the selected cell, then declare an ordered basis and source-bound band rows.' },
      group: { target: 'projection-input', detail: hasCompleteGroup
        ? 'Ready · supplied v2 projection includes explicitly complete degenerate groups; only their declared bounded sums are shown.'
        : 'Needs input · supply v2 rows with every member of a declared complete degenerate group. V1 rows do not establish this sum.' },
      density: { target: 'density-input', detail: densityEvidence && densityEvidence.selection === currentBasis
        && canReuse(densityRetention)
        ? 'Ready · supplied scalar single-state density metadata checked against the current v2 row and retained cell; unverified.'
        : densityEvidence && densityEvidence.selection === currentBasis && densityRetention.status === 'independent-of-declared-input-changes'
          ? 'Preserved branch · inspect the exact state-density input again before reuse.'
        : 'Needs input · supply a full-periodic-cell scalar single-state density and bind it to an inspected v2 row.' },
      spectrum: { target: 'spectral-product', detail: spectralEvidence && spectralEvidence.selection === currentBasis
        && canReuse(spectrumRetention)
        ? 'Ready · exact supplied pre-binned interval inspected for the current site and orbital; unverified.'
        : spectralEvidence && spectralEvidence.selection === currentBasis && spectrumRetention.status === 'independent-of-declared-input-changes'
          ? 'Preserved branch · inspect the exact spectral product and interval again before reuse.'
        : 'Needs input · supply a v2 total/partial spectrum, load exact eV edges, then choose an interval.' },
      motion: { target: 'motion-input', detail: motionEvidence && motionEvidence.selection === currentBasis
        && canReuse(motionRetention)
        ? 'Ready · supplied gradient/velocity arithmetic matched metadata; this is not a physical motion claim.'
        : motionEvidence && motionEvidence.selection === currentBasis && motionRetention.status === 'independent-of-declared-input-changes'
          ? 'Preserved branch · inspect the exact motion claim again before reuse.'
        : 'Needs input · supply a source-bound v2 motion claim for one selected row. No dynamics are run.' },
      transport: { target: 'spectral-product', detail: 'Withheld · sampled bands and supplied interval bins do not establish a bulk transport mesh, occupations or transport solver.' },
      dynamics: { target: 'motion-input', detail: 'Withheld · no native electron-dynamics solver is connected; metadata checks do not simulate motion.' }
    };
    const selectedOutput = el('capability-output').value;
    el('capability-status').textContent = routes[selectedOutput].detail;
    el('capability-route').disabled = !selected;
  }
  function routeCapability() {
    refreshCapabilities();
    const selected = choices.find(row => row.structureId === el('structure').value);
    if (!selected) { el('structure').focus(); return; }
    const part = ({ orbital: 'projection-input', group: 'projection-input', density: 'density-input',
      spectrum: 'spectral-product', motion: 'motion-input', transport: 'spectral-product', dynamics: 'motion-input' })[el('capability-output').value];
    const target = el(part), disclosure = target.closest('details');
    if (disclosure) disclosure.open = true;
    target.focus();
  }
  function displayProjection() {
    const selected = activeBasis();
    if (!projection || !selected || projection.selection !== selected) return clearProjection();
    const { report } = projection;
    if (report.status === 'unsupported') {
      clearProjection();
      el('projection-status').textContent = 'Unsupported projection metadata: ' + report.reason + '. No values displayed.';
      return;
    }
    const spinor = report.schema === 'declared-projected-bands@2';
    const options = (part, choices) => {
      const node = el(part), previous = node.value;
      node.replaceChildren(...choices.map(([value,label]) => new Option(label, value)));
      if (choices.some(([value]) => value === previous)) node.value = previous;
      return node.value;
    };
    const distinct = (part, values) => options(part, [...new Set(values)].map(value => [value,value]));
    const points = new Map();
    for (const entry of report.entries) {
      const key = JSON.stringify(entry.k);
      if (!points.has(key)) points.set(key, []);
      points.get(key).push(entry);
    }
    const k = distinct('projection-k', [...points.keys()]);
    const atPoint = points.get(k);
    const spinControl = el('projection-spin');
    spinControl.disabled = spinor;
    if (spinControl.closest('label')) spinControl.closest('label').hidden = spinor;
    let spin, channel;
    if (spinor) channel = atPoint;
    else {
      spin = distinct('projection-spin', atPoint.map(row => row.spin));
      channel = atPoint.filter(row => row.spin === spin);
    }
    const band = distinct('projection-band', channel.map(row => String(row.band)));
    const siteId = distinct('projection-site', report.basis.sites.map(site => site.siteId));
    const orbitals = report.basis.ordered.filter(item => item.siteId === siteId);
    const index = options('projection-orbital', orbitals.map(row => [String(row.orbitalIndex), row.orbitalIndex + ' · ' + row.label]));
    const query = { k: JSON.parse(k), ...(spinor ? {} : { spin }), band: Number(band), siteId, orbitalIndex: Number(index) };
    const item = report.basis.ordered.find(row => row.siteId === siteId && row.orbitalIndex === Number(index));
    const readSample = entry => {
      if (!spinor) return selectDeclaredBandShare(report, { ...query, k: entry.k, band: entry.band });
      const siteItems = report.basis.ordered.filter(row => row.siteId === siteId);
      const weight = entry.fractions[item.orbitalIndex - 1];
      const siteTotal = siteItems.reduce((sum,row) => sum + entry.fractions[row.orbitalIndex - 1], 0);
      const group = entry.degeneracyGroup && report.groups.find(row => row.id === entry.degeneracyGroup.id);
      const groupSiteTotal = group ? siteItems.reduce((sum,row) => sum + group.fractions[row.orbitalIndex - 1], 0) : undefined;
      return { energy: entry.energy, weight, siteTotal, total: entry.total, omittedWeight: entry.omittedWeight,
        group, groupSiteTotal };
    };
    const selectedEntry = channel.find(entry => entry.band === query.band);
    const sample = readSample(selectedEntry);
    el('projection-energy').textContent = sample.energy + ' eV relative to ' + report.energyZero;
    el('projection-share').textContent = spinor
      ? 'Selected row · band ' + selectedEntry.band + ' · total spinor orbital fraction ' + sample.weight +
        ' · selected-site row total ' + sample.siteTotal + ' · row total ' + sample.total +
        ' · omitted row weight ' + sample.omittedWeight + (sample.group
          ? ' · complete degenerate subspace (multiplicity ' + sample.group.multiplicity + ') · selected-site group sum ' +
            sample.groupSiteTotal + ' · group orbital sum ' + sample.group.fractions[item.orbitalIndex - 1] +
            ' · group total ' + sample.group.total + ' · omitted group weight ' + sample.group.omittedWeight
          : '') + '. No spin-axis decomposition or motion inference; individual-band fractions are not asserted gauge invariant.'
      : 'Orbital weight ' + sample.weight + ' · site total ' + sample.siteTotal +
        ' · declared total ' + sample.total + ' · unprojected remainder ' + sample.remainder;
    const share = sample.weight;
    el('projection-meter').value = share;
    const context = (spinor ? ' · total spinor · ' : ' · spin ' + spin + ' · ') + siteId + ' · orbital ' + item.orbitalIndex +
      ' (' + item.label + ') · relative to ' + report.energyZero;
    el('projection-caption').textContent = (spinor ? 'User-supplied row values at k = ' : 'Supplied bands at k = ') + k + context;
    el('projection-points-caption').textContent = (spinor ? 'User-supplied rows for band ' : 'Supplied k points for band ') + band + context;
    function appendSample(table, label, entry) {
      const row = table.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = label + (spinor ? ' (row)' : '') + (entry === selectedEntry ? ' (selected)' : '');
      row.append(heading);
      if (!entry) {
        const missing = row.insertCell();
        missing.colSpan = 4;
        missing.textContent = spinor ? 'No supplied row for this band and k point' : 'No supplied row for this band and spin';
        return;
      }
      const result = entry === selectedEntry ? sample : readSample(entry);
      for (const value of [result.energy, result.weight, result.siteTotal, spinor ? result.omittedWeight : result.remainder])
        row.insertCell().textContent = String(value);
    }
    const headers = root.querySelectorAll('[data-part="projection-comparison"], [data-part="projection-points"]');
    for (const body of headers) {
      const table = body.closest('table');
      const headings = table?.querySelectorAll('thead th');
      if (headings?.length === 5) {
        headings[2].textContent = spinor ? 'Spinor orbital fraction' : 'Orbital weight';
        headings[3].textContent = 'Selected-site total';
        headings[4].textContent = spinor ? 'Omitted row weight' : 'Unprojected';
      }
    }
    const comparison = el('projection-comparison');
    comparison.replaceChildren();
    for (const entry of channel) appendSample(comparison, String(entry.band), entry);
    const pointTable = el('projection-points');
    pointTable.replaceChildren();
    for (const [key, rows] of points)
      appendSample(pointTable, key, rows.find(entry => (spinor || entry.spin === spin) && entry.band === query.band));
    el('projection-evidence').textContent = spinor
      ? 'User-supplied source evidence · calculation ' + report.sourceEvidence.calculationId + ' · file SHA-256 ' +
        report.sourceEvidence.fileSHA256 + ' · ' + report.sourceEvidence.note + ' · energy unit eV · energy zero ' +
        report.energyZero + ' · no source verification or rights determination.'
      : 'Row evidence: ' + report.evidence + ' · orbital evidence: ' + item.evidence;
    el('projection-controls').hidden = false;
  }
  for (const field of projectionFields) el(field).addEventListener('change', () => {
    clearMotion('Projection selection changed. Check the motion claim again.');
    clearDensity('Projection selection changed. Check the state-density product again.');
    clearSpectralDensity('Projection selection changed. Check the supplied spectrum again.');
    displayProjection();
    if (projection?.selection === activeBasis()) markElectronicOutputFresh('projection');
  });
  const evidenceText=()=>JSON.stringify(['orbital-cell','orbital-claims','projection-input'].map(key=>el(key).value));
  function requireCurrentProjection(selected, bound) {
    const state = outputRetention('projection').status;
    if (state === 'preview-pending') throw Error('Wait for the dependency preview to finish and check again.');
    if (!bound || projection !== bound || bound.selection !== selected || activeBasis() !== selected ||
        bound.evidenceText !== evidenceText()) throw Error('Re-inspect the current projection and ordered basis.');
    checkPack(host.current(), selected.pack);
    if (state === 'freshly-rechecked' || state === 'no-declared-edit') return;
    if (state !== 'independent-of-declared-input-changes')
      throw Error('Re-inspect the exact supplied projection after the dependency edit before reusing it.');
    // Independence alone does not establish integrity. Rebuild the selected
    // declaration and compare it without clearing sibling products.
    const cell = JSON.parse(el('orbital-cell').value), assignments = JSON.parse(el('orbital-claims').value);
    const draft = JSON.parse(el('projection-input').value);
    const inspect = draft?.convention === 'spinor-total-fractions@2' ? inspectDeclaredSpinorProjection : inspectDeclaredBandRows;
    const replay = inspect(selected.structure, selected, cell, assignments, draft);
    if (replay.status === 'unsupported' || JSON.stringify(replay) !== JSON.stringify(bound.report))
      throw Error('The current projection differs from the inspected declaration.');
    markElectronicOutputFresh('projection');
  }
  var resetPair=bindInversionPanel(el,()=>{
    const current=activeBasis();
    if (!current || !projection || projection.selection!==current ||
        projection.report.schema!=='declared-projected-bands@2' || projection.evidenceText!==evidenceText() ||
        !['no-declared-edit','freshly-rechecked'].includes(outputRetention('projection').status)) return null;
    checkPack(host.current(),current.pack);
    return projection;
  });
  el('projection-input').addEventListener('input', clearProjection);
  el('inspect-projection').onclick = () => {
    clearProjection();
    const selected = activeBasis();
    try {
      if (!selected) throw Error();
      checkPack(host.current(), selected.pack);
      const cell = JSON.parse(el('orbital-cell').value), assignments = JSON.parse(el('orbital-claims').value);
      const draft = JSON.parse(el('projection-input').value);
      const report = draft?.convention === 'spinor-total-fractions@2'
        ? inspectDeclaredSpinorProjection(selected.structure, selected, cell, assignments, draft)
        : inspectDeclaredBandRows(selected.structure, selected, cell, assignments, draft);
      if (report.status === 'unsupported') {
        el('projection-status').textContent = 'Unsupported projection metadata: ' + report.reason + '. No values displayed.';
        return;
      }
      projection = { selection: selected, report, evidenceText:evidenceText() };
      displayProjection();
      markElectronicOutputFresh('projection');
      trackedElectronicInputs.set('projectionSelection', projectionSelectionText());
      el('projection-status').textContent = report.entries.length + ' supplied rows. ' + report.scope;
      refreshCapabilities();
    } catch (error) {
      clearProjection();
      el('projection-status').textContent = error?.code === 'STALE_SELECTION'
        ? 'Selection or basis changed. Restore the original binding and declarations.'
        : 'Check the cell, complete basis, eV reference, unique band identities and weight totals.';
    }
  };
  el('motion-example').onclick = () => {
    clearMotion('Loading synthetic arithmetic example.');
    const selected = activeBasis();
    try {
      if (!projection || projection.selection !== selected || !selected) throw Error('Inspect supplied v2 bands for the current selection first.');
      const report = projection.report;
      if (report.schema !== 'declared-projected-bands@2') throw Error('A source-hash-bound v2 projection is required for the example.');
      const k = JSON.parse(el('projection-k').value), band = Number(el('projection-band').value);
      const entry = report.entries.find(row => JSON.stringify(row.k) === JSON.stringify(k) && row.band === band);
      if (!entry) throw Error('Select one supplied band row at a single k point.');
      const claim = buildSyntheticElectronMotionClaim(selected, report, entry);
      el('motion-input').value = JSON.stringify(claim, null, 2);
      void previewElectronicInputEdit('motionInput', el('motion-input').value);
      el('motion-status').textContent = 'Synthetic example loaded. Its derivatives and energies are invented metadata; run the explicit check.';
    } catch (error) { el('motion-status').textContent = error?.message || 'Synthetic example unavailable.'; }
  };
  el('motion-input').addEventListener('input', () => clearMotion(el('motion-input').value.trim()
    ? 'Claim input changed. Run the explicit check again.' : 'No motion claim entered.'));
  el('check-motion').onclick = () => {
    clearMotion('Checking supplied metadata…');
    const selected = activeBasis(), boundProjection = projection;
    try {
      if (!selected || !boundProjection || boundProjection.selection !== selected)
        throw Error('Inspect bands for the current structure and ordered basis first.');
      requireCurrentProjection(selected, boundProjection);
      const input = JSON.parse(el('motion-input').value);
      const inspected = inspectBoundElectronMotionClaim(input, selected, boundProjection.report);
      const { report, projectionMatch: match } = inspected;
      if (inspected.status === 'matched') {
        motionEvidence = { selection: selected, report };
        markElectronicOutputFresh('motion');
      }
      const status = inspected.status === 'matched'
        ? 'Matched supplied metadata; arithmetic consistent. User-declared only; no physical verification.'
        : 'Withheld · ' + [...report.reasons, ...match.reasons].join(' · ');
      el('motion-status').textContent = status;
      refreshCapabilities();
      const values = report;
      if (inspected.status === 'matched' && values.declaredGradientEVAngstrom && values.finiteDifferenceGradientEVAngstrom && values.gradientResidualEVAngstrom &&
          values.velocityFromGradientMetersPerSecond && values.declaredVelocityMetersPerSecond && values.velocityResidualMetersPerSecond) {
        const axes = ['x','y','z'], body = el('motion-values');
        const format = value => Number.isFinite(value) ? Number(value).toPrecision(7) : '—';
        for (let index = 0; index < 3; index++) {
          const row = body.insertRow();
          const heading = document.createElement('th'); heading.scope = 'row'; heading.textContent = axes[index]; row.append(heading);
          const components = [values.declaredGradientEVAngstrom[index], values.finiteDifferenceGradientEVAngstrom[index],
            values.gradientResidualEVAngstrom[index], values.velocityFromGradientMetersPerSecond[index],
            values.declaredVelocityMetersPerSecond[index], values.velocityResidualMetersPerSecond[index]];
          for (const value of components) row.insertCell().textContent = format(value);
        }
      }
    } catch (error) {
      clearMotion(error?.message === 'Unexpected end of JSON input' || error instanceof SyntaxError
        ? 'Enter one electron-motion claim JSON object.' : error?.code === 'VALIDATION_FAILED'
          ? 'Claim metadata is malformed or exceeds the checker limits.' : error?.message || 'Motion check unavailable.');
    }
  };
  el('density-input').addEventListener('input', () => clearDensity(el('density-input').value.trim()
    ? 'Product input changed. Run the explicit check again.' : 'No supplied state-density product entered.'));
  el('density-example').onclick = async () => {
    clearDensity('Preparing a synthetic declared-density example.');
    const token = densityGeneration, selected = activeBasis(), boundProjection = projection;
    try {
      if (!selected || !boundProjection || boundProjection.selection !== selected ||
          boundProjection.report.schema !== 'declared-projected-bands@2')
        throw Error('Inspect supplied v2 bands for the current retained structure first.');
      const report = boundProjection.report;
      const k = JSON.parse(el('projection-k').value), band = Number(el('projection-band').value);
      const entry = report.entries.find(row => JSON.stringify(row.k) === JSON.stringify(k) && row.band === band);
      if (!entry) throw Error('Select one supplied v2 band row at the current k point.');
      const example = await buildSyntheticRetainedStateDensity(selected, report, entry);
      if (token !== densityGeneration || activeBasis() !== selected || projection !== boundProjection) return;
      el('density-input').value = JSON.stringify(example, null, 2);
      void previewElectronicInputEdit('stateDensityInput', el('density-input').value);
      el('density-status').textContent = 'Synthetic scalar probability-density declaration loaded; values and normalization are invented. Run the explicit check.';
    } catch (error) {
      if (token === densityGeneration) el('density-status').textContent = error?.message || 'Synthetic state-density example unavailable.';
    }
  };
  el('check-density').onclick = async () => {
    clearDensity('Checking supplied state-density metadata…');
    const token = densityGeneration, inputText = el('density-input').value;
    const selected = activeBasis(), boundProjection = projection, current = host.current();
    const currentRevision = current?.state.project.revision;
    const stillCurrent = () => token === densityGeneration && inputText === el('density-input').value &&
      activeBasis() === selected && projection === boundProjection && host.current() === current &&
      current?.state.project.revision === currentRevision;
    try {
      if (!selected || !boundProjection || boundProjection.selection !== selected)
        throw Error('Inspect supplied bands for the current structure and ordered basis first.');
      requireCurrentProjection(selected, boundProjection);
      if (inputText.length > 4 * 1024 * 1024) throw Error('State-density product exceeds the 4 MiB metadata bound.');
      const envelope = JSON.parse(inputText);
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
          Object.keys(envelope).sort().join(',') !== 'product,request') throw Error('Enter one product/request JSON object.');
      const report = await inspectBoundRetainedStateDensity(envelope.product, envelope.request, selected, boundProjection.report);
      if (!stillCurrent()) return;
      if (report.status !== 'normalization-consistent-unverified') {
        el('density-status').textContent = 'Withheld · ' + (report.reasons || []).join(' · ') +
          ' User-declared input only; the supplied orbital and motion reports remain independent.';
        return;
      }
      const state = report.state, grid = report.grid;
      densityEvidence = { selection: selected, report };
      markElectronicOutputFresh('density');
      el('density-status').textContent = 'Normalization-consistent arithmetic only · user-declared, not independently verified or physically qualified.';
      refreshCapabilities();
      el('density-summary').textContent = `Band ${state.bandIndex} · fractional k ${JSON.stringify(state.kFractional)} · reciprocal convention ${state.reciprocalConvention} · energy ${state.energyEV} eV relative to ${state.energyZero} · calculation ${state.calculationId} · electronic source SHA-256 ${state.electronicSourceSHA256} · volumetric product SHA-256 ${state.volumetricProductSHA256} · integral ${grid.integral} · normalization residual ${grid.normalizationResidual} (tolerance ±${grid.normalizationToleranceAbsolute}) · lattice-component tolerance ±${grid.latticeToleranceAbsoluteAngstrom} Å · voxel volume ${grid.voxelVolumeAngstrom3} Å³.`;
      const body = el('density-samples');
      for (const sample of report.requestedSamples) {
        const row = body.insertRow();
        for (const value of [sample.flatIndex, JSON.stringify(sample.fractional), JSON.stringify(sample.cartesianAngstrom), sample.densityAngstromMinus3])
          row.insertCell().textContent = String(value);
      }
      const rendered = renderRetainedStateDensityPlane(el('density-plane-svg'), report);
      if (!rendered) el('density-status').textContent += ' The plane exceeds the 1,024-cell display cap and was not drawn.';
    } catch (error) {
      if (!stillCurrent()) return;
      const message = error instanceof SyntaxError ? 'Enter one product/request JSON object.' :
        error?.code === 'RESOURCE_LIMIT' ? 'Density metadata exceeds the bounded input size.' :
          error?.code === 'STALE_SELECTION' ? 'The retained structure or pack changed; reselect and inspect bands.' :
            error?.message || 'State-density check unavailable.';
      el('density-status').textContent = message;
    }
  };
  el('spectral-product').addEventListener('input', () => clearSpectralDensity(el('spectral-product').value.trim()
    ? 'Product input changed. Load its exact energy edges and inspect again.' : 'No supplied spectral product entered.'));
  for (const field of ['spectral-from','spectral-to']) el(field).addEventListener('change', () =>
    clearSpectralDensity('Energy interval changed. Inspect the selected exact bins again.'));
  el('load-spectral-edges').onclick = () => {
    clearSpectralDensity('Reading supplied energy edges.');
    try {
      const product = JSON.parse(el('spectral-product').value);
      const edges = product?.energy?.edgesEV;
      if (!Array.isArray(edges) || edges.length < 2 || edges.length > 513 ||
          !edges.every(value => typeof value === 'number' && Number.isFinite(value)))
        throw Error('Enter one product with at most 512 finite energy bins.');
      const options = edges.map((value, index) => new Option(String(value) + ' eV', String(value)));
      for (const part of ['spectral-from','spectral-to']) el(part).replaceChildren(...options.map(option => option.cloneNode(true)));
      el('spectral-from').selectedIndex = 0;
      el('spectral-to').selectedIndex = options.length - 1;
      el('spectral-status').textContent = 'Exact supplied eV edges loaded. Choose a half-open bin interval and inspect.';
    } catch (error) {
      el('spectral-status').textContent = error instanceof SyntaxError ? 'Enter one spectral product JSON object.' :
        error?.message || 'Could not load the supplied energy edges.';
    }
  };
  el('check-spectral').onclick = () => {
    clearSpectralDensity('Checking supplied pre-binned metadata…');
    const selected = activeBasis(), boundProjection = projection;
    const productText = el('spectral-product').value;
    const token = spectralGeneration;
    try {
      if (!selected || !boundProjection || boundProjection.selection !== selected ||
          boundProjection.report.schema !== 'declared-projected-bands@2')
        throw Error('Inspect supplied v2 bands for the current retained structure first.');
      requireCurrentProjection(selected, boundProjection);
      if (productText.length > 4 * 1024 * 1024) throw Error('Spectral product exceeds the 4 MiB metadata bound.');
      const product = JSON.parse(productText);
      const fromEV = Number(el('spectral-from').value), toEV = Number(el('spectral-to').value);
      if (!Number.isFinite(fromEV) || !Number.isFinite(toEV) || fromEV >= toEV)
        throw Error('Load and choose an increasing interval from the exact supplied energy edges.');
      const request = { fromEV, toEV, siteId: el('projection-site').value,
        orbitalIndex: Number(el('projection-orbital').value) };
      const report = inspectRetainedSpectralDensityMetadata({
        selection: { structure: selected.structure, structureSHA256: selected.structureSHA256, pack: selected.pack },
        projectionReport: boundProjection.report, product, request
      });
      if (token !== spectralGeneration || activeBasis() !== selected || projection !== boundProjection ||
          productText !== el('spectral-product').value) return;
      if (report.status !== 'prebinned-interval-inspected-unverified') {
        el('spectral-status').textContent = 'Withheld · ' + (report.reasons || []).join(' · ') +
          ' User-declared only; no solver or physical qualification.';
        return;
      }
      const rows = el('spectral-rows');
      let suppliedChannelResidual = 0;
      for (const item of report.rows) {
        const sourceBin = item.binIndex;
        const width = item.upperEV - item.lowerEV;
        const reported = product.partials.reduce((sum, partial) => sum + partial.statesPerEVPerCell[sourceBin] * width, 0);
        const residual = Math.max(0, item.totalStatesInBinPerCell - reported);
        suppliedChannelResidual += residual;
        const row = rows.insertRow();
        const label = document.createElement('th'); label.scope = 'row'; label.textContent = String(sourceBin); row.append(label);
        for (const value of [item.lowerEV, item.upperEV, item.totalStatesInBinPerCell,
          item.selectedStatesInBinPerCell, item.omittedStatesPerEVPerCell * width, residual])
          row.insertCell().textContent = String(value);
      }
      el('spectral-summary').textContent = `Calculation ${report.calculationId} · source file SHA-256 ${report.sourceFileSHA256} · total-spinor (no axis split) · eV relative to ${report.energyReference.zero} · selected site ${request.siteId}, orbital ${request.orbitalIndex} · integrated total ${report.integrated.totalStatesPerCell} states/cell · selected ${report.integrated.selectedStatesPerCell} states/cell · omitted from selected channel ${report.integrated.omittedStatesPerCell} states/cell (${report.integrated.omittedFraction} of total) · total remainder outside supplied partial channels ${suppliedChannelResidual} states/cell. User-declared and unverified; no occupation, interpolation, normalization, solver, rights or physical qualification.`;
      el('spectral-status').textContent = 'Exact edge-aligned supplied-bin arithmetic only · user-declared and unverified.';
      spectralEvidence = { selection: selected, report };
      markElectronicOutputFresh('spectrum');
      refreshCapabilities();
    } catch (error) {
      if (token !== spectralGeneration) return;
      el('spectral-status').textContent = error instanceof SyntaxError ? 'Enter one spectral product JSON object.' :
        error?.code === 'RESOURCE_LIMIT' ? 'Spectral metadata exceeds the bounded input size.' :
          error?.code === 'VALIDATION_FAILED' ? 'Spectral product metadata is malformed or exceeds checker limits.' :
            error?.code === 'STALE_SELECTION' ? 'The retained structure or pack changed; reselect and inspect bands.' :
              error?.message || 'Spectral interval inspection unavailable.';
    }
  };
  function invalidateOrbitals() {
    clearProjection();
    el('projection-pin').value = '';
    el('orbital-report').textContent = '';
    el('orbital-status').textContent = '';
  }
  for (const field of ['orbital-cell','orbital-claims']) el(field).addEventListener('input', invalidateOrbitals);
  el('review-orbitals').onclick = () => {
    invalidateOrbitals();
    const bound = orbitalSelection, project = host.current();
    if (!bound || bound.structure.id !== el('structure').value || project !== bound.project ||
        project?.state.project.revision !== bound.projectRevision) {
      el('orbital-status').textContent = 'Inspect this structure again to bind the current selection.';
      return;
    }
    try {
      checkPack(project, bound.pack);
      const checked = inspectDeclaredBandRows(bound.structure, bound, JSON.parse(el('orbital-cell').value),
        JSON.parse(el('orbital-claims').value));
      const report = checked.basis;
      el('projection-pin').value = checked.binding ?? '';
      el('orbital-report').textContent = JSON.stringify({ ...report, structureSHA256: bound.structureSHA256, pack: bound.pack }, null, 2);
      orbitalEvidence = { selection: bound, report, binding: checked.binding };
      el('orbital-status').textContent = report.decision + ' · ' + report.assigned + ' of ' + report.requested +
        ' declarations mapped. ' + report.sites.map(row => row.siteId + ': ' + row.count).join(' · ') +
        '. ' + report.issues.map(issue => (issue.row ? 'Row ' + issue.row + ': ' : '') + issue.reason).join('; ') +
        ' No electronic model admitted.';
    } catch {
      el('orbital-status').textContent = 'Check the selected pack, cell and assignment JSON. No model admitted.';
    }
  };
  el('external-cell').oninput = () => { cellCheckGeneration++; el('cell-match').textContent = ''; };
  el('compare-cell').onclick = async () => {
    const source = referenceCell, input = el('external-cell').value;
    const generationAtStart = ++cellCheckGeneration;
    const selectionAtStart = el('structure').value;
    const bindingAtStart = referenceBinding;
    const projectAtStart = host.current();
    const projectRevisionAtStart = projectAtStart?.state.project.revision;
    const result = text => { el('cell-match').textContent = text; };
    if (!source) return;
    if (input.length > 16384) return result('Cell text exceeds 16,384 characters.');
    let other;
    try { other = JSON.parse(input); }
    catch { return result('Enter one JSON cell object.'); }
    try {
      const compared = compareRetainedCellGeometry(source, other);
      const selected = choices.find(row => row.structureId === selectionAtStart);
      if (!selected || !bindingAtStart) return result('Reload the selected source cell before checking eligibility.');
      const candidate = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id }).row?.candidate;
      if (!candidate) return result('No exact method-first file candidate for this selected record. Same-formula substitution is disabled.');
      const eligibility = await Promise.resolve().then(() => assessRetainedElectronicEligibility({ structure: source,
        structureSHA256: bindingAtStart.structureSHA256, pack: bindingAtStart.pack },
        { candidateFileId: candidate.fileId, sourceArticle: 12473168, externalCell: other, electronicInputs: {} }));
      if (generationAtStart !== cellCheckGeneration || el('structure').value !== selectionAtStart ||
          el('external-cell').value !== input || referenceBinding !== bindingAtStart ||
          host.current() !== projectAtStart || host.current()?.state.project.revision !== projectRevisionAtStart) return;
      const mapped = compared.state === 'matched'
        ? 'Input sites map to retained row numbers (one-based): ' + compared.sites.map(s => s.retainedIndex + 1).join(', ') + '.'
        : 'Cell comparison ' + compared.state + ': ' + compared.reason + '.';
      result(mapped + ' ' + eligibility.progress.map(item => item.prerequisite + ': ' + item.state + ' — ' + item.detail).join(' ')
        + ' ' + eligibility.blockerCount + ' failed progress rows; ' +
        (eligibility.referenceOnlyPrerequisites
          ? eligibility.referenceOnlyPrerequisites.filter(row => row.state === 'unavailable').length + ' unresolved reference-only verification obligations'
          : 'reference-only obligations not evaluated (no exact candidate)') +
        '; caller claims are unverified and establish no permission or clearance; 0 electronic models admitted.');
    } catch { result('Check the cell object, fields and size.'); }
  };
  function resetCell() {
    dftbReview.scopeChanged();
    clearPeriodicCoverage('Selection or retained cell changed. Supplied coverage bytes and prior report were cleared.', true);
    el('projection-input').value = '';
    orbitalSelection = undefined;
    dftbReview.sync();
    invalidateOrbitals();
    el('orbital-declarations').open = false;
    for (const part of ['orbital-cell','orbital-claims']) el(part).value = '';
    el('orbital-binding').textContent = '';
    cellCheckGeneration++;
    referenceCell = undefined;
    referenceBinding = undefined;
    el('external-cell').value = '';
    el('cell-match').textContent = '';
    el('basis-review').hidden = true;
    el('basis-review').open = false;
    el('basis-reference').value = '';
    el('cell').hidden = true;
    for (const part of ['cell-title','cell-origin','cell-rows','cell-sites','cell-source']) el(part).replaceChildren();
    syncRetainedSelectionActions({ structureId: el('structure').value, choices,
      inspectCell: el('inspect-cell'), inspectEligibility: el('inspect-eligibility') });
    el('inspect-periodic-coverage').disabled = true;
  }
  function appendRow(body, label, values) {
    const row = body.insertRow();
    const title = document.createElement('th');
    title.scope = 'row';
    title.textContent = label;
    row.append(title);
    for (const value of values) row.insertCell().textContent = String(value);
  }
  async function inspectCell() {
    const selected = choices.find(row => row.structureId === el('structure').value);
    if (!selected) return;
    clear();
    resetCell();
    const ctx = capture();
    try {
      status('Checking the selected source cell…');
      const catalogue = await host.openCatalogue();
      const data = await inspectVerifiedRetainedStructure(catalogue,
        { operation: 'inspect', structureId: selected.structureId }, ctx.signal);
      if (!ctx.valid() || el('structure').value !== selected.structureId) return;
      checkPack(ctx.current, data.pack);
      const { structure, structureSHA256, pack } = data;
      const { lattice, sites, periodic, provenance } = structure;
      if (structure.id !== selected.structureId || lattice.convention !== 'row_vectors' || lattice.unit !== 'angstrom' ||
          sites.length !== selected.sites || provenance.sources[0].originalRecord !== selected.id)
        throw Error('Source cell identity unavailable.');
      const candidate = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id }).row?.candidate;
      if (candidate) {
        const retained = { structureId: structure.id, periodic, lattice, sites: sites.map(site => {
            if (site.species.length !== 1 || site.species[0].occupancy !== 1) throw Error('Ambiguous site occupancy.');
            return { id: site.id, element: site.species[0].element, fractional: site.fractional };
          }) };
        const referenceSHA256 = await sha256Text(JSON.stringify(retained));
        if (!ctx.valid() || el('structure').value !== selected.structureId) return;
        if (referenceSHA256 !== candidate.referenceSHA256) throw Error('Source cell reference changed.');
        const reference = {
          schema: 'retained-cell-comparison@1', retained, sourceRecord: provenance.sources[0].originalRecord,
          referenceSHA256, structureSHA256, pack,
          encoding: 'SHA-256 of UTF-8 JSON.stringify(retained) in listed key order',
          source: data.sources, electronicFile: { article: 12473168, version: 1, fileId: candidate.fileId,
            bytes: candidate.bytes, md5: candidate.md5, status: 'filename-only' },
          externalCellTransform: null, sitePermutation: null, orbitalOrder: null, spinConvention: null,
          modelAvailable: false
        };
        el('basis-reference').value = JSON.stringify(reference, null, 2);
        referenceCell = structure;
        referenceBinding = { structureId: structure.id, structureSHA256, pack };
        el('basis-review').hidden = false;
      }
      el('cell-title').textContent = selected.formula + ' · ' + selected.id + ' · ' + sites.length + ' sites';
      el('cell-origin').textContent = 'Periodic axes: ' + ['a','b','c'].filter((_, i) => periodic[i]).join(', ') +
        '. Computed cell from ' + provenance.methodId + '. External phase mapping: ' + provenance.phaseMatch + '.';
      lattice.vectors.forEach((v, i) => appendRow(el('cell-rows'), ['a','b','c'][i], v.map(x => x.toFixed(6))));
      sites.forEach((site, i) => appendRow(el('cell-sites'), i + 1, [
        site.species.map(s => s.element + ' (' + s.occupancy + ')').join(', '),
        ...site.fractional.map(x => x.toFixed(6))
      ]));
      el('cell-source').textContent = JSON.stringify({ pack, structureSHA256, structure, sources: data.sources }, null, 2);
      orbitalSelection = { structure, structureSHA256, pack, project: ctx.current, projectRevision: ctx.rev };
      dftbReview.sync();
      lastElectronicIdentity = exactElectronicIdentity(orbitalSelection);
      el('orbital-binding').textContent = JSON.stringify({ structureId: structure.id, structureSHA256, pack,
        sourceRecord: provenance.sources[0].originalRecord, siteIds: sites.map(site => site.id) }, null, 2);
      el('cell').hidden = false;
      status('Source cell inspected. Plane geometry requires a separate applicability check.');
    } catch (error) {
      if (!ctx.valid()) return;
      resetCell();
      status(error.code || 'Source cell unavailable.');
    }
  }
  async function inspectEligibility() {
    const selected = choices.find(row => row.structureId === el('structure').value);
    if (!selected) return;
    const token = ++eligibilityGeneration, structureId = selected.structureId;
    const ctx = capture();
    eligibilityReport = undefined;
    clearEligibilityHints();
    el('eligibility-report').textContent = '';
    el('export-eligibility').disabled = true;
    el('eligibility-status').textContent = 'Checking exact record, retained cell and method prerequisites…';
    try {
      let electronicInputs;
      try { electronicInputs = JSON.parse(el('eligibility-inputs').value || '{}'); }
      catch { throw Error('INVALID_INPUT_JSON'); }
      if (!electronicInputs || typeof electronicInputs !== 'object' || Array.isArray(electronicInputs))
        throw Error('INVALID_INPUT_JSON');
      const catalogue = await host.openCatalogue();
      const data = await inspectVerifiedRetainedStructure(catalogue, { operation: 'inspect', structureId }, ctx.signal);
      if (!ctx.valid() || token !== eligibilityGeneration || el('structure').value !== structureId) return;
      checkPack(ctx.current, data.pack);
      const record = data.structure.provenance.sources[0]?.originalRecord;
      if (data.structure.id !== structureId || record !== selected.id || data.structure.sites.length !== selected.sites)
        throw Error('SOURCE_IDENTITY_MISMATCH');
      const lookup = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id });
      const candidate = lookup.row?.candidate;
      const externalCell = { structureId: data.structure.id, sourceRecord: record,
        periodic: data.structure.periodic, lattice: data.structure.lattice,
        sites: data.structure.sites.map(site => {
          if (site.species.length !== 1 || site.species[0].occupancy !== 1) throw Error('AMBIGUOUS_SITE');
          return { id: site.id, element: site.species[0].element, fractional: site.fractional };
        }) };
      const report = assessRetainedElectronicEligibility(data, { candidateFileId: candidate?.fileId ?? null,
        sourceArticle: 12473168, externalCell, electronicInputs }, ctx.signal);
      if (!ctx.valid() || token !== eligibilityGeneration || el('structure').value !== structureId) return;
      eligibilityReport = Object.freeze({ schema: 'retained-electronic-inspection-export@1', method: retainedElectronicMethod, report });
      markElectronicOutputFresh('eligibility');
      const text = JSON.stringify(eligibilityReport, null, 2);
      if (new TextEncoder().encode(text).length > 32768) throw Error('REPORT_LIMIT');
      el('eligibility-sites').textContent = record + ' retained site IDs in structure order: ' +
        JSON.stringify(externalCell.sites.map(site => site.id));
      const prerequisiteRows = report.progress
        .filter(row => ['archive', 'orbitalOrder', 'grid', 'energySpin', 'rights'].includes(row.prerequisite))
        .map(row => row.prerequisite + ' (' + row.state + '): ' + row.detail);
      const exclusion = candidate
        ? 'Reference-only exclusion for ' + record + ' · JARVIS-WTB file ' + candidate.fileId + '.'
        : 'No exact JARVIS-WTB candidate for ' + record + '; same-formula substitution is disabled.';
      const specificPrerequisites = (report.referenceOnlyPrerequisites ?? []).map(row => row.detail);
      el('eligibility-checks').textContent = [exclusion, ...prerequisiteRows, ...specificPrerequisites].join(' ');
      el('eligibility-report').textContent = text;
      const unresolvedReferenceOnly = report.referenceOnlyPrerequisites
        ? report.referenceOnlyPrerequisites.filter(row => row.state === 'unavailable').length + ' unresolved reference-only verification obligations'
        : 'reference-only obligations not evaluated (no exact candidate)';
      el('eligibility-status').textContent = report.decision + ' · ' + report.blockerCount + ' failed progress rows · ' +
        unresolvedReferenceOnly + ' · caller claims do not establish permission or clearance · ' +
        '0 electronic models admitted. No archive or model was opened.';
      el('export-eligibility').disabled = false;
    } catch (error) {
      if (ctx.valid() && token === eligibilityGeneration && el('structure').value === structureId)
        el('eligibility-status').textContent = error?.code === 'CANCELLED' ? 'Eligibility inspection cancelled.' :
          'Eligibility inspection unavailable · ' + (/^[A-Z_]{1,64}$/.test(error?.message ?? '') ? error.message : 'UNCLASSIFIED');
    }
  }
  function exportEligibility() {
    if (!eligibilityReport || eligibilityReport.report.selection.structureId !== el('structure').value) return;
    if (!['no-declared-edit', 'freshly-rechecked'].includes(outputRetention('eligibility').status)) {
      el('eligibility-status').textContent = 'Dependency preview requires an exact prerequisite reinspection before this report can be reused or exported.';
      return;
    }
    const text = JSON.stringify(eligibilityReport, null, 2);
    if (new TextEncoder().encode(text).length > 32768) return;
    el('eligibility-report').textContent = text;
    el('eligibility-status').textContent = 'Bounded inert JSON inspection report is ready to copy. No saved project is required.';
  }
  function eligibilityInputsChanged() {
    eligibilityGeneration++; eligibilityReport = undefined;
    el('eligibility-checks').textContent = '';
    el('eligibility-report').textContent = '';
    el('export-eligibility').disabled = true;
    el('eligibility-status').textContent = 'Input evidence changed. Run an explicit eligibility inspection.';
    refreshCapabilities();
  }
  // Versioned filename screen only. The electronic files are separate from the crystal pack.
  // Version 1 article metadata, GitHub run 51563436493. Sizes refer to unopened archives.
  function describeElectronicSource() {
    resetCell();
    const selected = choices.find(row => row.structureId === el('structure').value);
    el('method-selected').textContent = selected ? 'Selected: ' + selected.id + ' · ' + selected.formula : 'No retained record selected.';
    const line = el('electronic');
    line.replaceChildren();
    line.hidden = !selected;
    if (!selected) return;
    const file = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id }).row?.candidate;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = file ? 'Electronic-file prerequisites · 0 admitted models' : 'Electronic-file prerequisites · no filename match';
    details.append(summary);
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const label of ['Requirement', 'Current evidence']) {
      const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th);
    }
    const body = table.createTBody();
    const rows = [
      ['File availability', file ? 'Filename ' + file.fileId + ' (' + file.bytes + ' bytes) is indexed; archive not opened or staged.' : 'No filename match in the three JARVIS-WTB 3D v1 lists.'],
      ['Admission', '0 electronic models admitted; a filename does not establish model identity.'],
      ['Article identity and attribution', 'DataCite identity: article 12473168, DOI 10.6084/m9.figshare.12473168.v1, version v1. Article title and item creators were not verified in the retained item record; attribution is unresolved.'],
      ['Declared terms', 'DataCite registry declares cc-by-4.0 for the article version (registry URI null). Figshare licence ID, name and URL are null. This registry declaration does not establish member-level rights.'],
      ['Member scope and custody', file ? 'Indexed member lead: file ' + file.fileId + ' under article 12473168, exact retained record ' + selected.id + '; only filename, byte count and index digest are known. Member identity, embedded notices and carry-through conditions are unverified. Archive unopened and unstaged.' : 'No article member is indexed for this retained record.'],
      ['Redistribution and operator limits', 'No archive reuse or redistribution permission is established. Reference-only; do not open, stage, export, redistribute or provide solver inputs. No electronic model is admitted.'],
      ['NIST reference', file ? 'JARVIS-DFT lists ' + file.functional + ' and SCF gap ' + file.referenceGap + '; this is the same record ID, not a verified electronic-file match.' : 'No NIST electronic reference is listed for this record ID.'],
      ['Geometry and site order', 'Retained structure has ' + selected.sites + ' sites; candidate-file cell and site correspondence are unverified.'],
      ['Spin and orbital basis', 'Unknown; candidate data has not been inspected.'],
      ['Energy reference and bands', 'Unavailable; no verified energies, band edges or energy zero.'],
      ['k-grid, weights and transport', 'Unavailable; no converged weighted mesh, band velocities or compatible transport inputs.'],
      ['Use decision', 'Electronic calculation and transport are unavailable until the missing evidence is verified.']
    ];
    for (const [requirement, evidence] of rows) {
      const row = body.insertRow();
      const label = document.createElement('th'); label.scope = 'row'; label.textContent = requirement;
      const value = row.insertCell(); value.textContent = evidence;
      row.prepend(label);
    }
    details.append(table);
    line.append(details);
    if (file) {
      const reference = document.createElement('a');
      reference.href = file.referenceUrl;
      reference.textContent = 'Open NIST JARVIS-DFT reference for ' + selected.id;
      reference.referrerPolicy = 'no-referrer';
      reference.target = '_blank';
      reference.rel = 'noopener noreferrer';
      line.append(reference);
      const citation = document.createElement('a');
      citation.href = 'https://doi.org/10.6084/m9.figshare.12473168.v1';
      citation.textContent = 'JARVIS-WTB source article';
      citation.referrerPolicy = 'no-referrer';
      citation.target = '_blank';
      citation.rel = 'noopener noreferrer';
      line.append(citation);
    }
  }
  function renderMethodCatalogue() {
    const panel = el('method-catalogue'), body = el('method-rows');
    panel.hidden = choices.length === 0;
    body.replaceChildren();
    el('method-totals').textContent = '';
    if (panel.hidden) return;
    const { method, rows, coverage: c } = queryRetainedElectronicCandidates(choices, { operation: 'browse' });
    el('method-totals').textContent = method + ' · ' + c.requested + ' requested · ' + c.retained + ' retained · ' +
      c.filenameMatches + ' exact filenames · ' + c.missingFilenames + ' missing filenames · ' +
      c.archivesInspected + ' archives inspected · ' + c.orbitalEvidenceVerified + ' verified orbital records · ' +
      c.modelsAdmitted + ' models admitted · ' + c.physicallyValidated + ' physically validated';
    for (const item of rows) {
      const tr = body.insertRow(), button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.id;
      button.addEventListener('click', () => {
        el('formula').value = ''; el('wtb').value = ''; el('record-query').value = '';
        filterStructures();
        el('structure').value = item.structureId;
        el('structure').dispatchEvent(new Event('input'));
      });
      tr.insertCell().append(button);
      tr.insertCell().textContent = item.formula;
      tr.insertCell().textContent = item.candidate ? String(item.candidate.fileId) : 'Missing';
      tr.insertCell().textContent = item.blocker;
    }
  }
  function matchingStructures() {
    return searchRetainedElectronicRows(choices, { operation: 'search', text: el('record-query').value,
      formula: el('formula').value, availability: el('wtb').value || 'all' }, structureElements);
  }
  function filterStructures() {
    const previousSelection = el('structure').value;
    clear();
    resetCoverage();
    const matches = matchingStructures();
    const listed = queryRetainedElectronicCandidates(matches, { operation: 'browse' }).coverage.filenameMatches;
    el('wtb-count').textContent = matches.length + ' of ' + choices.length + ' structures shown. ' +
      listed + ' exact-record filename candidates for ' + retainedElectronicMethod + '. 0 electronic models admitted.';
    const select = el('structure');
    select.replaceChildren(new Option('Select a retained structure', ''));
    for (const item of matches) {
      const label = item.formula + ' · ' + item.id + ' · ' + item.sites + ' sites';
      select.add(new Option(label, item.structureId));
    }
    // Filtering invalidates the inspected result, but keeps the exact selected
    // record when it remains in the filtered catalogue.
    if (matches.some(item => item.structureId === previousSelection)) select.value = previousSelection;
    syncRetainedSelectionActions({ structureId: select.value, choices: matches,
      inspectCell: el('inspect-cell'), inspectEligibility: el('inspect-eligibility') });
    describeElectronicSource();
    status(matches.length ? matches.length + ' structures. Choose a source ID and check the plane indices. The 12-site limit applies to plane geometry only.'
      : 'No structures match the current filters.');
  }
  function projectChanged() {
    const current = host.current();
    if (current === owner && current?.state.project.revision === revision) return;
    clear(); owner = current; revision = current?.state.project.revision;
    resetCell();
    studies = undefined;
    el('project-controls').hidden = !current;
    el('records').textContent = ''; el('saved-studies').replaceChildren(); el('package').value = ''; resetInspection();
    choices = [];
    structureElements.clear();
    renderMethodCatalogue();
    resetCoverage();
    describeElectronicSource();
    el('formula').replaceChildren(new Option('All formulas', ''));
    el('formula').disabled = true;
    el('wtb').disabled = true;
    el('wtb').value = '';
    el('wtb-count').textContent = '';
    el('record-query').value = '';
    el('structure').replaceChildren(new Option('Select a retained structure', ''));
    syncRetainedSelectionActions({ structureId: '', choices,
      inspectCell: el('inspect-cell'), inspectEligibility: el('inspect-eligibility') });
    el('export-eligibility').disabled = true;
    el('eligibility-report').textContent = '';
    el('eligibility-status').textContent = 'Load the retained catalogue and select a record.';
    clearEligibilityHints();
    status(current ? 'Load the retained catalogue for the active project.' :
      'Project-free inspection: load the retained catalogue or paste a package below. Saving and exporting require a project.');
  }
  function capture() {
    stopComparison();
    const current = host.current();
    const rev = current?.state.project.revision, token = ++generation;
    controller?.abort(); controller = new AbortController();
    return { current, rev, token, signal: controller.signal,
      valid: () => token === generation && host.current() === current && (!current || current.state.project.revision === rev) };
  }
  function checkPack(current, pack) {
    if (!current) {
      if (pack.id !== retainedPack.id || pack.version !== retainedPack.version || pack.manifestSHA256 !== retainedPack.manifestSHA256)
        throw Error('Project-free mode permits only the fixed retained catalogue.');
      return;
    }
    if (!current.document.packs.some(p => p.id === pack.id && p.version === pack.version && p.manifestSHA256 === pack.manifestSHA256))
      throw Error('The active project does not pin this catalogue.');
  }
  async function load() {
    clear();
    resetCoverage();
    let ctx;
    try {
      ctx = capture();
      const catalogue = await host.openCatalogue();
      const listing = await inspectVerifiedRetainedStructure(catalogue, { operation: 'list' }, ctx.signal);
      if (!ctx.valid()) return;
      checkPack(ctx.current, listing.pack);
      const elements = new Map();
      const nextChoices = listing.structures.map(({ structureId, compositionId }) => {
        const sites = catalogue.get('structures', structureId).sites;
        elements.set(structureId, new Set(sites.flatMap(site => site.species.map(atom => atom.element.toUpperCase()))));
        return { structureId, id: structureId.split(':').at(-2),
          formula: catalogue.get('compositions', compositionId).formulaLabel, sites: sites.length };
      });
      choices = nextChoices;
      structureElements = elements;
      const formulas = [...new Set(choices.map(item => item.formula))].sort();
      el('formula').replaceChildren(new Option('All formulas', ''), ...formulas.map(f => new Option(f, f)));
      el('formula').disabled = false;
      el('wtb').disabled = false;
      renderMethodCatalogue();
      filterStructures();
      return true;
    } catch (error) { if (!ctx || ctx.valid()) status(error.message || 'Catalogue unavailable.'); return false; }
  }
  async function selectSavedStudy(entry) {
    if (entry?.status !== 'integrity-checked-untrusted' || !entry.record?.selection) return;
    const { structureId, millerIndices } = entry.record.selection;
    if (typeof structureId !== 'string' || !Array.isArray(millerIndices) || millerIndices.length !== 3 ||
        millerIndices.some(value => !Number.isSafeInteger(value))) return;
    const current = host.current();
    if (!choices.length && !(await load())) return;
    if (host.current() !== current || !choices.some(choice => choice.structureId === structureId)) {
      status('Saved selection is unavailable in the current catalogue.'); return;
    }
    el('formula').value = ''; el('wtb').value = ''; el('record-query').value = '';
    filterStructures();
    const select = el('structure');
    if (![...select.options].some(option => option.value === structureId)) {
      status('Saved selection is unavailable in the current catalogue.'); return;
    }
    select.value = structureId;
    select.dispatchEvent(new Event('input'));
    ['h','k','l'].forEach((part, index) => {
      el(part).value = String(millerIndices[index]);
      el(part).dispatchEvent(new Event('input'));
    });
    status('Saved selection filled from untrusted history. Check applicability and run explicitly against the current catalogue.');
  }
  async function checkSelection() {
    clear();
    const structureId = el('structure').value;
    const indices = ['h','k','l'].map(part => el(part).valueAsNumber);
    if (!structureId || indices.some(n => !Number.isSafeInteger(n))) { status('Select a structure and enter integer indices.'); return; }
    let ctx;
    try {
      ctx = capture(); status('Checking source and operator applicability…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const preview = await projectVerifiedRetainedGeometry(catalogue, { structureIds: [structureId], millerIndices: indices }, ctx.signal);
      if (!ctx.valid()) return;
      const entry = preview.entries[0];
      if (entry.status !== 'projected') { status(entry.reason || entry.status); return; }
      checkPack(ctx.current, entry.source.pack);
      prepared = { current: ctx.current, rev: ctx.rev, structureId, indices, binding: entry.bindingSHA256 };
      el('preview').textContent = JSON.stringify(entry, null, 2);
      el('run').disabled = false;
      status('Source and method input are eligible. Run explicitly.');
    } catch (error) { if (!ctx || ctx.valid()) status(error.code || error.message || 'Operation unavailable.'); }
  }
  async function run() {
    const selection = prepared;
    if (!selection || host.current() !== selection.current ||
        selection.current && selection.current.state.project.revision !== selection.rev) return;
    const { structureId, indices } = selection;
    clear();
    let ctx;
    try {
      ctx = capture(); status('Calculating reciprocal-plane geometry…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const result = await runRetainedPlaneStudy(catalogue, { structureId, millerIndices: indices }, ctx.signal);
      if (!ctx.valid() || el('structure').value !== structureId) return;
      const node = result.result.outputs[0], plane = node.artifact.value.plane;
      const projection = result.result.inputs.projection, source = projection.source;
      if (projection.bindingSHA256 !== selection.binding) throw Error('Source selection changed.');
      el('preview').textContent = JSON.stringify(projection, null, 2);
      prepared = selection; el('run').disabled = false;
      status(source.structureId + ' · ' + result.method + ' · ' + plane.dSpacingAngstrom + ' Å · inverse-angstrom, no 2π');
      el('result').textContent = JSON.stringify(result, null, 2);
      displayed = { result, current: ctx.current, rev: ctx.rev, token: ctx.token };
      compareSaved();
      el('save').disabled = !ctx.current;
    } catch (error) { if (!ctx || ctx.valid()) status(error.code || error.message || 'Operation unavailable.'); }
  }
  const changed = () => {
    clear();
    if (projection && projection.selection.structure.id !== el('structure').value) resetCell();
    for (const row of coverage) delete row.historyComparison;
    listCoverage();
    syncRetainedSelectionActions({ structureId: el('structure').value, choices,
      inspectCell: el('inspect-cell'), inspectEligibility: el('inspect-eligibility') });
    status('Selection changed. Run explicitly.'); };
  async function save() {
    const shown = displayed;
    if (!shown?.current) return;
    const selected = () => displayed === shown && generation === shown.token &&
      host.current() === shown.current && shown.current.state.project.revision === shown.rev;
    el('save').disabled = true;
    try {
      const saved = await saveRetainedPlaneStudy(shown.current, shown.result, shown.current.state.project.id, shown.rev, selected);
      if (host.current() === shown.current) { host.changed(shown.current); status('Retained study saved · ' + saved.sha256); }
    } catch (error) { if (selected()) { el('save').disabled = false; status(error.code || error.message || 'Save unavailable.'); } }
  }
  async function readRecords() {
    const current = host.current();
    try {
      if (!current) return;
      const rev = current.state.project.revision;
      const read = await inspectRetainedPlaneRecords(current.document.authoredRecords);
      if (host.current() !== current || current.state.project.revision !== rev) return;
      studies = read.entries;
      el('records').textContent = JSON.stringify(read, null, 2);
      const saved = el('saved-studies');
      saved.replaceChildren();
      studies.forEach((entry, index) => {
        if (entry.status !== 'integrity-checked-untrusted') return;
        const record = entry.record, button = document.createElement('button');
        button.type = 'button'; button.dataset.part = 'select-saved-study';
        button.dataset.recordHash = record.sha256;
        button.textContent = 'Select saved ' + record.selection.structureId.split(':').at(-2) +
          ' [' + record.selection.millerIndices.join(', ') + '] · ' + record.sha256.slice(0, 12);
        button.addEventListener('click', () => { void selectSavedStudy(studies?.[index]); });
        saved.append(button);
      });
      compareSaved();
    } catch (error) { status(error.code || error.message || 'Read unavailable.'); }
  }
  async function exportPackage() {
    const current = host.current();
    try {
      if (!current) return;
      const rev = current.state.project.revision;
      const selected = () => host.current() === current && current.state.project.revision === rev;
      const text = await exportRetainedPlaneProject(current, current.state.project.id, rev, selected);
      if (selected()) { el('package').value = text; resetInspection(); }
    } catch (error) { status(error.code || error.message || 'Export unavailable.'); }
  }
  async function inspectPackage() {
    resetInspection();
    const text = el('package').value;
    if (!text.trim()) return;
    const request = inspection = new AbortController();
    el('inspect').disabled = true;
    el('inspection-status').textContent = 'Checking package integrity…';
    try {
      const read = await inspectRetainedPlanePackage(text, request.signal);
      if (request.signal.aborted || el('package').value !== text) return;
      const dependencies = read.dependencyLedger.dependencies;
      const references = dependencies.filter(item => item.availability === 'reference-only').length;
      const unresolved = dependencies.filter(item => item.kind === 'license' && item.rightsStatus === 'unresolved').length;
      const checked = read.evidence.entries.filter(item => item.status === 'integrity-checked-untrusted').length;
      const disclosure = read.disclosure;
      const missing = disclosure.content.filter(entry => entry.required && entry.availability !== 'included');
      el('inspection-status').textContent = [
        'Revision ' + read.revision, 'Saved revisions: ' + disclosure.revisionCount,
        'Plane records checked: ' + checked + ' of ' + read.evidence.entries.length,
        'Other authored records: ' + disclosure.otherRecords,
        'Package: ' + disclosure.completeness, 'Dependency inventory: ' + disclosure.inventory,
        'Required entries missing: ' + missing.length,
        'Session log: ' + (disclosure.content.find(item => item.id === 'entry:events')?.availability ?? 'undeclared'),
        'References only: ' + references, 'Unresolved licenses: ' + unresolved,
        'Untrusted evidence. No project imported or study executed.'
      ].join(' · ');
      el('inspection').textContent = JSON.stringify(read, null, 2);
      if (checked && checked === read.evidence.entries.length && typeof host.prepareRestore === 'function') {
        reviewedText = text;
        el('prepare-restore').disabled = false;
      }
    } catch (error) {
      if (request.signal.aborted || el('package').value !== text) return;
      const code = ['VALIDATION_FAILED', 'INTEGRITY_MISMATCH', 'RESOURCE_LIMIT', 'REFERENCE_UNRESOLVED']
        .includes(error?.code) ? error.code : 'INVALID_PACKAGE';
      el('inspection-status').textContent = 'Package rejected. No evidence opened.';
      el('inspection').textContent = code;
    } finally {
      if (inspection === request) { inspection = undefined; el('inspect').disabled = false; }
    }
  }
  for (const part of ['structure','h','k','l']) el(part).addEventListener('input', changed);
  el('structure').addEventListener('input', describeElectronicSource);
  for (const name of ['h','k','l']) el(name).addEventListener('input', resetCoverage);
  el('screen').addEventListener('click', screenPlane);
  el('compare').addEventListener('click', comparePlanes);
  el('retain-comparison').addEventListener('click', retainComparisonHistory);
  el('restore-comparison').addEventListener('click', inspectComparisonHistory);
  el('forget-comparison').addEventListener('click', forgetComparisonHistory);
  el('export-comparison').addEventListener('click', exportComparisonRows);
  el('structure').addEventListener('input', stopComparison);
  el('eligible-only').addEventListener('change', listCoverage);
  el('formula').addEventListener('input', filterStructures);
  el('wtb').addEventListener('input', filterStructures);
  el('record-query').addEventListener('input', filterStructures);
  el('electronic-chooser-inspect').addEventListener('click', refreshElectronicChooser);
  async function loadPinnedDFTBCohort() {
    const catalogue = await host.openCatalogue();
    const listed = await inspectVerifiedRetainedStructure(catalogue, { operation: 'list' });
    if (listed.structures.length !== 28 || listed.pack.manifestSHA256 !==
        '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' ||
        listed.pack.catalogueHash !== '7834cefe7a4d3acbcfe28496d6d12bd24475946fc06a8a30d05f8987420519ab')
      throw Object.assign(Error('Pinned cohort unavailable.'), { code: 'COHORT_UNAVAILABLE' });
    const records = [];
    for (const item of listed.structures) {
      const read = await inspectVerifiedRetainedStructure(catalogue, { operation: 'inspect', structureId: item.structureId });
      if (read.pack.manifestSHA256 !== listed.pack.manifestSHA256 || read.structure.id !== item.structureId ||
          read.structure.periodic.length !== 3 || !read.structure.periodic.every(axis => axis === true))
        throw Object.assign(Error('Pinned cohort binding changed.'), { code: 'COHORT_UNAVAILABLE' });
      records.push({ structureId: read.structure.id, structureSHA256: read.structureSHA256, structure: read.structure,
        pack: read.pack, sites: read.structure.sites.map(site => ({ siteId: site.id, element: site.species[0]?.element })),
        sources: read.sources.map(source => ({ id: source.id, hash: source.sha256, license: source.license })) });
    }
    return records;
  }
  const dftbReview = mountDFTBReviewPanel(el, activeBasis, undefined, loadPinnedDFTBCohort);
  for (const event of ['input','change']) el('structure').addEventListener(event, dftbReview.scopeChanged);
  el('periodic-coverage-input').addEventListener('input', () =>
    clearPeriodicCoverage('Caller supplied bytes changed. Inspect again before reusing a report.'));
  for (const event of ['input', 'change']) el('periodic-review-kind').addEventListener(event, () =>
    { clearPeriodicCoverage('Review type changed. Inspect the supplied bytes with the selected reader again.'); showMaterialsProductControls(); });
  for (const event of ['input', 'change']) el('materials-product-selection').addEventListener(event, () => renderMaterialsCloudProducts());
  el('materials-product-filter').addEventListener('input', () => renderMaterialsCloudProducts());
  showMaterialsProductControls();
  for (const event of ['input', 'change']) el('structure').addEventListener(event, () =>
    clearPeriodicCoverage('Exact retained selection changed. Supplied bytes and prior report were cleared.', true));
  for (const part of ['electronic-chooser-mode', 'electronic-chooser-output-select']) {
    el(part).addEventListener('input', () => clearElectronicChooser());
    el(part).addEventListener('change', () => clearElectronicChooser());
  }
  for (const part of ['structure', 'formula', 'wtb', 'record-query']) {
    el(part).addEventListener('input', () => clearElectronicChooser());
    el(part).addEventListener('change', () => clearElectronicChooser());
  }
  trackElectronicInput('structure', 'structure');
  trackElectronicInput('projection-input', 'projectionInput');
  trackElectronicInput('density-input', 'stateDensityInput');
  trackElectronicInput('spectral-product', 'spectralInput');
  trackElectronicInput('motion-input', 'motionInput');
  trackElectronicInput('eligibility-inputs', 'eligibilityInput');
  const trackAggregateElectronicInput = (inputId, parts, value) => {
    trackedElectronicInputs.set(inputId, value());
    for (const part of parts) for (const event of ['input', 'change'])
      el(part).addEventListener(event, () => { void previewElectronicInputEdit(inputId, value()); });
  };
  trackAggregateElectronicInput('orbitalBasis', ['orbital-cell', 'orbital-claims'], () =>
    JSON.stringify([el('orbital-cell').value, el('orbital-claims').value]));
  trackAggregateElectronicInput('planeIndices', ['h', 'k', 'l'], () =>
    JSON.stringify([el('h').value, el('k').value, el('l').value]));
  trackedElectronicInputs.set('projectionSelection', projectionSelectionText());
  for (const part of projectionFields) for (const event of ['input', 'change'])
    el(part).addEventListener(event, () => { void previewElectronicInputEdit('projectionSelection', projectionSelectionText()); });
  trackedElectronicInputs.set('spectralSelection', spectralSelectionText());
  for (const part of ['spectral-from', 'spectral-to']) for (const event of ['input', 'change'])
    el(part).addEventListener(event, () => { void previewElectronicInputEdit('spectralSelection', spectralSelectionText()); });
  el('electronic-invalidation-cancel').addEventListener('click', cancelElectronicInvalidationPreview);
  el('electronic-invalidation-reset').addEventListener('click', resetElectronicInvalidationPreview);
  el('inspect-cell').addEventListener('click', inspectCell);
  el('capability-output').addEventListener('change', refreshCapabilities);
  el('capability-route').addEventListener('click', routeCapability);
  el('inspect-eligibility').addEventListener('click', inspectEligibility);
  el('export-eligibility').addEventListener('click', exportEligibility);
  el('eligibility-inputs').addEventListener('input', eligibilityInputsChanged);
  el('load').addEventListener('click', load);
  el('check').addEventListener('click', checkSelection);
  el('run').addEventListener('click', run);
  el('save').addEventListener('click', save);
  el('read').addEventListener('click', readRecords);
  el('export').addEventListener('click', exportPackage);
  el('inspect').addEventListener('click', inspectPackage);
  el('prepare-restore').addEventListener('click', () => {
    if (!reviewedText || reviewedText !== el('package').value) { resetInspection(); return; }
    if (!host.prepareRestore(reviewedText)) {
      el('inspection-status').textContent = 'Finish the current restore or clear the text in the restore panel first.';
      return;
    }
    el('package').value = '';
    resetInspection();
  });
  el('package').addEventListener('input', resetInspection);
  el('clear-package').addEventListener('click', () => { el('package').value = ''; resetInspection(); });
  el('cancel').addEventListener('click', () => {
    stopComparison(); clear(); clearProjection();
    status('Operation cancelled. Supplied orbital, density, spectrum and motion displays were cleared.');
  });
  refreshCapabilities();
  projectChanged();
  return { projectChanged, dispose() {
    periodicTransportControls?.dispose();
    dftbReview.dispose();
    clearElectronicChooser('Chooser closed. No electronic archive was opened.');
    clearPeriodicCoverage('Workbench closed. Caller supplied coverage bytes and report cleared.', true);
    clear(); el('package').value = ''; resetInspection();
  } };
}
