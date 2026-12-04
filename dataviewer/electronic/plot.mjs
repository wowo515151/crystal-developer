const finite = value => typeof value === 'number' && Number.isFinite(value);

// k-points are fractional reciprocal coordinates. Segments remain disconnected,
// while cumulative coordinate distance and a small visible gap preserve path order.
export function bandLines(electronic) {
  const output = [];
  for (const bandSet of electronic?.bands || []) {
    let pathOffset = 0;
    for (const segment of bandSet?.segments || []) {
      if (!Array.isArray(segment.kpoints) || !Array.isArray(segment.energies) || segment.kpoints.length !== segment.energies.length) continue;
      const path = [0];
      for (let i = 1; i < segment.kpoints.length; i++) {
        const p = segment.kpoints[i], q = segment.kpoints[i - 1];
        if (!Array.isArray(p) || !Array.isArray(q) || p.length !== 3 || q.length !== 3 || !p.every(finite) || !q.every(finite)) { path.push(path.at(-1)); continue; }
        path.push(path.at(-1) + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
      }
      const rows = segment.energies.filter(Array.isArray);
      const count = rows.length ? Math.min(...rows.map(row => row.length)) : 0;
      for (let band = 0; band < count; band++) {
        const points = segment.energies.map((row, index) => ({
          x: pathOffset + path[index], y: band, z: row?.[band], kpoint: segment.kpoints[index], segment: segment.label || null,
        })).filter(point => finite(point.x) && finite(point.y) && finite(point.z));
        if (points.length > 1) output.push(points);
      }
      const span = path.at(-1) || 0;
      pathOffset += span + Math.max(span * 0.12, 0.08);
    }
  }
  return output;
}

export function dosPlotRanges(dos) {
  const curves = (dos || []).filter(item => Array.isArray(item.energies) && Array.isArray(item.values) && item.energies.length === item.values.length && item.energies.length > 1);
  let emin = Infinity, emax = -Infinity, densityMax = 1e-9;
  for (const curve of curves) for (let index = 0; index < curve.energies.length; index++) {
    const energy = curve.energies[index], density = curve.values[index];
    if (finite(energy)) { emin = Math.min(emin, energy); emax = Math.max(emax, energy); }
    if (finite(density)) densityMax = Math.max(densityMax, density);
  }
  return curves.length ? { curves, emin, emax, densityMax } : { curves, emin: null, emax: null, densityMax: null };
}

export function projectDosPoint(energy, density, ranges, frame) {
  const energySpan = Math.max(1e-9, ranges.emax - ranges.emin);
  return {
    x: frame.left + (density / ranges.densityMax) * (frame.right - frame.left),
    y: frame.bottom - ((energy - ranges.emin) / energySpan) * (frame.bottom - frame.top),
  };
}

export function molecularLevelRows(electronic) {
  if (electronic?.kind !== 'molecular-levels' || !Array.isArray(electronic.levels)) return [];
  return electronic.levels.flatMap((channel) => (channel.kpoints || []).flatMap((point) => (point.energiesEV || []).map((energyEV, levelIndex) => ({
    energyEV, levelIndex, channelIndex: channel.sourceChannelIndex,
    spin: channel.sourceSpinChannel ?? null,
    occupation: Array.isArray(point.sourceOccupations) ? point.sourceOccupations[levelIndex] : null,
    sourceKpointIndex: point.sourceKpointIndex,
    kpoint: point.kpoint,
  }))));
}

export function molecularLevelWindow(rows, requested = null) {
  if (!rows.length) return null;
  const min = Math.min(...rows.map((row) => row.energyEV));
  const max = Math.max(...rows.map((row) => row.energyEV));
  const degeneratePad = Math.max(Math.abs(min) * .05, .25);
  const defaultLower = min === max ? min - degeneratePad : min;
  const defaultUpper = min === max ? max + degeneratePad : max;
  const lower = Number.isFinite(requested?.min) ? requested.min : defaultLower;
  const upper = Number.isFinite(requested?.max) ? requested.max : defaultUpper;
  if (!(lower < upper)) return { min, max, lower, upper, invalid: true, visible: 0, clipped: rows.length };
  const visible = rows.filter((row) => row.energyEV >= lower && row.energyEV <= upper).length;
  return { min, max, lower, upper, invalid: false, visible, clipped: rows.length - visible };
}

export function drawMolecularLevelPlot(canvas, electronic, requestedWindow = null) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) return { levels: 0, message: 'Canvas rendering is unavailable.' };
  const pixelRatio = Number.isFinite(globalThis.devicePixelRatio) && globalThis.devicePixelRatio > 0
    ? globalThis.devicePixelRatio : 1;
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  ctx.clearRect(0, 0, width, height); ctx.fillStyle = '#101c2a'; ctx.fillRect(0, 0, width, height);
  const rows = molecularLevelRows(electronic);
  if (!rows.length) { ctx.fillStyle = '#d1dbe4'; ctx.font = '14px system-ui'; ctx.fillText('No source molecular levels were supplied.', 24, 36); return { levels: 0 }; }
  const range = molecularLevelWindow(rows, requestedWindow);
  if (range.invalid) { ctx.fillStyle = '#f0b4a8'; ctx.font = '14px system-ui'; ctx.fillText('Energy window minimum must be below its maximum.', 24, 36); return { levels: rows.length, visibleLevels: 0, clippedLevels: rows.length, sourceRangeEV: [range.min, range.max], displayRangeEV: [range.lower, range.upper] }; }
  const frame = { left: 82, right: width - 36, top: 50, bottom: height - 92 };
  const energySpan = Math.max(range.upper - range.lower, Number.EPSILON);
  const channelKeys = [...new Set(rows.map((row) => `${row.channelIndex}:${row.sourceKpointIndex}`))];
  const sourceKpointCount = new Set(rows.map((row) => row.sourceKpointIndex)).size;
  const maxLevelIndex = Math.max(...rows.map((row) => row.levelIndex));
  const levelStride = (frame.right - frame.left) / Math.max(1, maxLevelIndex + 1);
  ctx.strokeStyle = '#8295a4'; ctx.beginPath(); ctx.moveTo(frame.left, frame.top); ctx.lineTo(frame.left, frame.bottom); ctx.lineTo(frame.right, frame.bottom); ctx.stroke();
  ctx.font = '11px system-ui'; ctx.fillStyle = '#b8c6d0';
  for (let index = 0; index <= 4; index++) {
    const energy = range.lower + energySpan * index / 4;
    const y = frame.bottom - (index / 4) * (frame.bottom - frame.top);
    ctx.strokeStyle = '#ffffff18'; ctx.beginPath(); ctx.moveTo(frame.left, y); ctx.lineTo(frame.right, y); ctx.stroke();
    ctx.fillText(Number(energy.toPrecision(4)).toString(), 8, y + 4);
  }
  const indexTicks = [...new Set([0, Math.floor(maxLevelIndex / 2), maxLevelIndex])];
  for (const levelIndex of indexTicks) {
    const x = frame.left + levelStride * (levelIndex + .5);
    ctx.fillStyle = '#b8c6d0'; ctx.font = '10px system-ui'; ctx.fillText(String(levelIndex), x - 5, frame.bottom + 16);
  }
  for (const row of rows) {
    if (row.energyEV < range.lower || row.energyEV > range.upper) continue;
    const x = frame.left + levelStride * (row.levelIndex + .5) + (row.channelIndex - (channelKeys.length - 1) / 2) * 2;
    const y = frame.bottom - ((row.energyEV - range.lower) / energySpan) * (frame.bottom - frame.top);
    ctx.strokeStyle = row.channelIndex % 2 ? '#75d6b6' : '#62b8e6'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - Math.min(18, levelStride * .32), y); ctx.lineTo(x + Math.min(18, levelStride * .32), y); ctx.stroke();
    if (row.occupation != null && rows.length <= 24) { ctx.fillStyle = '#d6e0e7'; ctx.font = '9px system-ui'; ctx.fillText(`source occ ${row.occupation}`, x + 5, y - 3); }
  }
  ctx.fillStyle = '#d6e0e7'; ctx.font = '12px system-ui';
  const wrapText = (text, maxWidth, font) => {
    ctx.font = font;
    const words = String(text).split(/\s+/u);
    const lines = [];
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > maxWidth) { lines.push(line); line = word; }
      else line = candidate;
    }
    if (line) lines.push(line);
    return lines;
  };
  const contentWidth = Math.max(80, width - frame.left - 12);
  const energyHeadingLines = wrapText(`Source energy (${electronic.energyUnits}; zero/reference not supplied)`, contentWidth, '12px system-ui');
  energyHeadingLines.slice(0, 2).forEach((line, index) => ctx.fillText(line, frame.left, 18 + index * 14));
  const spinLabels = electronic.levels.map((channel, index) => `channel ${channel.sourceChannelIndex}${channel.sourceSpinChannel == null ? ' (spin not supplied)' : ` (source spin ${String(channel.sourceSpinChannel).slice(0, 24)})`}`).join(' · ');
  const sourcePoint = rows[0];
  const footerLines = [
    ...wrapText(`Source level index · ${spinLabels}`, contentWidth, '10px system-ui'),
    ...wrapText(`Source k-point ${sourcePoint.sourceKpointIndex}: (${sourcePoint.kpoint.map((value) => Number(value.toPrecision(4))).join(', ')}); indices are not HOMO labels.`, contentWidth, '10px system-ui'),
  ];
  ctx.font = '10px system-ui'; ctx.fillStyle = '#b8c6d0';
  const footerStart = Math.max(frame.bottom + 32, height - 10 - footerLines.length * 13);
  footerLines.forEach((line, index) => ctx.fillText(line, frame.left, footerStart + index * 13));
  if (range.clipped) ctx.fillText(`${range.clipped} outside window`, Math.max(frame.left, width - 150), Math.max(frame.top + 12, frame.bottom - 10));
  return { levels: rows.length, visibleLevels: range.visible, clippedLevels: range.clipped,
    sourceRangeEV: [range.min, range.max], displayRangeEV: [range.lower, range.upper], plotFrame: frame,
    sourceLevelIndexRange: [0, maxLevelIndex], channelCount: electronic.levels.length, seriesCount: channelKeys.length, sourceKpointCount };
}

export function bandAxisRanges(lines) {
  const ranges = { kPath: [Infinity, -Infinity], bandOrdinal: [Infinity, -Infinity], energy: [Infinity, -Infinity] };
  for (const line of lines) for (const point of line) {
    if (!finite(point.x) || !finite(point.y) || !finite(point.z)) continue;
    ranges.kPath[0] = Math.min(ranges.kPath[0], point.x); ranges.kPath[1] = Math.max(ranges.kPath[1], point.x);
    ranges.bandOrdinal[0] = Math.min(ranges.bandOrdinal[0], point.y + 1); ranges.bandOrdinal[1] = Math.max(ranges.bandOrdinal[1], point.y + 1);
    ranges.energy[0] = Math.min(ranges.energy[0], point.z); ranges.energy[1] = Math.max(ranges.energy[1], point.z);
  }
  return finite(ranges.energy[0]) ? ranges : null;
}

export function normalizeBandPoint(point, ranges) {
  const normalize = (value, range) => {
    const span = range[1] - range[0];
    return span > 0 ? ((value - range[0]) / span) * 2 - 1 : 0;
  };
  return { x: normalize(point.x, ranges.kPath), y: normalize(point.y + 1, ranges.bandOrdinal), z: normalize(point.z, ranges.energy) };
}

const formatTick = value => Number.isInteger(value) ? String(value) : Number(value.toPrecision(3)).toString();

export function clampBandTextPosition(text, x, y, width, height, measuredWidth, margin = 8) {
  const left = Math.max(margin, Math.min(width - margin - measuredWidth, x));
  const baseline = Math.max(14, Math.min(height - 10, y));
  return { x: left, y: baseline };
}

export function drawBandPlot(canvas, electronic, rotation = { x: -0.35, y: 0.55 }) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) return { bands: 0, message: 'Canvas rendering is unavailable.' };
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#101c2a'; ctx.fillRect(0, 0, w, h);
  const lines = bandLines(electronic);
  if (!lines.length) { ctx.fillStyle = '#d1dbe4'; ctx.font = '14px system-ui'; ctx.fillText('No supported band segments were supplied.', 24, 36); return { bands: 0 }; }
  const ranges = bandAxisRanges(lines);
  const frame = { left: 68, right: w - 42, top: 50, bottom: h - 92 };
  const cosX = Math.cos(rotation.x), sinX = Math.sin(rotation.x), cosY = Math.cos(rotation.y), sinY = Math.sin(rotation.y);
  const projectNormalized = p => {
    const xr = p.x * cosY - p.y * sinY, yr = p.x * sinY + p.y * cosY;
    return [xr - p.z * .30, yr * sinX - p.z * cosX];
  };
  const cubeCorners = Array.from({ length: 8 }, (_, mask) => projectNormalized({ x: mask & 1 ? 1 : -1, y: mask & 2 ? 1 : -1, z: mask & 4 ? 1 : -1 }));
  const projectedMinX = Math.min(...cubeCorners.map(point => point[0])), projectedMaxX = Math.max(...cubeCorners.map(point => point[0]));
  const projectedMinY = Math.min(...cubeCorners.map(point => point[1])), projectedMaxY = Math.max(...cubeCorners.map(point => point[1]));
  const scale = Math.min((frame.right - frame.left) / Math.max(1e-9, projectedMaxX - projectedMinX),
    (frame.bottom - frame.top) / Math.max(1e-9, projectedMaxY - projectedMinY));
  const centerX = (frame.left + frame.right) / 2, centerY = (frame.top + frame.bottom) / 2;
  const centerProjectedX = (projectedMinX + projectedMaxX) / 2, centerProjectedY = (projectedMinY + projectedMaxY) / 2;
  const project = p => {
    const normalized = normalizeBandPoint(p, ranges), [x, y] = projectNormalized(normalized);
    return [centerX + (x - centerProjectedX) * scale, centerY + (y - centerProjectedY) * scale];
  };
  ctx.strokeStyle = '#6e8496'; ctx.lineWidth = 1;
  const origin = project({ x: ranges.kPath[0], y: ranges.bandOrdinal[0] - 1, z: ranges.energy[0] });
  const xEnd = project({ x: ranges.kPath[1], y: ranges.bandOrdinal[0] - 1, z: ranges.energy[0] });
  const yEnd = project({ x: ranges.kPath[0], y: ranges.bandOrdinal[1] - 1, z: ranges.energy[0] });
  const zEnd = project({ x: ranges.kPath[0], y: ranges.bandOrdinal[0] - 1, z: ranges.energy[1] });
  for (const [a,b] of [[origin,xEnd],[origin,yEnd],[origin,zEnd]]) { ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); }
  lines.forEach((line, index) => { ctx.beginPath(); line.forEach((point, i) => { const [x,y] = project(point); if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y); }); ctx.strokeStyle = index % 2 ? '#75d6b6' : '#62b8e6'; ctx.lineWidth = 1.6; ctx.stroke(); });
  ctx.fillStyle = '#d6e0e7'; ctx.font = '12px system-ui';
  const drawBoundedText = (text, x, y) => {
    const position = clampBandTextPosition(text, x, y, w, h, ctx.measureText(text).width);
    ctx.fillText(text, position.x, position.y);
  };
  const drawTicks = (start, end, values, offsets) => {
    for (let index = 0; index < 3; index++) {
      const fraction = index / 2, x = start[0] + (end[0] - start[0]) * fraction, y = start[1] + (end[1] - start[1]) * fraction;
      ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.stroke();
      drawBoundedText(formatTick(values[0] + (values[1] - values[0]) * fraction), x + offsets[0], y + offsets[1]);
    }
  };
  drawTicks(origin, xEnd, ranges.kPath, [4, 16]);
  drawTicks(origin, yEnd, ranges.bandOrdinal, [-20, 16]);
  drawTicks(origin, zEnd, ranges.energy, [6, -6]);
  drawBoundedText('k-path distance', xEnd[0] - 18, xEnd[1] + 34);
  drawBoundedText('Band ordinal', yEnd[0] - 28, yEnd[1] + 35);
  drawBoundedText(`Energy (${electronic.energyUnits || 'eV'})`, zEnd[0] + 8, zEnd[1] - 8);
  drawBoundedText('Axes scaled independently; tick labels show each axis range.', 18, h - 10);
  return { bands: lines.length, energyRange: ranges.energy, axisRanges: ranges,
    displayAxisSpan: { kPath: 2, bandOrdinal: 2, energy: 2 }, plotFrame: frame };
}

export function drawDosPlot(canvas, dos, fermi = null, energyUnits = 'eV', energyReference = 'absolute') {
  const ctx = canvas?.getContext?.('2d'); if (!ctx) return { curves: 0 };
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  ctx.clearRect(0,0,cw,ch); ctx.fillStyle='#101c2a'; ctx.fillRect(0,0,cw,ch);
  const { curves, emin, emax, densityMax } = dosPlotRanges(dos);
  if (!curves.length) { ctx.fillStyle='#d1dbe4'; ctx.font='14px system-ui'; ctx.fillText('No supported density-of-states data were supplied.',24,36); return {curves:0}; }
  const frame = { left: 64, right: cw - 24, top: 28, bottom: ch - 62 };
  ctx.strokeStyle='#8295a4'; ctx.beginPath(); ctx.moveTo(frame.left,frame.top); ctx.lineTo(frame.left,frame.bottom); ctx.lineTo(frame.right,frame.bottom); ctx.stroke();
  for (let i=0; i<=4; i++) {
    const y=frame.bottom-(frame.bottom-frame.top)*i/4, x=frame.left+(frame.right-frame.left)*i/4;
    ctx.strokeStyle='#ffffff18'; ctx.beginPath(); ctx.moveTo(frame.left,y); ctx.lineTo(frame.right,y); ctx.stroke();
    ctx.fillStyle='#b8c6d0'; ctx.font='11px system-ui'; ctx.fillText((emin+(emax-emin)*i/4).toPrecision(3),8,y+4);
    ctx.fillText((densityMax*i/4).toPrecision(2),x-9,frame.bottom+15);
  }
  curves.forEach((curve,index)=>{ctx.beginPath();curve.energies.forEach((energy,i)=>{const {x,y}=projectDosPoint(energy,curve.values[i],{emin,emax,densityMax},frame);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.strokeStyle=index?'#75d6b6':'#62b8e6';ctx.lineWidth=1.8;ctx.stroke();});
  const fermiLine = energyReference === 'Fermi level' ? 0 : fermi;
  if(finite(fermiLine)){const y=frame.bottom-((fermiLine-emin)/Math.max(1e-9,emax-emin))*(frame.bottom-frame.top);if(y>=frame.top&&y<=frame.bottom){ctx.setLineDash([4,4]);ctx.strokeStyle='#e5ae5b';ctx.beginPath();ctx.moveTo(frame.left,y);ctx.lineTo(frame.right,y);ctx.stroke();ctx.setLineDash([]);}}
  ctx.fillStyle='#d6e0e7'; ctx.font='12px system-ui';
  ctx.fillText(`Energy (${energyUnits}; ${energyReference})`,frame.left,17);
  ctx.fillText('Density of states (states/eV)',frame.left,frame.bottom+43);
  return {curves:curves.length,fermi:fermiLine};
}
