export function positionsFromSnapshot(snapshot) {
  const values = snapshot?.positions;
  const constructor = values?.constructor?.name ?? typeof values;
  const bytesPerElement = Number.isSafeInteger(values?.BYTES_PER_ELEMENT) ? values.BYTES_PER_ELEMENT : null;
  if (snapshot?.count !== 2 || !values || values.length !== 6) {
    throw new Error('Expected exactly two LAMMPS particles with six coordinates.');
  }
  if (!(values instanceof Float32Array) || bytesPerElement !== 4) {
    throw new TypeError(`Unsupported LAMMPS coordinate transport: ${constructor}, ${bytesPerElement ?? 'unknown'} bytes per element; expected Float32Array (4 bytes).`);
  }
  const flat = Array.from(values);
  if (!flat.every(Number.isFinite)) throw new Error('LAMMPS returned a non-finite coordinate.');
  return {
    coordinates: [flat.slice(0, 3), flat.slice(3, 6)],
    transport: { constructor, bytesPerElement, precision: 'IEEE-754 binary32' }
  };
}

export function expectedFloat32InputSeparation(distance) {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) throw new TypeError('Distance must be finite.');
  const left = [4, 5, 5].map(Math.fround);
  const right = [4 + distance, 5, 5].map(Math.fround);
  return Math.hypot(...left.map((value, index) => value - right[index]));
}
