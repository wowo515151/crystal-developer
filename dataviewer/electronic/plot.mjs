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
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const line of lines) for (const point of line) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y); minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z); }
  const midZ = (minZ + maxZ) / 2, scale = Math.min((w - 120) / Math.max(1, maxX - minX + maxY - minY), (h - 100) / Math.max(1, maxZ - minZ + maxY - minY));
  const cx = w * .51, cy = h * .54, cosX = Math.cos(rotation.x), sinX = Math.sin(rotation.x), cosY = Math.cos(rotation.y), sinY = Math.sin(rotation.y);
  const project = p => { const x = (p.x - minX) - (maxX - minX) / 2, y = (p.y - minY) - (maxY - minY) / 2, z = p.z - midZ; const xr = x * cosY - y * sinY, yr = x * sinY + y * cosY; return [cx + (xr - z * .30) * scale, cy + (yr * sinX - z * cosX) * scale]; };
  ctx.strokeStyle = '#6e8496'; ctx.lineWidth = 1;
  const origin = project({ x: minX, y: minY, z: minZ }), xEnd = project({ x: maxX, y: minY, z: minZ }), yEnd = project({ x: minX, y: maxY, z: minZ }), zEnd = project({ x: minX, y: minY, z: maxZ });
  for (const [a,b] of [[origin,xEnd],[origin,yEnd],[origin,zEnd]]) { ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); }
  ctx.fillStyle = '#d6e0e7'; ctx.font = '12px system-ui'; ctx.fillText('k-path position (fractional-coordinate distance; gaps mark segment breaks)', 18, h - 10);
  ctx.fillText('Band ordinal', yEnd[0] - 25, yEnd[1] + 20); ctx.fillText(`Energy (${electronic.energyUnits || 'eV'})`, zEnd[0] + 5, zEnd[1] - 4);
  lines.forEach((line, index) => { ctx.beginPath(); line.forEach((point, i) => { const [x,y] = project(point); if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y); }); ctx.strokeStyle = index % 2 ? '#75d6b6' : '#62b8e6'; ctx.lineWidth = 1.6; ctx.stroke(); });
  return { bands: lines.length, energyRange: [minZ, maxZ] };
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
