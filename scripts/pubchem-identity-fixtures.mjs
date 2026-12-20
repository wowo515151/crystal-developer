// Authored transport fixtures only. These are not PubChem records or chemical evidence.
export function makeFixtureFetch(mode = 'normal') {
  const requests = [];
  async function fetchFixture(address, init = {}) {
    const url = new URL(address);
    if (url.origin !== 'https://pubchem.ncbi.nlm.nih.gov' || init.credentials !== 'omit' || init.redirect !== 'error')
      throw Error('FIXTURE_REQUEST_SCOPE');
    if (init.signal?.aborted) throw init.signal.reason;
    requests.push(address);
    const match = /^\/rest\/pug\/compound\/cid\/(90000000[1-4])\/(.+)$/.exec(url.pathname);
    if (!match) throw Error('FIXTURE_REQUEST_PATH');
    const [, cid, path] = match;
    if (mode === 'limited') return new Response('', { status: 429, headers: { 'retry-after': '1' } });
    if (path === 'SDF') {
      if (cid === '900000002' && url.search === '?record_type=3d') return new Response('', { status: 404 });
      if (!['?record_type=3d','?record_type=2d'].includes(url.search)) throw Error('FIXTURE_DIMENSION');
      const id = mode === 'mismatch' ? '900000004' : cid;
      const header = mode === 'missing-cid' ? '' : '>  <PUBCHEM_COMPOUND_CID>\n' + id + '\n\n';
      const body = 'Authored transport fixture\n  Fixture  ' + (url.search.includes('3d') ? '3D' : '2D') +
        '\n\n  0  0  0  0  0  0            999 V2000\nM  END\n' + header + '$$$$\n';
      return new Response(body, { headers: { 'content-type': 'chemical/x-mdl-sdfile' } });
    }
    if (path === 'property/SMILES,ConnectivitySMILES,InChIKey,MolecularFormula,Charge/JSON' && !url.search) {
      if (mode === 'invalid-utf8') return new Response(new Uint8Array([255]), { headers: { 'content-type': 'application/json' } });
      const row = { CID: Number(mode === 'mismatch' ? '900000004' : cid), SMILES: 'fixture-stereo',
        ConnectivitySMILES: 'fixture-connectivity', InChIKey: 'fixture-key', MolecularFormula: 'fixture-formula', Charge: 0 };
      if (mode === 'missing-fields') delete row.ConnectivitySMILES;
      return new Response(JSON.stringify({ PropertyTable: { Properties: [row] } }), { headers: { 'content-type': 'application/json' } });
    }
    throw Error('FIXTURE_REQUEST_PATH');
  }
  return { fetchFixture, requests };
}
