import { inspectMaterialsProjectBands } from '../../../packages/sdk/src/materials-project-bands.mjs';
import { inspectEnergyOnlyBandVelocityEvidence } from '../../../packages/sdk/src/materials-project-energy-only-band-velocity.mjs';
import { reviewProjectionOrder } from '../../../packages/sdk/src/materials-project-projection-order.mjs';
import { inspectBandPointPair } from '../../../packages/sdk/src/materials-project-band-pair.mjs';
import { compareElectronicStructureProperty, compareMaterialsProjectSourceRow, compareMaterialsProjectTaskRoute } from '../../../packages/sdk/src/materials-project-band-custody.mjs';
import { canonical, object, parseJSON } from '../../../packages/imports/src/json.ts';
import { createMaterialsProjectBandPairSelectionPackage, reopenMaterialsProjectBandPairSelectionPackage }
  from '../../../packages/sdk/src/materials-project-band-package.mjs';

async function readFile(file, limit) {
  if (!file || !file.size || file.size > limit) throw Error('File outside slice limits');
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== file.size) throw Error('Incomplete slice');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

function populate(select, values, selected, describe = value => value) {
  const options = values.map((value, i) => new Option(describe(value, i), String(value)));
  select.replaceChildren(...options);
  select.value = String(selected);
  select.disabled = values.length < 2;
}

function projectionText({identity,selection,projection}) {
  return projection
    ? selection.siteId + ' · ' + selection.orbital + ' · raw projection ' + projection.rawValue +
      (identity.projectorDefinition ? ' · Projector: ' + identity.projectorDefinition : ' · Projector definition unavailable.')
    : 'This slice supplies energy only. Site projections are unavailable.';
}

function render(read, value) {
  const { identity, selection, projection, sourcePosition } = value;
  read('energy').textContent = value.energyEV + ' eV relative to ' + identity.energyZero;
  read('projection').textContent = projectionText(value);
  const group=value.sourceGroup;
  if (group) {
    const why={
      MISSING_GROUP_MEMBER:'a declared member is missing',
      GROUP_SPAN_TOO_WIDE:'the energy span exceeds the check tolerance',
      NEARBY_BAND_OUTSIDE_GROUP:'a nearby band lies outside the declared group',
      AMBIGUOUS_PROJECTION_ORDER:'the projection axes are ambiguous',
      NEARBY_ORIGINAL_BAND:'the supplied energy column includes another nearby band',
      NONFINITE_GROUP_SUM:'the sum exceeds the numeric range'
    };
    read('projection').textContent += ' · Group ' + group.groupId + ' (' + group.matched + '/' +
      group.declared + ' mapped). ' + (group.status==='declared-group-only'
        ? 'Raw sum for this site and orbital: ' + group.rawSum + '.'
        : 'Group sum withheld because ' + why[group.reason] + '.') +
      ' Completeness is unverified. The weights are unnormalized.';
  }
  read('comparison').textContent = [
    value.matchedSourcePoint ? 'The supplied point agrees.' : 'No independent point comparison.',
    value.matchedSourceChecks ? 'Two supplied projection entries agree.' : '',
    value.matchedProjectorDefinition ? 'The projector definition agrees with the receipt.' : '',
    'Source authenticity and reuse rights are unverified.'
  ].filter(Boolean).join(' ');
  read('trace').textContent = JSON.stringify({
    materialId:identity.materialId, taskId:identity.taskId, sampling:identity.sampling,
    selection, kFractional:value.kFractional, coordinateConvention:identity.coordinateConvention,
    sourcePosition:sourcePosition ?? null, energyEV:value.energyEV, energyZero:identity.energyZero,
    projection, projectionGap:value.projectionGap, exportSHA256:value.exportSHA256,
    inspectionSHA256:value.inspectionSHA256,
    projectorDefinition:identity.projectorDefinition ?? null,
    matchedProjectorDefinition:value.matchedProjectorDefinition,
    structureSHA256:identity.structureSHA256, methodSHA256:identity.methodSHA256,
    sourceSHA256:identity.sourceSHA256, rightsSHA256:identity.rightsSHA256,
    rightsQualification:'rightsSHA256 is identity evidence only; source authenticity and reuse rights are unverified.',
    matchedSourcePoint:value.matchedSourcePoint, matchedSourceChecks:value.matchedSourceChecks,
    sourceGroup:value.sourceGroup ?? null,
    normalized:value.normalized, omittedWeight:value.omittedWeight, stateDensity:value.stateDensity,
    sourceVerified:value.sourceVerified, rightsVerified:value.rightsVerified,
    motionQualified:value.motionQualified, modelAdmissionCount:value.modelAdmissionCount,
    includedInJarvisReference:value.includedInJarvisReference, scope:value.scope
  }, null, 2);
  read('result').hidden = false;
}

function explainSharedWeights(result) {
  if (!result) return '';
  switch (result.status) {
    case 'consistent': return ' All ' + result.compared + ' shared projection entries match.';
    case 'conflict': return ' ' + result.conflicts + ' of ' + result.compared +
      ' shared projection entries disagree. Check the labels and raw weights against the original row.';
    case 'no-overlap': return ' No original site and orbital positions overlap.';
    case 'missing-controls': return ' Supply two independent entries for each projection table.';
    case 'ambiguous-order': return ' Projection axis order is ambiguous. Check a distinguishable off-diagonal entry.';
    case 'missing-projector': return ' Supply both projector definitions to compare weights.';
    case 'different-projector': return ' Projector definitions differ. Projection comparison withheld.';
    default: return '';
  }
}

function explainAgreement({reason,energyAgreement}) {
  switch (reason) {
    case 'SAME_SUPPLIED_POINT':
      return energyAgreement ? 'Same original occurrence. The supplied energies match exactly.'
        : 'Same original occurrence. The supplied energies disagree. Check the source entries.';
    case 'MISSING_BRANCH': return 'Correct the unavailable selection before comparing energies.';
    case 'MISSING_SOURCE_POINT': return 'Both receipts need a matched original point to compare energies.';
    case 'DIFFERENT_CALCULATION': return 'Calculation records differ. Check the material, task, structure, method and source.';
    case 'DIFFERENT_OCCURRENCE': return 'Different original occurrences. Check the spin, band and point indices, even at repeated coordinates.';
    case 'DIFFERENT_SAMPLING': return 'Sampling or fractional coordinates differ.';
    case 'DIFFERENT_ENERGY_REFERENCE': return 'Energy references differ. Check both supplied energy zeros.';
    default: return 'Energy comparison unavailable.';
  }
}

export function mountBandSlice(root) {
  const read = name => root.querySelector('[data-band="' + name + '"]');
  const axes = ['spin','band','point','site','orbital'];
  let loaded, lastInput, firstPhase, pending, savedURL, pairPending, evidencePending, velocityPending, displayed,
    pairSavedURL, pairExportPending, pairExportGeneration = 0, reopenPending, reopenGeneration = 0;
  const records = ['row','method','rights'];

  function clearPairExport(message = '') {
    pairExportGeneration++;
    pairExportPending?.abort();
    pairExportPending = undefined;
    if (pairSavedURL) URL.revokeObjectURL(pairSavedURL);
    pairSavedURL = undefined;
    read('pairdownload').hidden = true;
    read('pairdownload').removeAttribute('href');
    read('pairstatus').textContent = message;
    read('exportpair').disabled = !firstPhase || !lastInput?.expected;
  }

  function invalidateReopen(message = 'Reopen inputs changed. Inspect again.') {
    reopenGeneration++;
    reopenPending?.abort();
    reopenPending = undefined;
    read('cancelreopen').disabled = true;
    read('reopenresult').hidden = true;
    read('reopenresult').textContent = '';
    read('reopenstatus').textContent = message;
    read('reopenpair').disabled = !read('pairpackage').files.length;
  }

  async function readOptionalFile(file, size) {
    return file ? readFile(file, size) : null;
  }

  async function exportPairSelections() {
    if (!firstPhase || !lastInput?.expected || pairExportPending) return;
    clearPairExport('Checking both exact selections for one bounded export…');
    const generation = pairExportGeneration;
    const job = pairExportPending = new AbortController();
    read('exportpair').disabled = true;
    try {
      const output = await createMaterialsProjectBandPairSelectionPackage([firstPhase, lastInput], job.signal);
      if (job.signal.aborted || generation !== pairExportGeneration || !firstPhase || !lastInput?.expected) return;
      const blob = new Blob([output.text], {type:'application/json'});
      if (blob.size > 65536 || typeof URL.createObjectURL !== 'function') throw Error();
      pairSavedURL = URL.createObjectURL(blob);
      read('pairdownload').href = pairSavedURL;
      read('pairdownload').hidden = false;
      read('pairstatus').textContent = 'One package prepared · two selection receipts · ' + output.bytes +
        ' bytes · source slices excluded. Choose Download to save it.';
    } catch {
      if (!job.signal.aborted && generation === pairExportGeneration)
        read('pairstatus').textContent = 'Pair export withheld. Reinspect both selections and check the 64 KiB package limit.';
    } finally {
      if (pairExportPending === job) {
        pairExportPending = undefined;
        read('exportpair').disabled = !firstPhase || !lastInput?.expected;
      }
    }
  }

  async function reopenPairSelections() {
    const packageFile = read('pairpackage').files[0];
    if (!packageFile || reopenPending) return;
    invalidateReopen('Reading the receipt package and any selected source slices…');
    const generation = reopenGeneration;
    const job = reopenPending = new AbortController();
    read('cancelreopen').disabled = false;
    read('reopenpair').disabled = true;
    const sourceFiles = [read('pairfirst').files[0] ?? null, read('pairsecond').files[0] ?? null];
    const structureFiles = [read('pairstructurefirst').files[0] ?? null, read('pairstructuresecond').files[0] ?? null];
    const structureInputs = ['first', 'second'].map(which => {
      const sourceSiteIndex = read('map' + which + 'source').value;
      const structureSiteIndex = read('map' + which + 'index').value;
      const structureSiteId = read('map' + which + 'id').value;
      const siteMappings = sourceSiteIndex !== '' && structureSiteIndex !== '' && structureSiteId !== '' &&
        Number.isSafeInteger(Number(sourceSiteIndex)) && Number.isSafeInteger(Number(structureSiteIndex))
        ? [{ sourceSiteIndex: Number(sourceSiteIndex), structureSiteIndex: Number(structureSiteIndex), structureSiteId }]
        : [];
      return { siteMappings };
    });
    try {
      const packageText = await readFile(packageFile, 65536);
      const [sourceTexts, structureTexts] = await Promise.all([
        Promise.all(sourceFiles.map(file => readOptionalFile(file, 1048576))),
        Promise.all(structureFiles.map(file => readOptionalFile(file, 1048576)))
      ]);
      if (job.signal.aborted || generation !== reopenGeneration || packageFile !== read('pairpackage').files[0] ||
          sourceFiles[0] !== (read('pairfirst').files[0] ?? null) || sourceFiles[1] !== (read('pairsecond').files[0] ?? null) ||
          structureFiles[0] !== (read('pairstructurefirst').files[0] ?? null) ||
          structureFiles[1] !== (read('pairstructuresecond').files[0] ?? null)) return;
      const structureEvidence = structureTexts.map((structureText, index) => structureText === null ? null :
        { structureText, siteMappings: structureInputs[index].siteMappings });
      const result = await reopenMaterialsProjectBandPairSelectionPackage(packageText, sourceTexts, job.signal, structureEvidence);
      if (job.signal.aborted || generation !== reopenGeneration || packageFile !== read('pairpackage').files[0]) return;
      read('reopenresult').textContent = JSON.stringify(result, null, 2);
      read('reopenresult').hidden = false;
      const reopened = result.phases.filter(phase => phase.status === 'reopened').length;
      const verifiedStructures = result.phases.filter(phase => phase.geometry?.status === 'verified-local-structure-digest').length;
      read('reopenstatus').textContent = 'Cold reopen checked ' + reopened + ' of 2 source bindings and verified ' +
        verifiedStructures + ' ordered structure digests. Missing or mismatched inputs remain held; rights, phase identity and physical agreement remain unverified.';
    } catch (error) {
      if (!job.signal.aborted && generation === reopenGeneration)
        read('reopenstatus').textContent = error?.code === 'RESOURCE_LIMIT'
          ? 'Package or source slice exceeds its bounded UTF-8 input limit.'
          : 'Cold reopen withheld. Check the receipt package and exact selected local source bytes.';
    } finally {
      if (reopenPending === job) {
        reopenPending = undefined;
        read('cancelreopen').disabled = true;
        read('reopenpair').disabled = !read('pairpackage').files.length;
      }
    }
  }

  function clearEvidence(forget = false) {
    evidencePending?.abort();
    evidencePending = undefined;
    if (displayed) render(read,displayed);
    if (forget) read('property').checked = false;
    if (forget) for (const key of [...records,'route','digest']) read(key).value = '';
    read('evidence').textContent = '';
    read('verify').disabled = !lastInput?.expected || records.some(key => !read(key).files.length);
  }

  function updateVelocityControl() {
    const file = read('velocityfile').files[0];
    const eligible = lastInput?.expected && displayed?.projection === null && displayed.identity.sampling === 'uniform' &&
      ['nonpolarized','collinear'].includes(displayed.identity.spin);
    read('velocitycheck').disabled = !eligible || !file;
  }

  function clearVelocity(forget = false) {
    velocityPending?.abort();
    velocityPending = undefined;
    read('velocitystatus').textContent = '';
    read('velocityresult').textContent = '';
    read('velocityresult').hidden = true;
    if (forget) read('velocityfile').value = '';
    updateVelocityControl();
  }

  function signed(value) {
    return (value < 0 ? '−' : '+') + String(Math.abs(value));
  }

  function renderVelocityReview(value, derivative) {
    const axisVector = values => 'x ' + signed(values[0]) + ', y ' + signed(values[1]) + ', z ' + signed(values[2]);
    const refined = value.refinedVelocity;
    const tolerances = refined.tolerances;
    read('velocityresult').textContent = [
      'Arithmetic status: ' + value.status + '.',
      'Selected energy: ' + value.selection.energyEV + ' eV relative to ' + value.selection.energyZero + '.',
      'Source band ' + value.selection.sourceBandIndex + ', original point ' + value.selection.sourceKIndex +
        ', spin ' + value.selection.spin + '.',
      'Geometry binding: ' + value.geometry.orderedStructureBinding + '; structure authentication is not established.',
      'Declared Cartesian derivative: ' + axisVector(derivative.components) + ' eV·Å.',
      'Three-level finite-difference gradients (eV·Å): ' + refined.gradientLevelsEVAngstrom.map((gradient,index)=>
        refined.stepAngstromInverse[index] + ' Å⁻¹: ' + axisVector(gradient)).join('; ') + '.',
      'Declared signed velocity: ' + axisVector(refined.declaredVelocityMetersPerSecond) + ' m/s.',
      'Velocity from the supplied derivative: ' + axisVector(refined.derivativeVelocityMetersPerSecond) + ' m/s.',
      'Reader comparison tolerances: derivative gradient ±' + tolerances.gradientAbsEVAngstrom + ' eV·Å plus ' +
        tolerances.gradientRel + ' relative; refinement ±' + tolerances.refinementAbsEVAngstrom + ' eV·Å plus ' +
        tolerances.refinementRel + ' relative; velocity ±' + tolerances.velocityAbsMetersPerSecond +
        ' m/s plus ' + tolerances.velocityRel + ' relative.',
      'Uncertainty: none supplied; these reader comparison tolerances are not uncertainty estimates.',
      'Scientific limits: nondegeneracy and isolated-state continuity are caller declarations and remain unverified; between-position continuity, source authenticity and reuse rights are unverified. No physical or scientific qualification, model admission or solver execution.'
    ].join('\n');
    read('velocityresult').hidden = false;
  }

  async function reviewEnergyOnlyVelocity() {
    clearVelocity();
    updateVelocityControl();
    if (read('velocitycheck').disabled) return;
    const input = lastInput;
    const selected = displayed;
    const file = read('velocityfile').files[0];
    const job = velocityPending = new AbortController();
    read('velocitycheck').disabled = true;
    read('velocitystatus').textContent = 'Checking the local claim against the current inspected slice and saved selection…';
    try {
      const claim = object(parseJSON(await readFile(file,1048576)),
        ['schema','binding','pathOnly','sourceBandCount','reciprocalConvention','geometry','stateDeclaration','stencil','derivative','velocity']);
      if (job.signal.aborted || input !== lastInput || selected !== displayed || file !== read('velocityfile').files[0]) return;
      if (claim.schema !== 'mp-energy-only-refined-band-velocity-claim@1') throw Error();
      const binding=object(claim.binding,['exportSHA256','inspectionSHA256','selection']);
      if (binding.exportSHA256!==input.expected.exportSHA256 ||
          binding.inspectionSHA256!==input.expected.inspectionSHA256 || canonical(binding.selection)!==canonical(input.selection))
        throw Object.assign(Error(),{code:'STALE_SELECTION'});
      const { binding: _binding, ...declaration } = claim;
      const request = { ...declaration, schema:'mp-energy-only-refined-band-velocity@1',
        expected:input.expected, selection:input.selection, sourceText:input.sourceText };
      const value = await inspectEnergyOnlyBandVelocityEvidence(request,job.signal);
      if (job.signal.aborted || input !== lastInput || selected !== displayed || file !== read('velocityfile').files[0]) return;
      renderVelocityReview(value,request.derivative);
      read('velocitystatus').textContent = 'Supplied-data arithmetic check complete. Declarations, provenance and physical meaning remain unverified.';
    } catch (error) {
      if (job.signal.aborted || input !== lastInput || selected !== displayed || file !== read('velocityfile').files[0]) return;
      read('velocityresult').textContent = '';
      read('velocityresult').hidden = true;
      read('velocitystatus').textContent = error.code === 'RESOURCE_LIMIT'
        ? 'The combined claim, inspected slice and receipt exceeds the SDK 1 MiB input limit.'
        : 'Velocity review withheld. Check the exact current saved selection, energy-only slice, original point map, geometry and supplied stencil evidence.';
    } finally {
      if (velocityPending === job) {
        velocityPending = undefined;
        updateVelocityControl();
      }
    }
  }

  async function compareOriginal() {
    clearEvidence();
    if (read('verify').disabled) return;
    const input = lastInput;
    const digest = read('digest').value ?? '';
    const route = read('route').files[0];
    const property = read('property').checked;
    if ((property || route || digest) && (!route || !/^[a-f0-9]{64}$/.test(digest))) {
      read('evidence').textContent = 'Choose the task route and enter its saved 64-character lowercase SHA-256, or clear both fields.';
      return;
    }
    const job = evidencePending = new AbortController();
    read('verify').disabled = true;
    read('evidence').textContent = 'Checking the original position and record digests…';
    try {
      const files = records.map(name => read(name).files[0]);
      if (route) files.push(route);
      const size = new TextEncoder().encode(JSON.stringify(input)).length +
        files.reduce((total,file) => total + file.size, 0);
      if (size > 1048576) throw Object.assign(Error(),{code:'RESOURCE_LIMIT'});
      const [sourceRecordText,methodRecordText,rightsRecordText,routeText] =
        await Promise.all(files.map(file => readFile(file,1048576)));
      if (job.signal.aborted) return;
      const request = { ...input, sourceRecordText, methodRecordText, rightsRecordText };
      const compare = property ? compareElectronicStructureProperty : compareMaterialsProjectTaskRoute;
      const { sourceRow, receipt, taskRoute } = route
        ? await compare(request,digest,routeText,job.signal)
        : await compareMaterialsProjectSourceRow(request,job.signal);
      if (job.signal.aborted || input !== lastInput) return;
      const original = receipt.sourcePosition;
      const weights = sourceRow.projection === 'matched'
        ? 'Two raw entries match at their original site and orbital indices, including the selected entry. The original table agrees with all ' + sourceRow.mappedWeights + ' exported weights at this band and point.'
        : sourceRow.projection === 'absent-in-record'
          ? 'Energy only. The source row has no projections.'
          : 'Energy only. The source row contains projections omitted from this slice.';
      const provenance = taskRoute?.status === 'matched-identifiers'
        ? ' The material and band task match the saved response. Release, collection and sampling remain unchecked.'
        : taskRoute
        ? ' The pinned property record matches this material, task, release, collection and sampling.'
        : ' Task route unchecked.';
      const column = taskRoute?.group?.column;
      let group = taskRoute?.group?.status === 'matched-declaration'
        ? ' The property record matches all ' + taskRoute.group.compared + ' declared members. Only the selected row was checked against the calculation table.'
        : receipt.groupReview ? ' The comparison covers the selected row only. The group needs separate evidence.' : '';
      if (column?.nearby) {
        group = ' Group sum withheld. Additional bands within the group tolerance in the supplied column: ' +
          column.nearby + '. Check the full group before cropping.';
        render(read,{...displayed,sourceGroup:{...displayed.sourceGroup,status:'withheld',
          reason:'NEARBY_ORIGINAL_BAND',rawSum:null}});
      } else if (column) {
        group += ' Checked all ' + column.checked + ' supplied band energies at this spin and point.';
      }
      read('evidence').textContent = 'Task ' + receipt.identity.taskId + ' · original band ' + original.bandIndex +
        ' · point ' + original.kIndex + ' · ' + original.spin + '. The energy, coordinates and record digests match. ' +
        weights + provenance + group + ' Source authenticity and reuse rights remain unverified.';
    } catch (error) {
      if (job.signal.aborted || input !== lastInput) return;
      read('evidence').textContent = error.code === 'RESOURCE_LIMIT'
        ? 'Record check exceeds the input limit. Keep the entire selection and its records within 1 MiB.'
        : error.code === 'STALE_SELECTION'
          ? 'Record check withheld. Check the task route, saved digest, original point, raw entries and exact record bytes against the receipt.'
          : 'Record check withheld. Check the UTF-8 row, method and rights files, source indices and projection controls.';
    } finally {
      if (evidencePending === job) {
        evidencePending = undefined;
        read('verify').disabled = false;
      }
    }
  }

  function clearResult(forgetVelocity = false) {
    displayed = undefined;
    clearEvidence(true);
    clearVelocity(forgetVelocity);
    pending?.abort();
    pending = undefined;
    pairPending?.abort();
    pairPending = undefined;
    if (savedURL) URL.revokeObjectURL(savedURL);
    savedURL = undefined;
    clearPairExport();
    read('save').hidden = true;
    read('save').removeAttribute('href');
    read('result').hidden = true;
    read('keep').hidden = true;
    read('compare').disabled = true;
    read('exportpair').disabled = true;
    read('pair').textContent = '';
    lastInput = undefined;
    for (const key of ['energy','projection','comparison','order','trace']) read(key).textContent = '';
  }

  function reset() {
    clearResult(true);
    loaded = undefined;
    lastInput = undefined;
    read('identity').textContent = '';
    read('axes').hidden = true;
    for (const name of axes) read(name).replaceChildren();
    read('load').disabled = !read('slice').files.length || !read('receipt').files.length;
    read('status').textContent = read('load').disabled ? 'Choose both files.' : 'Ready to inspect the selection file.';
  }

  function clearFirst() {
    pairPending?.abort();
    pairPending = undefined;
    firstPhase = undefined;
    clearPairExport();
    read('first').textContent = '';
    read('compare').disabled = true;
    read('pair').textContent = '';
  }

  function showAxes(value, sourceText) {
    const { identity, selection } = value;
    const { kpoints, sourceIndices } = parseJSON(sourceText);
    const spins = identity.spin==='collinear' ? ['up','down'] : ['nonpolarized'];
    read('identity').textContent = identity.materialId + ' · task ' + identity.taskId + ' · ' + identity.sampling;
    populate(read('spin'), spins, selection.spin);
    populate(read('band'), Array.from({length:value.bandCount},(_,i)=>i), selection.bandIndex,
      i=>sourceIndices?.bands ? i+' · source '+sourceIndices.bands[i] : String(i));
    populate(read('point'), kpoints.map((_,i)=>i), selection.kIndex,
      i=>i+(sourceIndices?.kpoints ? ' · source '+sourceIndices.kpoints[i] : '')+' · ('+kpoints[i].join(', ')+')');
    populate(read('site'), value.projection ? identity.siteIds : ['Unavailable'], selection.siteId ?? 'Unavailable',
      (site,i)=>value.projection && sourceIndices?.sites ? site+' · source '+sourceIndices.sites[i] : site);
    populate(read('orbital'), identity.orbitals ?? ['Unavailable'], selection.orbital ?? 'Unavailable',
      (orbital,i)=>sourceIndices?.orbitals ? orbital+' · source '+sourceIndices.orbitals[i] : orbital);
    read('axes').hidden = false;
  }

  async function inspect(reload) {
    if (reload) reset();
    else if (!loaded) return;
    clearResult(reload);
    const request = pending = new AbortController();
    read('compare').disabled = true;
    read('status').textContent = 'Checking the slice and selection…';
    try {
      let input = loaded;
      if (reload) {
        const [sourceText, receipt] = await Promise.all([
          readFile(read('slice').files[0],1048576), readFile(read('receipt').files[0],65536)
        ]);
        if (request.signal.aborted) return;
        input = { ...object(parseJSON(receipt),['expected','selection']), sourceText };
      } else {
        const projected = loaded.selection.siteId!==null;
        input = { ...loaded, selection:{
          spin:read('spin').value, bandIndex:Number(read('band').value), kIndex:Number(read('point').value),
          siteId:projected ? read('site').value : null, orbital:projected ? read('orbital').value : null
        } };
      }
      const value = await inspectMaterialsProjectBands(input, request.signal);
      if (request.signal.aborted) return;
      const orderCheck = reviewProjectionOrder(value, input.sourceText);
      if (reload) {
        showAxes(value,input.sourceText);
        loaded = input;
      }
      const receipt = JSON.stringify({
        expected:{...input.expected,inspectionSHA256:value.inspectionSHA256}, selection:value.selection
      });
      render(read,value);
      displayed = value;
      lastInput = { ...input, expected:{...input.expected, inspectionSHA256:value.inspectionSHA256} };
      read('keep').hidden = false;
      read('compare').disabled = !firstPhase;
      read('exportpair').disabled = !firstPhase || !lastInput?.expected;
      const guidance = {
        'energy-only': 'Energy-only slice; no site projection order is available.',
        'missing-source-checks': 'Projection order is undetermined because independent source checks are missing.',
        'distinct-axis-lengths': 'Site and orbital axes have different lengths; the supplied ordering remains unverified.',
        'transpose-distinguished': 'The checked values would change if these axes were swapped. Source origin remains unverified.',
        'ambiguous-square': 'Ambiguous square projection table: the supplied checks cannot distinguish the two axis orders. Choose an independent entry whose value differs from its mirror, then inspect again.'
      };
      read('order').textContent = 'Projection order check: ' + orderCheck + '. ' + guidance[orderCheck];
      const file = new Blob([receipt],{type:'application/json'});
      if (file.size<=65536 && typeof URL.createObjectURL==='function') {
        savedURL = URL.createObjectURL(file);
        read('save').href = savedURL;
        read('save').hidden = false;
      }
      read('status').textContent = 'Band ' + value.selection.bandIndex + ' · point ' + value.selection.kIndex +
        ' · ' + value.selection.spin + '. Values use the supplied calculation only.' +
        (input.expected.inspectionSHA256 ? ' Saved selection matches.' : '') +
        (read('save').hidden ? ' Saving is unavailable for this selection.' : '');
      read('compare').disabled = !firstPhase || !lastInput;
      read('exportpair').disabled = !firstPhase || !lastInput?.expected;
      updateVelocityControl();
    } catch (error) {
      if (request.signal.aborted) return;
      lastInput = {readFailure:error.code || 'VALIDATION_FAILED'};
      read('compare').disabled = !firstPhase;
      updateVelocityControl();
      read('status').textContent = error.code==='STALE_SELECTION'
        ? 'The selection conflicts with the slice or its independent checks. Restore the pinned selection or change the receipt.'
        : 'Check the UTF-8 slice, file sizes, spin channels and selection format.';
    }
  }

  for (const name of ['slice','receipt']) read(name).addEventListener('change',reset);
  for (const name of [...records,'route']) read(name).addEventListener('change',()=>clearEvidence());
  read('digest').addEventListener('input',()=>clearEvidence());
  read('property').addEventListener('change',()=>clearEvidence());
  read('verify').addEventListener('click',compareOriginal);
  read('forget').addEventListener('click',()=>clearEvidence(true));
  read('velocityfile').addEventListener('change',()=>clearVelocity());
  for (const name of ['pairpackage','pairfirst','pairsecond','pairstructurefirst','pairstructuresecond',
    'mapfirstsource','mapfirstindex','mapfirstid','mapsecondsource','mapsecondindex','mapsecondid'])
    read(name).addEventListener('change',()=>invalidateReopen());
  read('exportpair').addEventListener('click',exportPairSelections);
  read('reopenpair').addEventListener('click',reopenPairSelections);
  read('cancelreopen').addEventListener('click',()=>invalidateReopen('Cold reopen cancelled.'));
  read('clearreopen').addEventListener('click',()=>{
    invalidateReopen('Cold reopen files and result cleared.');
    for (const name of ['pairpackage','pairfirst','pairsecond','pairstructurefirst','pairstructuresecond',
      'mapfirstsource','mapfirstindex','mapfirstid','mapsecondsource','mapsecondindex','mapsecondid']) read(name).value='';
    read('reopenpair').disabled=true;
  });
  read('velocitycheck').addEventListener('click',reviewEnergyOnlyVelocity);
  for (const name of axes) read(name).addEventListener('change',()=>inspect(false));
  read('load').addEventListener('click',()=>inspect(true));
  read('clear').addEventListener('click',()=>{
    read('slice').value = read('receipt').value = '';
    clearFirst();
    reset();
    invalidateReopen('All selection and reopen files and results cleared.');
    for (const name of ['pairpackage','pairfirst','pairsecond','pairstructurefirst','pairstructuresecond',
      'mapfirstsource','mapfirstindex','mapfirstid','mapsecondsource','mapsecondindex','mapsecondid']) read(name).value='';
    read('reopenpair').disabled=true;
  });
  read('keep').addEventListener('click',()=>{
    if (!lastInput) return;
    pairPending?.abort();
    pairPending = undefined;
    firstPhase = { ...lastInput, expected:{...lastInput.expected}, selection:{...lastInput.selection} };
    read('first').textContent = 'First phase kept in this page memory: ' +
      firstPhase.expected.materialId + ' · task ' + firstPhase.expected.taskId +
      ' · kept inspected selection ' + JSON.stringify(firstPhase.selection) +
      '. It is not saved or exported.';
    read('compare').disabled = !lastInput;
    read('pair').textContent = '';
    clearPairExport();
  });
  read('removefirst').addEventListener('click',clearFirst);
  read('compare').addEventListener('click',async()=>{
    if (!firstPhase || !lastInput) return;
    pairPending?.abort();
    const request = pairPending = new AbortController();
    read('compare').disabled = true;
    read('pair').textContent = 'Checking both phase selections…';
    try {
      const result = await inspectBandPointPair([firstPhase,lastInput],request.signal);
      if (request.signal.aborted || pairPending!==request) return;
      const describe = (name,phase,input) => {
        if (phase.status!=='inspected') return name + ': unavailable (' + phase.code + ').';
        const point=phase.value.originalPoint;
        const original=point ? point.spin + ' · band ' + point.bandIndex + ' · point ' + point.kIndex
          : 'not independently pinned';
        return name + ' (' + input.expected.materialId + ' · task ' + input.expected.taskId +
          ', original point ' + original + ', ' +
          (name==='Kept first phase'?'kept inspected selection ':'current local selection ') +
          JSON.stringify(input.selection) + '): ' + phase.value.energyEV + ' eV (' +
          phase.value.energyZero + ') · ' + phase.value.orderCheck + '.';
      };
      read('pair').textContent = describe('Kept first phase',result.phases[0],firstPhase) + ' · ' +
        describe('Current phase',result.phases[1],lastInput) +
        ' ' + (result.comparison.energyAgreement===null ? 'Energy comparison withheld. ' : '') +
        explainAgreement(result.comparison) + explainSharedWeights(result.projectionAgreement) +
        ' These checks do not establish independent calculations, source authenticity, reuse rights, phase identity, or physical value agreement.';
    } catch {
      if (!request.signal.aborted) read('pair').textContent = 'Pair inspection could not be completed.';
    } finally {
      if (pairPending===request) {
        pairPending = undefined;
        read('compare').disabled = !firstPhase || !lastInput;
      }
    }
  });
  reset();
}
