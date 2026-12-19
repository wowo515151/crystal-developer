import { createHash } from 'node:crypto';

// Authored synthetic SDFs following the selected-cohort test fixture. No provider requests.
export function hostedCapture() {
  const capture = (cid, dimension) => {
    const atoms = [0, 1, 2].map(i => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Synthetic fixture ' + dimension + 'D', '', '  3  0 V2000', ...atoms,
      'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
    return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
      retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
      retrievedAt: '2026-12-19T00:00:00Z', rights: 'Synthetic test fixture only',
      representation: 'PubChem SDF text returned by maintained client', dimension,
      identityCheck: 'Embedded CID matches the requested CID.', sdf,
      sha256: createHash('sha256').update(sdf).digest('hex') };
  };
  return { schemaVersion: 2, cids: ['11','12','13'], records: [capture('11', 3), capture('12', 2),
    { cid: '13', unavailable: { code: 'not-found', message: 'Synthetic missing' } }] };
}
