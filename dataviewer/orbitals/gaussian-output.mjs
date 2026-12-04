/*
 * Bounded browser-side reader for already-retrieved Gaussian output text.
 * This parses stored coefficients only; it never invokes a quantum solver.
 * The returned shape mirrors electronic-pipeline/gaussian_stored_orbitals.py
 * calculation_payload() so callers can bind it to verified source bytes.
 */

const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_ATOMS = 512;
const MAX_BASIS_FUNCTIONS = 2048;
const MAX_MOS = 2048;
const FLOAT_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[EeDd][+-]?\d+)?$/;
const ELEMENTS = [
  "", "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne", "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca", "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn", "Ga", "Ge", "As", "Se", "Br", "Kr", "Rb", "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn", "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd", "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb", "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg", "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th", "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm", "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds", "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
];

export class GaussianOutputError extends Error {
  constructor(message) {
    super(message);
    this.name = "GaussianOutputError";
  }
}

function fail(message) {
  throw new GaussianOutputError(message);
}

function number(token) {
  if (typeof token !== "string" || !FLOAT_RE.test(token)) {
    fail(`Gaussian output contains an invalid number (${String(token)}).`);
  }
  const value = Number(token.replace(/[Dd]/g, "E"));
  if (!Number.isFinite(value)) fail("Gaussian output contains a non-finite number.");
  return value;
}

function tokens(line) {
  return line.trim().split(/\s+/).filter(Boolean);
}

function geometryFromInput(lines, before) {
  let start = -1;
  for (let i = 0; i < before; i++) {
    if (lines[i].includes("Input orientation:")) start = i;
  }
  if (start < 0) fail("No source Input orientation precedes the selected MO table.");

  let separator = start + 1;
  while (separator < before && !/^\s*-{5,}\s*$/.test(lines[separator])) separator++;
  separator++;
  while (separator < before && !/^\s*-{5,}\s*$/.test(lines[separator])) separator++;
  separator++;

  const atoms = [];
  const rowRe = new RegExp(`^\\s*(\\d+)\\s+(\\d+)\\s+\\d+\\s+(${FLOAT_RE.source.slice(1, -1)})\\s+(${FLOAT_RE.source.slice(1, -1)})\\s+(${FLOAT_RE.source.slice(1, -1)})\\s*$`);
  for (let i = separator; i < before; i++) {
    const line = lines[i];
    if (/^\s*-{5,}\s*$/.test(line)) break;
    const match = rowRe.exec(line);
    if (!match) {
      if (atoms.length) fail("Source Input orientation rows are malformed.");
      continue;
    }
    const atomicNumber = Number(match[2]);
    if (!Number.isInteger(atomicNumber) || atomicNumber < 1 || atomicNumber > 118) {
      fail("Source Input orientation has an invalid element.");
    }
    atoms.push({
      atomic_number: atomicNumber,
      position_angstrom: [number(match[3]), number(match[4]), number(match[5])],
    });
    if (atoms.length > MAX_ATOMS) fail("Source geometry exceeds the atom limit.");
  }
  if (!atoms.length) fail("Source Input orientation has no atoms.");
  return atoms;
}

function parseBasis(lines, before, atomCount) {
  const markerText = "AO basis set in the form of general basis input (Overlap normalization)";
  let marker = -1;
  for (let i = 0; i < before; i++) if (lines[i].includes(markerText)) marker = i;
  if (marker < 0) fail("The source output does not contain a supported Gaussian AO basis block.");

  let basisLabel = "Gaussian basis (label not found)";
  for (let i = marker - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("Standard basis:")) {
      basisLabel = trimmed;
      break;
    }
  }

  const shells = [];
  const aoLabels = [];
  let cursor = marker + 1;
  let expectedAtom = 1;
  while (expectedAtom <= atomCount) {
    while (cursor < before && !/^\s*\d+\s+0\s*$/.test(lines[cursor])) cursor++;
    if (cursor >= before) fail("The Gaussian AO basis block ended before all geometry atoms.");
    const atomIndex = Number(tokens(lines[cursor])[0]);
    if (atomIndex !== expectedAtom) fail("Gaussian AO atom blocks are not sequential.");
    cursor++;
    let shellNumber = 0;
    let sawShell = false;
    while (cursor < before) {
      const line = lines[cursor];
      if (/^\s*\*{4,}\s*$/.test(line)) {
        cursor++;
        break;
      }
      const parts = tokens(line);
      const angular = (parts[0] || "").toUpperCase();
      if (parts.length >= 3 && ["S", "P", "SP", "D", "F", "G", "H", "I"].includes(angular)) {
        if (parts.length < 4) {
          fail("Three-token Gaussian shell headers are not supported by this reviewed output format.");
        }
        if (angular !== "S" && angular !== "P") {
          fail(`Gaussian ${angular} shells are not supported by this reviewed S/P evaluator.`);
        }
        const primitiveCount = Number(parts[1]);
        const scale = number(parts[2]);
        if (!Number.isInteger(primitiveCount) || primitiveCount < 1 || primitiveCount > 64 || scale === 0) {
          fail("Gaussian shell primitive count or scale is unsupported.");
        }
        if (scale !== 1) fail("Non-unit Gaussian shell scale semantics are unreviewed and are not supported.");
        cursor++;
        const primitives = [];
        for (let p = 0; p < primitiveCount; p++, cursor++) {
          if (cursor >= before) fail("Gaussian shell primitives are truncated.");
          const row = tokens(lines[cursor]);
          if (row.length !== 2) fail("Only single-contraction Gaussian S/P shells are supported.");
          const exponent = number(row[0]);
          const coefficient = number(row[1]);
          if (exponent <= 0) fail("Gaussian primitive exponents must be positive.");
          if (!Number.isFinite(coefficient)) fail("Gaussian primitive coefficient is not finite.");
          primitives.push({ exponent, coefficient });
        }
        shellNumber++;
        const aoIndices = [];
        if (angular === "S") {
          aoIndices.push(aoLabels.length);
          aoLabels.push(`${atomIndex}:${shellNumber}S`);
        } else {
          const first = aoLabels.length;
          aoIndices.push(first, first + 1, first + 2);
          aoLabels.push(`${atomIndex}:${shellNumber}PX`, `${atomIndex}:${shellNumber}PY`, `${atomIndex}:${shellNumber}PZ`);
        }
        shells.push({ atomIndex: atomIndex - 1, angular, aoIndices, primitives });
        sawShell = true;
        if (aoLabels.length > MAX_BASIS_FUNCTIONS) fail("Gaussian basis exceeds the AO limit.");
        continue;
      }
      cursor++;
    }
    if (!sawShell) fail("Gaussian atom has no supported S/P shell.");
    expectedAtom++;
  }
  return { shells, aoLabels, basisLabel };
}

function parseOrbitals(lines, start, atoms, aoLabels) {
  const aoCount = aoLabels.length;
  const result = [];
  let sourceAOPatterns = null;
  let cursor = start + 1;
  while (cursor < lines.length) {
    let eigenLine = -1;
    for (let i = cursor; i < lines.length; i++) {
      if (lines[i].includes("Eigenvalues --")) { eigenLine = i; break; }
    }
    if (eigenLine < 0) break;
    if (eigenLine < start + 2) { cursor = eigenLine + 1; continue; }
    const rawIndices = tokens(lines[eigenLine - 2]);
    const indices = rawIndices.map((v) => Number(v));
    if (indices.some((v) => !Number.isInteger(v))) { cursor = eigenLine + 1; continue; }
    const occupations = tokens(lines[eigenLine - 1]);
    const eigenParts = lines[eigenLine].split("--");
    const energies = eigenParts.length > 1 ? tokens(eigenParts.slice(1).join("--")).map(number) : [];
    if (!indices.length || indices.length !== energies.length || occupations.length !== indices.length || occupations.some((tag) => tag !== "O" && tag !== "V")) {
      cursor = eigenLine + 1;
      continue;
    }
    const coefficients = indices.map(() => []);
    const rowPatterns = [];
    const rowStart = eigenLine + 1;
    let groupValid = true;
    for (let rowIndex = 1; rowIndex <= aoCount; rowIndex++) {
      const lineIndex = rowStart + rowIndex - 1;
      if (lineIndex >= lines.length) { groupValid = false; break; }
      const rowTokens = tokens(lines[lineIndex]);
      if (!rowTokens.length || !/^\d+$/.test(rowTokens[0]) || Number(rowTokens[0]) !== rowIndex || rowTokens.length < indices.length + 1) {
        groupValid = false;
        break;
      }
      let values;
      try { values = rowTokens.slice(-indices.length).map(number); }
      catch { groupValid = false; break; }
      const labelCandidates = rowTokens.slice(0, -indices.length).filter((token) => /^\d+[SP](?:[XYZ])?$/i.test(token)).map((token) => token.toUpperCase());
      if (labelCandidates.length !== 1) { groupValid = false; break; }
      const label = labelCandidates[0];
      const expectedLabel = aoLabels[rowIndex - 1].split(":")[1];
      if (label !== expectedLabel) fail("Gaussian MO AO radial/angular labels do not match the expanded basis shell sequence.");
      rowPatterns.push(label);
      const expectedCenter = Number(aoLabels[rowIndex - 1].split(":")[0]);
      const previousCenter = rowIndex === 1 ? null : Number(aoLabels[rowIndex - 2].split(":")[0]);
      const boundary = rowIndex === 1 || previousCenter !== expectedCenter;
      const labelPosition = rowTokens.indexOf(label);
      const ownerTokens = rowTokens.slice(1, labelPosition);
      if (boundary) {
        const expectedSymbol = ELEMENTS[atoms[expectedCenter - 1].atomic_number];
        if (ownerTokens.length < 2 || !/^\d+$/.test(ownerTokens[0]) || ownerTokens[1].toUpperCase() !== expectedSymbol.toUpperCase()) {
          fail("Gaussian MO AO center/element owner is missing or inconsistent with source geometry.");
        }
        if (Number(ownerTokens[0]) !== expectedCenter) fail("Gaussian MO AO center index does not match basis shell ownership.");
      } else if (ownerTokens.length >= 2 && ELEMENTS.slice(1).some((el) => el.toUpperCase() === ownerTokens.at(-1).toUpperCase())) {
        fail("Gaussian MO AO center marker appears on an unexpected basis row.");
      }
      for (let column = 0; column < values.length; column++) coefficients[column].push(values[column]);
    }
    if (!groupValid) break;
    if (sourceAOPatterns === null) sourceAOPatterns = rowPatterns;
    else if (rowPatterns.length !== sourceAOPatterns.length || rowPatterns.some((v, i) => v !== sourceAOPatterns[i])) {
      fail("Gaussian MO coefficient blocks disagree on AO row labels/order.");
    }
    if (result.length + indices.length > MAX_MOS) fail("Gaussian MO table exceeds the orbital limit.");
    for (let column = 0; column < indices.length; column++) {
      result.push({
        sourceIndex: indices[column],
        occupancyMarker: occupations[column],
        eigenvalueSourceUnits: energies[column],
        coefficients: coefficients[column],
      });
    }
    cursor = rowStart + aoCount;
  }
  if (!result.length) fail("The selected Gaussian output section has no MO coefficient blocks.");
  if (new Set(result.map((orbital) => orbital.sourceIndex)).size !== result.length) {
    fail("Gaussian MO source indices repeat within the selected coefficient section.");
  }
  return { orbitals: result, sourceAOPatterns };
}

/** Parse one bounded already-retrieved Gaussian output into stored S/P MO data. */
export function parseStoredGaussianOutput(text, { sourceItemId, sourceOutputSHA256 } = {}) {
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > MAX_TEXT_BYTES) {
    fail("Gaussian output is missing or exceeds the 8 MiB text limit.");
  }
  if (typeof sourceItemId !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(sourceItemId)) {
    fail("ioChem-BD item ID is not a safe source identifier.");
  }
  if (typeof sourceOutputSHA256 !== "string" || !/^[a-f0-9]{64}$/.test(sourceOutputSHA256)) {
    fail("Source Gaussian output SHA-256 is missing or invalid.");
  }
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const markers = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^(?:Alpha|Beta)\s+Molecular Orbital Coefficients:/i.test(trimmed)) {
      fail("Spin-resolved Alpha/Beta MO tables are unsupported until channel semantics are explicitly represented.");
    }
    if (trimmed.includes("Molecular Orbital Coefficients:")) markers.push(i);
  }
  if (!markers.length) fail("Gaussian output has no stored MO coefficient table.");
  const moMarker = markers[markers.length - 1];
  const atoms = geometryFromInput(lines, moMarker);
  const basis = parseBasis(lines, moMarker, atoms.length);
  if (basis.aoLabels.length > MAX_BASIS_FUNCTIONS) fail("Gaussian basis exceeds the AO limit.");
  const expectedPatterns = basis.aoLabels.map((label) => label.split(":")[1]);
  const parsedMOs = parseOrbitals(lines, moMarker, atoms, basis.aoLabels);
  if (parsedMOs.sourceAOPatterns.length !== expectedPatterns.length || parsedMOs.sourceAOPatterns.some((v, i) => v !== expectedPatterns[i])) {
    fail("Gaussian AO coefficient row labels do not match the parsed S/P shell ordering.");
  }
  let route = null;
  for (let i = moMarker - 1; i >= 0; i--) {
    if (/^\s*#(?:p|n|t)?\s+/i.test(lines[i])) { route = lines[i].trim().slice(1).trim(); break; }
  }
  return {
    schema: "crystal-developer.stored-gaussian-sp-mo.v1",
    source: {
      provider: "ioChem-BD PubChemDFT",
      itemId: sourceItemId,
      outputSHA256: sourceOutputSHA256,
      basis: basis.basisLabel,
      route,
      geometryBinding: "Input orientation preceding the selected stored MO table (source Angstrom coordinates)",
      coefficientPrecision: "source coefficient table printed to 5 decimal places",
      calculationStage: "selected stored MO table; exact optimization step, not a later frequency geometry",
    },
    coordinateUnits: "angstrom",
    basisConvention: "Gaussian overlap-normalized Cartesian S/P shells; evaluated with normalized Cartesian primitives",
    atoms: atoms.map((atom) => ({ atomicNumber: atom.atomic_number, positionAngstrom: atom.position_angstrom })),
    basisFunctions: basis.aoLabels.length,
    aoLabels: basis.aoLabels,
    shells: basis.shells,
    molecularOrbitals: parsedMOs.orbitals,
    limits: { maxAtoms: MAX_ATOMS, maxBasisFunctions: MAX_BASIS_FUNCTIONS, maxMolecularOrbitals: MAX_MOS, noSolver: true },
  };
}

export const storedGaussianLimits = Object.freeze({
  maxTextBytes: MAX_TEXT_BYTES,
  maxAtoms: MAX_ATOMS,
  maxBasisFunctions: MAX_BASIS_FUNCTIONS,
  maxMolecularOrbitals: MAX_MOS,
});
