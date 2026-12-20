import { createHash } from 'node:crypto';

/** Authored SDFs using the first two maintained hand-reference point sets. */
export function comparisonCapture(reference) {
  const make = (cid, points, dimension) => {
    const atoms = points.map(point => point.map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Authored comparison ' + dimension + 'D', '',
      String(points.length).padStart(3) + '  0 V2000', ...atoms, 'M  END',
      '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
    return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
      retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
      retrievedAt: '2026-12-19T00:00:00Z', rights: 'Authored synthetic fixture only.',
      representation: 'PubChem SDF text returned by maintained client', dimension,
      identityCheck: 'Embedded CID matches the requested CID.', sdf,
      sha256: createHash('sha256').update(sdf).digest('hex') };
  };
  return { schemaVersion: 2, cids: ['11','12','13','14'], records: [
    make('11', reference.cases[0].input.coordinatesAngstrom, 3),
    make('12', reference.cases[1].input.coordinatesAngstrom, 3),
    make('13', reference.cases[0].input.coordinatesAngstrom, 2),
    { cid: '14', unavailable: { code: 'not-found', message: 'Authored missing fixture.' } }
  ] };
}
