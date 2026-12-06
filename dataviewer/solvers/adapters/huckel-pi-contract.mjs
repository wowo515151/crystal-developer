const REQUIRED_KEYS = ['name', 'coordinatesAngstrom', 'conjugationEdges', 'electronCount', 'alphaEv', 'betaEv'];
const MAX_INPUT_CHARS = 32_000;

export function validateHuckelPiInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Hückel input must be a JSON object.');
  const keys = Object.keys(value);
  if (keys.length !== REQUIRED_KEYS.length || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Hückel input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }
  if (JSON.stringify(value).length > MAX_INPUT_CHARS) throw new RangeError(`Hückel input must be at most ${MAX_INPUT_CHARS} characters.`);
  if (typeof value.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(value.name)) {
    throw new TypeError('Name must contain 1–48 letters, digits, spaces, periods, underscores, or hyphens.');
  }
  const coordinates = value.coordinatesAngstrom;
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > 32
    || !coordinates.every((point, index) => Object.hasOwn(coordinates, index) && Array.isArray(point) && point.length === 3
      && [0, 1, 2].every(axis => Object.hasOwn(point, axis) && typeof point[axis] === 'number'
        && Number.isFinite(point[axis]) && Math.abs(point[axis]) <= 1000))) {
    throw new RangeError('Provide 2–32 finite coordinate triples within ±1000 Å.');
  }
  for (let i = 0; i < coordinates.length; i++) {
    for (let j = 0; j < i; j++) {
      const dx = coordinates[i][0] - coordinates[j][0];
      const dy = coordinates[i][1] - coordinates[j][1];
      const dz = coordinates[i][2] - coordinates[j][2];
      if (Math.hypot(dx, dy, dz) < 0.001) throw new RangeError('Display sites must not coincide within 0.001 Å.');
    }
  }
  const edges = value.conjugationEdges;
  if (!Array.isArray(edges) || edges.length < coordinates.length - 1 || edges.length > coordinates.length * 3 / 2) {
    throw new RangeError('Conjugation edges must describe a connected graph with degree at most 3.');
  }
  const degree = Array(coordinates.length).fill(0);
  const adjacent = Array.from({ length: coordinates.length }, () => []);
  const seenEdges = new Set();
  for (const edge of edges) {
    if (!Array.isArray(edge) || edge.length !== 2 || !edge.every(Number.isSafeInteger)
      || edge[0] < 0 || edge[1] <= edge[0] || edge[1] >= coordinates.length) {
      throw new TypeError('Edges must be ascending zero-based pairs within the site list.');
    }
    const identity = `${edge[0]}:${edge[1]}`;
    if (seenEdges.has(identity)) throw new TypeError('Conjugation graph contains a duplicate edge.');
    seenEdges.add(identity);
    degree[edge[0]]++; degree[edge[1]]++;
    if (degree[edge[0]] > 3 || degree[edge[1]] > 3) throw new RangeError('Conjugation graph degree cannot exceed 3.');
    adjacent[edge[0]].push(edge[1]); adjacent[edge[1]].push(edge[0]);
  }
  const seen = new Set([0]), queue = [0];
  while (queue.length) {
    const node = queue.shift();
    for (const next of adjacent[node]) if (!seen.has(next)) { seen.add(next); queue.push(next); }
  }
  if (seen.size !== coordinates.length) throw new RangeError('Conjugation graph must be connected.');
  if (!Number.isSafeInteger(value.electronCount) || value.electronCount < 2
    || value.electronCount > 2 * coordinates.length || value.electronCount % 2 !== 0) {
    throw new RangeError('Electron count must be even and from 2 through twice the site count.');
  }
  if (typeof value.alphaEv !== 'number' || !Number.isFinite(value.alphaEv) || value.alphaEv < -100 || value.alphaEv > 100) {
    throw new RangeError('alphaEv must be finite and within [-100, 100] eV.');
  }
  if (typeof value.betaEv !== 'number' || !Number.isFinite(value.betaEv) || value.betaEv < -20 || value.betaEv > -0.0001) {
    throw new RangeError('betaEv must be finite and within [-20, -0.0001] eV.');
  }
  return {
    name: value.name,
    coordinatesAngstrom: coordinates.map(point => [...point]),
    conjugationEdges: edges.map(edge => [...edge]),
    electronCount: value.electronCount,
    alphaEv: value.alphaEv,
    betaEv: value.betaEv,
  };
}
