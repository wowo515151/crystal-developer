import { inspectElectronMotionClaimMetadata, matchElectronMotionClaimToProjection } from '../../../packages/data/src/electron-motion-claim-metadata.ts';
import { computeRetainedStateDensityProductSHA256, hasIsolatedDensityRow, inspectRetainedStateDensityMetadata } from '../../../packages/data/src/retained-state-density-metadata.ts';

/** Build explicitly synthetic arithmetic input bound to one inspected v2 row. */
export function buildSyntheticElectronMotionClaim(selected, projection, entry) {
  if (!selected?.structure?.id || !/^[a-f0-9]{64}$/.test(selected.structureSHA256 ?? '') ||
      !projection || projection.schema !== 'declared-projected-bands@2' ||
      !Array.isArray(projection.entries) || !projection.entries.includes(entry) || !Array.isArray(selected.structure.lattice?.vectors))
    throw Error('A selected structure and one inspected v2 projection row are required.');
  const evidence = projection.sourceEvidence;
  if (!evidence?.calculationId || !evidence?.fileSHA256 || !evidence?.note)
    throw Error('A source-hash-bound v2 projection is required for the synthetic example.');
  const [a,b,c] = selected.structure.lattice.vectors;
  const cross = (u,v) => [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
  const dot = (u,v) => u.reduce((sum,value,index) => sum + value*v[index], 0);
  const determinant = dot(a,cross(b,c));
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12)
    throw Error('Retained reciprocal cell is unavailable.');
  const reciprocal = [cross(b,c),cross(c,a),cross(a,b)].map(row => row.map(value => value * (2*Math.PI/determinant)));
  const kCartesian = [0,1,2].map(axis => reciprocal.reduce((sum,row,index) => sum + entry.k[index]*row[axis],0));
  const context = { crystalId: selected.structure.id, crystalSHA256: selected.structureSHA256,
    sourceId: evidence.calculationId, sourceSHA256: evidence.fileSHA256, sourceEvidenceNote: evidence.note,
    referenceFrameId: selected.structure.id + ':crystal-cartesian', frameKind: 'crystal-cartesian', kCartesian,
    reciprocalUnit: 'angstrom^-1', reciprocalConvention: 'includes-2pi', energyZero: projection.energyZero,
    stateId: 'synthetic:band-' + entry.band, bandIndex: entry.band, spinConvention: 'total-spinor',
    spinState: 'total-spinor-no-axis', pathOnly: false,
    degeneracyState: entry.degeneracyGroup ? 'degenerate' : 'nondegenerate',
    stateContinuity: 'isolated-away-from-crossings',
    continuityEvidence: 'Synthetic example only; state continuity is not verified.' };
  const gradient = [0.2,-0.1,0.3], step = 0.001, factor = 1e-10 / 6.582119569e-16;
  const axes = [0,1,2].map(index => ({ axisId: 'cartesian-' + ['x','y','z'][index],
    vector: [0,1,2].map(axis => axis === index ? 1 : 0), step, stepUnit: 'angstrom^-1' }));
  const finiteDifferences = axes.flatMap((axis,index) => [-1,1].map(sign => ({ axisId: axis.axisId,
    context, sourceId: context.sourceId, side: sign < 0 ? 'minus' : 'plus',
    kCartesian: context.kCartesian.map((value,axisIndex) => value + sign*step*axis.vector[axisIndex]),
    energy: entry.energy + sign*gradient[index]*step, energyUnit: 'eV' })));
  return { schema: 'electron-motion-claim@1', context,
    gradient: { components: gradient, unit: 'eV*angstrom', context, sourceId: context.sourceId },
    velocity: { components: gradient.map(value => value*factor), unit: 'm/s', context, sourceId: context.sourceId },
    axes, finiteDifferences };
}

/** Keep arithmetic and selected-projection correspondence as separate outcomes. */
export function inspectBoundElectronMotionClaim(input, selected, projection) {
  const report = inspectElectronMotionClaimMetadata(input);
  if (!selected?.structure?.id || !/^[a-f0-9]{64}$/.test(selected.structureSHA256 ?? ''))
    return { report, projectionMatch: { status: 'withheld', reasons: ['selected-structure-unavailable'],
      stateIdentity: 'not matched', sourceEvidence: 'not-matched' }, status: 'withheld',
      declaration: 'user-declared', independentVerification: false };
  const projectionMatch = matchElectronMotionClaimToProjection(input?.context, projection,
    selected?.structure, selected?.structureSHA256);
  return { report, projectionMatch,
    status: report.status === 'arithmetic-consistent' && projectionMatch.status === 'matched' ? 'matched' : 'withheld',
    declaration: 'user-declared', independentVerification: false };
}

/** Build only a visibly synthetic, normalized scalar grid for one isolated selected v2 row. */
export async function buildSyntheticRetainedStateDensity(selected, projection, entry) {
  if (!selected?.structure?.id || !/^[a-f0-9]{64}$/.test(selected.structureSHA256 ?? '') ||
      projection?.schema !== 'declared-projected-bands@2' || projection.status !== 'supplied-unverified' ||
      !Array.isArray(projection.entries) || !projection.entries.includes(entry) ||
      !hasIsolatedDensityRow(projection.entries, entry?.k, entry?.band, entry?.energy) ||
      !Array.isArray(selected.structure.periodic) || selected.structure.periodic.length !== 3 || !selected.structure.periodic.every(Boolean) ||
      !Array.isArray(selected.structure.lattice?.vectors) || selected.structure.lattice.vectors.length !== 3 ||
      !selected.structure.lattice.vectors.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)))
    throw Error('Select one nondegenerate supplied v2 row in a full periodic retained cell.');
  const evidence = projection.sourceEvidence;
  if (!evidence?.calculationId || !/^[a-f0-9]{64}$/.test(evidence.fileSHA256 ?? '') || !evidence.note)
    throw Error('A source-hash-bound v2 projection is required for this synthetic example.');
  const [a,b,c] = selected.structure.lattice.vectors;
  const volume = Math.abs(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]));
  if (!Number.isFinite(volume) || volume < 1e-10) throw Error('A nonsingular retained cell is required.');
  const dimensions = [4,4,4], density = 1 / volume;
  const product = { schema: 'declared-real-space-state-density@1', semantics: 'single-isolated-spinor-state-probability-density',
    structureId: selected.structure.id, structureSHA256: selected.structureSHA256, pack: selected.pack,
    frame: { id: selected.structure.id + ':crystal-cartesian', coordinateUnit: 'angstrom', originAngstrom: [0,0,0],
      latticeVectorsAngstrom: selected.structure.lattice.vectors.map(row => [...row]) },
    state: { calculationId: evidence.calculationId, electronicSourceSHA256: evidence.fileSHA256,
      kFractional: [...entry.k], bandIndex: entry.band, energyEV: entry.energy, energyUnit: 'eV', energyZero: projection.energyZero,
      spinRepresentation: 'total-spinor-no-axis', multiplicity: 1, degeneracyState: 'nondegenerate',
      stateKind: 'isolated-single-state', reciprocalConvention: 'includes-2pi' },
    grid: { dimensions, order: 'x-fastest-periodic-half-open@1', pointSampling: 'cell-centered',
      unit: 'angstrom^-3', values: Array(dimensions[0]*dimensions[1]*dimensions[2]).fill(density) } };
  product.productSHA256 = await computeRetainedStateDensityProductSHA256(product);
  return { product, request: { sampleIndices: [0, 32, 63], plane: { axis: 2, index: 1 } } };
}

/** Reuse the shared metadata contract with the exact current retained selection and v2 report. */
export function inspectBoundRetainedStateDensity(product, request, selected, projection) {
  return inspectRetainedStateDensityMetadata({ selection: { structure: selected?.structure,
    structureSHA256: selected?.structureSHA256, pack: selected?.pack }, projectionReport: projection, product, request });
}

/** Return physical 3D quadrilateral corners for one thin grid slice, projected onto its real cell vectors. */
export function getRetainedStateDensityPlaneCells(report) {
  if (report?.status !== 'normalization-consistent-unverified' || !report.frame || !report.grid || !report.plane ||
      !Array.isArray(report.plane.samples) || report.plane.samples.length > 4096) return [];
  const dims = report.grid.dimensions, vectors = report.frame.latticeVectorsAngstrom, origin = report.frame.originAngstrom;
  const fixedAxis = report.plane.axis, remaining = report.plane.remainingAxes;
  if (!Array.isArray(dims) || dims.length !== 3 || !Array.isArray(vectors) || vectors.length !== 3 ||
      !Array.isArray(remaining) || remaining.length !== 2) return [];
  const va = vectors[remaining[0]], vb = vectors[remaining[1]];
  const lengthA = Math.hypot(...va), lengthB = Math.hypot(...vb);
  if (!(lengthA > 0) || !(lengthB > 0)) return [];
  const axisX = va.map(value => value / lengthA), projection = vb.reduce((sum,value,index) => sum + value*axisX[index], 0);
  const residual = vb.map((value,index) => value - projection*axisX[index]);
  const residualLength = Math.hypot(...residual);
  if (!(residualLength > 1e-10)) return [];
  const axisY = residual.map(value => value / residualLength);
  const project = fractional => {
    const point = [0,1,2].map(axis => origin[axis] + fractional.reduce((sum,value,row) => sum + value*vectors[row][axis], 0));
    return [0,1,2].map(axis => point[axis] - origin[axis]).reduce((sum,value,index) => sum + value*axisX[index], 0);
  };
  const projectY = fractional => {
    const point = [0,1,2].map(axis => origin[axis] + fractional.reduce((sum,value,row) => sum + value*vectors[row][axis], 0));
    return [0,1,2].map(axis => point[axis] - origin[axis]).reduce((sum,value,index) => sum + value*axisY[index], 0);
  };
  const cells = [];
  for (const sample of report.plane.samples) {
    if (!Array.isArray(sample.localIndices) || sample.localIndices.length !== 2) return [];
    const [u,v] = sample.localIndices;
    const corners = [[0,0],[1,0],[1,1],[0,1]].map(([du,dv]) => {
      const fractional = [0,0,0];
      fractional[fixedAxis] = (report.plane.fixedIndex + 0.5) / dims[fixedAxis];
      fractional[remaining[0]] = (u + du) / dims[remaining[0]];
      fractional[remaining[1]] = (v + dv) / dims[remaining[1]];
      return { fractional, cartesianAngstrom: [0,1,2].map(axis => origin[axis] + fractional.reduce((sum,value,row) => sum + value*vectors[row][axis], 0)),
        projectedAngstrom: [project(fractional), projectY(fractional)] };
    });
    cells.push({ flatIndex: sample.flatIndex, densityAngstromMinus3: sample.densityAngstromMinus3,
      localIndices: [...sample.localIndices], corners });
  }
  return { cells, axes: [remaining[0],remaining[1]].map((axis,index) => ({ label: ['a','b','c'][axis],
    lengthAngstrom: index === 0 ? lengthA : lengthB })), projectedSecondAlongFirstAngstrom: projection,
    fixedAxis: ['a','b','c'][fixedAxis], fixedIndex: report.plane.fixedIndex };
}

/** Draw a bounded, accessible SVG plane using DOM nodes and physical cell geometry only. */
export function renderRetainedStateDensityPlane(svg, report) {
  svg.replaceChildren();
  const geometry = getRetainedStateDensityPlaneCells(report);
  if (!geometry || !geometry.cells || geometry.cells.length > 1024 || !geometry.cells.length) return false;
  const points = geometry.cells.flatMap(cell => cell.corners.map(corner => corner.projectedAngstrom));
  const minX = Math.min(...points.map(point => point[0])), maxX = Math.max(...points.map(point => point[0]));
  const minY = Math.min(...points.map(point => point[1])), maxY = Math.max(...points.map(point => point[1]));
  const width = 640, height = 440, padding = 42;
  const spanX = Math.max(maxX-minX,1e-12), spanY = Math.max(maxY-minY,1e-12);
  const scale = Math.min((width-padding*2)/spanX, (height-padding*2-28)/spanY);
  const offsetX = (width-spanX*scale)/2, offsetY = padding + (height-padding*2-28-spanY*scale)/2;
  const values = geometry.cells.map(cell => cell.densityAngstromMinus3), low = Math.min(...values), high = Math.max(...values);
  const color = value => {
    const t = high === low ? 0.5 : Math.max(0,Math.min(1,(value-low)/(high-low)));
    const r = Math.round(24 + 222*t), g = Math.round(74 + 118*t), b = Math.round(151 - 105*t);
    return `rgb(${r},${g},${b})`;
  };
  const ns = 'http://www.w3.org/2000/svg';
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'User-supplied state probability density on the physical selected cell plane. No trajectory or charge substitution.');
  const title = document.createElementNS(ns, 'title'); title.textContent = 'Supplied scalar state-density plane'; svg.append(title);
  const pointsAttr = cell => cell.corners.map(corner => {
    const x = offsetX + (corner.projectedAngstrom[0]-minX)*scale;
    const y = height-padding-26 - (corner.projectedAngstrom[1]-minY)*scale;
    return `${x},${y}`;
  }).join(' ');
  for (const cell of geometry.cells) {
    const polygon = document.createElementNS(ns, 'polygon');
    polygon.setAttribute('points', pointsAttr(cell)); polygon.setAttribute('fill', color(cell.densityAngstromMinus3));
    polygon.setAttribute('stroke', '#263445'); polygon.setAttribute('stroke-width', '0.35');
    polygon.setAttribute('aria-label', `Flat index ${cell.flatIndex}; ${geometry.fixedAxis} index ${geometry.fixedIndex}; grid indices ${cell.localIndices.join(',')}; ${cell.densityAngstromMinus3} angstrom^-3`);
    const hint = document.createElementNS(ns, 'title'); hint.textContent = `Index ${cell.flatIndex} · ${cell.localIndices.join(',')} · ${cell.densityAngstromMinus3} Å⁻³`; polygon.append(hint);
    svg.append(polygon);
  }
  const axisText = document.createElementNS(ns, 'text');
  axisText.setAttribute('x', String(padding)); axisText.setAttribute('y', String(height-8));
  axisText.textContent = `${geometry.axes[0].label} (${geometry.axes[0].lengthAngstrom} Å) × ${geometry.axes[1].label} (${geometry.axes[1].lengthAngstrom} Å); ${geometry.fixedAxis} slice ${geometry.fixedIndex}`;
  svg.append(axisText);
  const legend = document.createElementNS(ns, 'text'); legend.setAttribute('x', String(padding)); legend.setAttribute('y', '24');
  legend.textContent = `Density · Å⁻³ · ${low} to ${high}`; svg.append(legend);
  return true;
}
