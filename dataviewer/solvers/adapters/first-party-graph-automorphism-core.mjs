import { validateFirstPartyGraphAutomorphismInput } from './first-party-graph-automorphism-contract.mjs';

const BASE_UNITS = Object.freeze({
  vertices: 'sites',
  edges: 'edges',
  classes: 'caller classes',
  order: 'automorphisms',
  orbits: 'orbits',
  classId: 'caller class ID',
  representative: '1-based input site index',
  orbitSize: 'sites',
});
const COORDINATES_MEANING = 'Caller-supplied Angstrom coordinates centered for display only; coordinates and site labels do not define automorphisms.';
const EDGE_MEANING = 'Caller-supplied abstract graph edge; not necessarily a chemical bond.';

function findRoot(parent, value) {
  let root = value;
  while (parent[root] !== root) root = parent[root];
  while (parent[value] !== value) {
    const next = parent[value];
    parent[value] = root;
    value = next;
  }
  return root;
}

function join(parent, left, right) {
  const leftRoot = findRoot(parent, left);
  const rightRoot = findRoot(parent, right);
  if (leftRoot !== rightRoot) parent[rightRoot] = leftRoot;
}

function centeredCoordinates(coordinatesAngstrom) {
  const count = coordinatesAngstrom.length;
  const center = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    let sum = 0;
    let correction = 0;
    for (const point of coordinatesAngstrom) {
      const adjusted = point[axis] - correction;
      const next = sum + adjusted;
      correction = (next - sum) - adjusted;
      sum = next;
    }
    center[axis] = sum / count;
    if (!Number.isFinite(center[axis])) throw new RangeError('Graph automorphism display center is non-finite.');
  }
  return coordinatesAngstrom.map(point => point.map((value, axis) => {
    const centered = value - center[axis];
    if (!Number.isFinite(centered)) throw new RangeError('Graph automorphism centered display coordinate is non-finite.');
    return centered === 0 ? 0 : centered;
  }));
}

function enumerateClassPreservingAutomorphisms(input, adjacency) {
  const count = input.vertexClasses.length;
  const permutation = new Array(count).fill(-1);
  const used = new Array(count).fill(false);
  const parent = Array.from({ length: count }, (_, index) => index);
  let groupOrder = 0;

  const adjacencyPreserved = () => {
    for (let left = 0; left < count; left += 1) {
      for (let right = left + 1; right < count; right += 1) {
        if (adjacency[left][right] !== adjacency[permutation[left]][permutation[right]]) return false;
      }
    }
    return true;
  };

  const assign = vertex => {
    if (vertex === count) {
      if (!adjacencyPreserved()) return;
      groupOrder += 1;
      if (!Number.isSafeInteger(groupOrder)) throw new RangeError('Graph automorphism group order exceeded the safe integer range.');
      for (let source = 0; source < count; source += 1) join(parent, source, permutation[source]);
      return;
    }
    const classId = input.vertexClasses[vertex];
    for (let image = 0; image < count; image += 1) {
      if (used[image] || input.vertexClasses[image] !== classId) continue;
      permutation[vertex] = image;
      used[image] = true;
      assign(vertex + 1);
      used[image] = false;
      permutation[vertex] = -1;
    }
  };

  assign(0);
  if (groupOrder < 1) throw new Error('Graph automorphism identity permutation was not counted.');

  const membersByRoot = new Map();
  for (let vertex = 0; vertex < count; vertex += 1) {
    const root = findRoot(parent, vertex);
    const members = membersByRoot.get(root) || [];
    members.push(vertex);
    membersByRoot.set(root, members);
  }
  const representativeByVertex = new Array(count);
  const sizeByVertex = new Array(count);
  for (const members of membersByRoot.values()) {
    const representative = Math.min(...members) + 1;
    for (const vertex of members) {
      representativeByVertex[vertex] = representative;
      sizeByVertex[vertex] = members.length;
    }
  }
  return { groupOrder, orbitCount: membersByRoot.size, representativeByVertex, sizeByVertex };
}

function metric(label, value, units) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Graph automorphism produced a non-finite or non-integer metric.');
  return { label, value, units };
}

export function calculateFirstPartyGraphAutomorphism(untrustedInput) {
  const input = validateFirstPartyGraphAutomorphismInput(untrustedInput);
  const vertexCount = input.vertexClasses.length;
  const adjacency = Array.from({ length: vertexCount }, () => new Array(vertexCount).fill(false));
  for (const [left, right] of input.edges) {
    adjacency[left][right] = true;
    adjacency[right][left] = true;
  }

  const symmetry = enumerateClassPreservingAutomorphisms(input, adjacency);
  const classCount = new Set(input.vertexClasses).size;
  const metrics = [
    metric('Vertex count', vertexCount, BASE_UNITS.vertices),
    metric('Edge count', input.edges.length, BASE_UNITS.edges),
    metric('Vertex class count', classCount, BASE_UNITS.classes),
    metric('Class-preserving automorphism group order', symmetry.groupOrder, BASE_UNITS.order),
    metric('Vertex orbit count', symmetry.orbitCount, BASE_UNITS.orbits),
  ];
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const label = input.siteLabels[vertex];
    metrics.push(metric(`Class ID for ${label}`, input.vertexClasses[vertex], BASE_UNITS.classId));
    metrics.push(metric(`Orbit representative for ${label}`, symmetry.representativeByVertex[vertex], BASE_UNITS.representative));
    metrics.push(metric(`Orbit size at ${label}`, symmetry.sizeByVertex[vertex], BASE_UNITS.orbitSize));
  }
  if (metrics.length !== 5 + 3 * vertexCount || metrics.length > 29) {
    throw new Error('Graph automorphism result exceeded its bounded metric contract.');
  }

  return {
    summary: `Class-preserving automorphisms of a caller-supplied graph with ${vertexCount} vertices and ${input.edges.length} explicit edges. Coordinates and labels are display-only; no chemistry is inferred.`,
    metrics,
    structure: null,
    network: {
      label: `First-party class-preserving graph automorphism descriptor · ${input.name}`,
      nodeCoordinatesAngstrom: centeredCoordinates(input.coordinatesAngstrom),
      nodeLabels: [...input.siteLabels],
      edges: input.edges.map(edge => [...edge]),
      nodeValues: null,
      nodeValueMeaning: '',
      edgeMeaning: EDGE_MEANING,
      coordinatesMeaning: COORDINATES_MEANING,
    },
    provenance: {
      engine: 'Original first-party JavaScript finite graph enumeration',
      model: 'Simple undirected graph with caller-supplied integer vertex classes; coordinates and display labels are excluded from automorphism constraints.',
      method: 'Exhaustive class-preserving vertex permutation enumeration with explicit adjacency equality and disjoint-set orbit accumulation.',
      limits: 'At most eight vertices and 40,320 candidate permutations. No atom typing, connectivity inference, point group, symmetry number, physical degeneracy, or molecular accuracy is claimed.',
    },
  };
}
