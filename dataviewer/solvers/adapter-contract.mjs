const MAX_INPUT_CHARS = 64_000;
const MAX_METRICS = 200;
const MAX_METRIC_LABEL = 120;
const MAX_GEOMETRY_CHARS = 8_000_000;
const ALLOWED_FORMATS = new Set(['xyz', 'sdf', 'mol', 'pdb', 'cif']);
const MAX_NETWORK_NODES = 64;
const MAX_SPHERE_GEOMETRY_SITES = 24;
const SPHERE_GEOMETRY_SAMPLE_COUNTS = new Set([256, 1024, 4096]);

function validateNetwork(value) {
  if (value == null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Network output must be an object.');
  const nodeCoordinates = value.nodeCoordinatesAngstrom;
  if (!Array.isArray(nodeCoordinates) || nodeCoordinates.length < 2 || nodeCoordinates.length > MAX_NETWORK_NODES
    || !nodeCoordinates.every(point => Array.isArray(point) && point.length === 3
      && point.every(number => Number.isFinite(number) && Math.abs(number) <= 1000))) {
    throw new TypeError(`Network output must contain 2–${MAX_NETWORK_NODES} finite coordinate triples within ±1000 Å.`);
  }
  const edges = value.edges;
  const edgeLimit = nodeCoordinates.length * (nodeCoordinates.length - 1) / 2;
  if (!Array.isArray(edges) || edges.length > edgeLimit || !edges.every(edge => Array.isArray(edge) && edge.length === 2
    && Number.isSafeInteger(edge[0]) && Number.isSafeInteger(edge[1]) && edge[0] >= 0 && edge[1] > edge[0]
    && edge[1] < nodeCoordinates.length)) throw new TypeError('Network edges must be unique-capable ascending node-index pairs within the node list.');
  const pairs = new Set(edges.map(edge => `${edge[0]}:${edge[1]}`));
  if (pairs.size !== edges.length) throw new TypeError('Network output contains duplicate edges.');
  const nodeLabels = value.nodeLabels ?? nodeCoordinates.map((_, index) => String(index + 1));
  if (!Array.isArray(nodeLabels) || nodeLabels.length !== nodeCoordinates.length
    || !nodeLabels.every(label => typeof label === 'string' && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
    throw new TypeError('Network node labels must be short text, one label per node.');
  }
  let nodeValues = null;
  if (value.nodeValues != null) {
    if (!Array.isArray(value.nodeValues) || value.nodeValues.length !== nodeCoordinates.length
      || !value.nodeValues.every(Number.isFinite)) throw new TypeError('Network node values must be finite and match node count.');
    nodeValues = [...value.nodeValues];
  }
  const network = {
    label: cleanText(value.label, 'Network label', 120),
    nodeCoordinatesAngstrom: nodeCoordinates.map(point => [...point]),
    nodeLabels: [...nodeLabels], edges: edges.map(edge => [...edge]), nodeValues,
    nodeValueMeaning: value.nodeValueMeaning == null || value.nodeValueMeaning === '' ? '' : cleanText(value.nodeValueMeaning, 'Network node-value meaning', 240),
    edgeMeaning: value.edgeMeaning == null ? 'Undirected graph edge; not a chemical bond.' : cleanText(value.edgeMeaning, 'Network edge meaning', 240),
  };
  if (value.coordinatesMeaning != null) {
    network.coordinatesMeaning = cleanText(value.coordinatesMeaning, 'Network coordinate meaning', 240);
  }
  return network;
}

function validateSphereGeometry(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Sphere geometry output must be an object.');
  const allowedKeys = ['kind', 'centersAngstrom', 'siteLabels', 'expandedRadiiAngstrom', 'samplesPerSphere', 'exposedSampleCounts', 'estimatedAreasAngstrom2'];
  const keys = Reflect.ownKeys(value);
  if (keys.length !== allowedKeys.length || keys.some(key => typeof key !== 'string' || !allowedKeys.includes(key))) {
    throw new TypeError('Sphere geometry output contains unknown or missing fields.');
  }
  if (value.kind !== 'sampled-expanded-spheres') throw new TypeError('Sphere geometry kind is not supported.');
  const centers = value.centersAngstrom, labels = value.siteLabels, radii = value.expandedRadiiAngstrom;
  const counts = value.exposedSampleCounts, areas = value.estimatedAreasAngstrom2;
  if (!Array.isArray(centers) || centers.length < 1 || centers.length > MAX_SPHERE_GEOMETRY_SITES
    || !Array.isArray(labels) || labels.length !== centers.length
    || !Array.isArray(radii) || radii.length !== centers.length
    || !Array.isArray(counts) || counts.length !== centers.length
    || !Array.isArray(areas) || areas.length !== centers.length) {
    throw new TypeError(`Sphere geometry must contain matching per-site arrays for 1–${MAX_SPHERE_GEOMETRY_SITES} sites.`);
  }
  const samples = value.samplesPerSphere;
  if (!SPHERE_GEOMETRY_SAMPLE_COUNTS.has(samples)) throw new RangeError('Sphere geometry samplesPerSphere is unsupported.');
  const uniqueLabels = new Set();
  const copiedCenters = new Array(centers.length), copiedLabels = new Array(centers.length);
  const copiedRadii = new Array(centers.length), copiedCounts = new Array(centers.length), copiedAreas = new Array(centers.length);
  for (let site = 0; site < centers.length; site++) {
    const point = centers[site], label = labels[site], radius = radii[site], exposedCount = counts[site], area = areas[site];
    if (!Array.isArray(point) || point.length !== 3 || [0, 1, 2].some(axis => !Object.hasOwn(point, axis)
      || !Number.isFinite(point[axis]) || Math.abs(point[axis]) > 1000)) {
      throw new RangeError('Sphere geometry centers must be finite coordinate triples within ±1000 Å.');
    }
    if (typeof label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/u.test(label) || uniqueLabels.has(label)) {
      throw new TypeError('Sphere geometry labels must be unique short ASCII identifiers.');
    }
    if (!Number.isFinite(radius) || radius < 0.05 || radius > 55) throw new RangeError('Expanded sphere radii must be finite and within 0.05–55 Å.');
    if (!Number.isSafeInteger(exposedCount) || exposedCount < 0 || exposedCount > samples) throw new RangeError('Sphere geometry exposed sample counts are invalid.');
    if (!Number.isFinite(area) || area < 0) throw new RangeError('Sphere geometry areas must be finite and nonnegative.');
    const expectedArea = 4 * Math.PI * radius * radius * (exposedCount / samples);
    const areaTolerance = 64 * Number.EPSILON * Math.max(1, Math.abs(expectedArea));
    if (Math.abs(area - expectedArea) > areaTolerance) throw new RangeError('Sphere geometry areas do not agree with their exposed sample counts.');
    uniqueLabels.add(label);
    copiedCenters[site] = [point[0], point[1], point[2]];
    copiedLabels[site] = label;
    copiedRadii[site] = radius;
    copiedCounts[site] = exposedCount;
    copiedAreas[site] = area;
  }
  return { kind: 'sampled-expanded-spheres', centersAngstrom: copiedCenters, siteLabels: copiedLabels,
    expandedRadiiAngstrom: copiedRadii, samplesPerSphere: samples,
    exposedSampleCounts: copiedCounts, estimatedAreasAngstrom2: copiedAreas };
}

function validateProvenance(value) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Result provenance must be a JSON object.');
  const entries = Object.entries(value);
  if (entries.length > 32) throw new TypeError('Result provenance may contain at most 32 fields.');
  const provenance = {};
  for (const [key, item] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(key)) throw new TypeError('Result provenance contains an invalid field name.');
    if (typeof item === 'string' && item.length <= 1000) provenance[key] = item;
    else if (typeof item === 'number' && Number.isFinite(item)) provenance[key] = item;
    else if (typeof item === 'boolean' || item === null) provenance[key] = item;
    else throw new TypeError(`Result provenance field "${key}" has an unsupported value.`);
  }
  return provenance;
}

export function parseJsonInput(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_INPUT_CHARS) {
    throw new TypeError(`JSON input must be text no longer than ${MAX_INPUT_CHARS} characters.`);
  }
  let value;
  try { value = JSON.parse(raw); }
  catch { throw new SyntaxError('Input is not valid JSON. Check quotes, commas, and brackets.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Solver input must be a JSON object.');
  }
  return value;
}

function cleanText(value, label, max = MAX_METRIC_LABEL) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be non-empty text no longer than ${max} characters.`);
  }
  return value.trim();
}

export function validateSolverResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new TypeError('Adapter returned no result object.');
  if (!Array.isArray(result.metrics) || result.metrics.length > MAX_METRICS) {
    throw new TypeError(`Adapter result must contain an array of at most ${MAX_METRICS} numeric metrics.`);
  }
  const metrics = result.metrics.map((metric, index) => {
    if (!metric || typeof metric !== 'object' || !Number.isFinite(metric.value)) {
      throw new TypeError(`Metric ${index + 1} must include a finite numeric value.`);
    }
    return {
      label: cleanText(metric.label, `Metric ${index + 1} label`),
      value: metric.value,
      units: typeof metric.units === 'string' ? metric.units.slice(0, 80) : '',
    };
  });
  let structure = null;
  if (result.structure != null) {
    if (typeof result.structure !== 'object' || Array.isArray(result.structure)) throw new TypeError('Structure output must be an object.');
    const format = cleanText(result.structure.format, 'Structure format', 12).toLowerCase();
    const data = result.structure.data;
    if (!ALLOWED_FORMATS.has(format)) throw new TypeError(`Structure format "${format}" is not supported by this viewer.`);
    if (typeof data !== 'string' || !data.trim() || data.length > MAX_GEOMETRY_CHARS) {
      throw new TypeError('Structure text must be non-empty and fit the 8 MB display limit.');
    }
    structure = { format, data, label: typeof result.structure.label === 'string' ? result.structure.label.slice(0, 180) : '', units: typeof result.structure.units === 'string' ? result.structure.units.slice(0, 40) : '' };
  }
  const network = validateNetwork(result.network);
  if (structure && network) throw new TypeError('An adapter must return either molecular structure or network geometry, not both.');
  const sphereGeometry = validateSphereGeometry(result.sphereGeometry);
  if (sphereGeometry && (structure || network)) throw new TypeError('An adapter must return only one geometry type.');
  const summary = result.summary == null ? '' : cleanText(result.summary, 'Result summary', 1200);
  const normalized = { schema: 1, summary, metrics, structure, network, provenance: validateProvenance(result.provenance) };
  if (sphereGeometry) normalized.sphereGeometry = sphereGeometry;
  return normalized;
}

export function validateAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') throw new TypeError('Solver adapter is missing.');
  if (typeof adapter.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(adapter.id)) throw new TypeError('Adapter ID is invalid.');
  if (typeof adapter.run !== 'function') throw new TypeError('Adapter has no run(input, context) function.');
  if (!Array.isArray(adapter.evidence) || adapter.evidence.length === 0) throw new TypeError('Adapter requires reviewed source evidence.');
  return adapter;
}
