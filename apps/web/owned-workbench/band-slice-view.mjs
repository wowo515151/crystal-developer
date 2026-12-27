import { inspectMaterialsProjectBands } from '../../../packages/sdk/src/materials-project-bands.mjs';
import { reviewProjectionOrder } from '../../../packages/sdk/src/materials-project-projection-order.mjs';
import { object, parseJSON } from '../../../packages/imports/src/json.ts';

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

function render(read, value) {
  const { identity, selection, projection, sourcePosition } = value;
  read('energy').textContent = value.energyEV + ' eV relative to ' + identity.energyZero;
  read('projection').textContent = projection
    ? selection.siteId + ' · ' + selection.orbital + ' · raw projection ' + projection.rawValue +
      (identity.projectorDefinition ? ' · Projector: ' + identity.projectorDefinition : ' · Projector definition unavailable.')
    : 'This slice supplies energy only. Site projections are unavailable.';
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
    normalized:value.normalized, omittedWeight:value.omittedWeight, stateDensity:value.stateDensity,
    sourceVerified:value.sourceVerified, rightsVerified:value.rightsVerified,
    motionQualified:value.motionQualified, modelAdmissionCount:value.modelAdmissionCount,
    includedInJarvisReference:value.includedInJarvisReference, scope:value.scope
  }, null, 2);
  read('result').hidden = false;
}

export function mountBandSlice(root) {
  const read = name => root.querySelector('[data-band="' + name + '"]');
  const axes = ['spin','band','point','site','orbital'];
  let loaded, pending, savedURL;

  function clearResult() {
    pending?.abort();
    pending = undefined;
    if (savedURL) URL.revokeObjectURL(savedURL);
    savedURL = undefined;
    read('save').hidden = true;
    read('save').removeAttribute('href');
    read('result').hidden = true;
    for (const key of ['energy','projection','comparison','order','trace']) read(key).textContent = '';
  }

  function reset() {
    clearResult();
    loaded = undefined;
    read('identity').textContent = '';
    read('axes').hidden = true;
    for (const name of axes) read(name).replaceChildren();
    read('load').disabled = !read('slice').files.length || !read('receipt').files.length;
    read('status').textContent = read('load').disabled ? 'Choose both files.' : 'Ready to inspect the selection file.';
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
    clearResult();
    const request = pending = new AbortController();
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
    } catch (error) {
      if (request.signal.aborted) return;
      read('status').textContent = error.code==='STALE_SELECTION'
        ? 'The selection conflicts with the slice or its independent checks. Restore the pinned selection or change the receipt.'
        : 'Check the UTF-8 slice, file sizes, spin channels and selection format.';
    }
  }

  for (const name of ['slice','receipt']) read(name).addEventListener('change',reset);
  for (const name of axes) read(name).addEventListener('change',()=>inspect(false));
  read('load').addEventListener('click',()=>inspect(true));
  read('clear').addEventListener('click',()=>{
    read('slice').value = read('receipt').value = '';
    reset();
  });
  reset();
}
