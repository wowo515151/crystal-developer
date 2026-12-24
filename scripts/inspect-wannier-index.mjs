// Vitale et al., Materials Cloud 2020.60 v3. Read only the fixed Discover JSON.
import { createHash } from 'node:crypto';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = (data, algorithm = 'sha256') => createHash(algorithm).update(data).digest('hex');

async function readIndex() {
  const index = new URL('https://archive.materialscloud.org/api/records/0ctng-gre46/files/automated_wannier_discover_data.json/content');
  const response = await fetch(index, {
    redirect: 'manual', credentials: 'omit', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000)
  });
  if (response.status === 302) {
    const location = response.headers.get('location');
    await response.body?.cancel();
    check(location && location.length <= 4096, 'REDIRECT_INVALID');
    const target = URL.parse(location, index);
    check(target && target.protocol === 'https:' && !target.username && !target.password &&
      !target.port && !target.hash, 'REDIRECT_INVALID');
    // Never publish signed paths, query strings, or arbitrary provider text.
    const destination = target.origin === index.origin ? 'same-origin'
      : target.hostname.endsWith('.materialscloud.org') ? 'other-materials-cloud-host' : 'external';
    return { status: 302, destination, samePath: target.pathname === index.pathname,
      sameFilename: target.pathname.endsWith('/automated_wannier_discover_data.json'),
      hasQuery: Boolean(target.search), followed: false, geometryVerified: false, hamiltonianVerified: false };
  }
  check(response.status === 200, 'HTTP_' + response.status);
  check(/^(application\/(json|octet-stream)|text\/plain)(?:;|$)/i.test(response.headers.get('content-type') ?? ''), 'MEDIA');
  const chunks = [];
  let size = 0;
  for await (const bytes of response.body) {
    size += bytes.length;
    check(size <= 1572864, 'LIMIT');
    chunks.push(bytes);
  }
  const raw = Buffer.concat(chunks);
  check(sha(raw, 'md5') === '61c4b8f06e62cfd8771d201fb7defcaf', 'INDEX_CHANGED');
  const data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(raw));
  const shape = value => {
    if (Array.isArray(value)) return { array: value.length };
    if (value === null || typeof value !== 'object') return typeof value;
    return { fields: Object.keys(value).filter(key => /^[a-zA-Z_][a-zA-Z_0-9]{0,47}$/.test(key)).slice(0,32),
      size: Object.keys(value).length };
  };
  const first = Object.values(data).slice(0,3);
  return { bytes: size, sha256: sha(raw), root: shape(data), samples: first.map(value =>
    ({ shape: shape(value), child: shape(value && typeof value === 'object' ? Object.values(value)[0] : null) })),
    geometryVerified: false, hamiltonianVerified: false };
}

check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_SHA === process.env.EXPECTED_SHA &&
  /^[a-f0-9]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_REF === 'refs/heads/main' &&
  process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer', 'IDENTITY');

try {
  console.log('WANNIER_METADATA=' + JSON.stringify({ runId: process.env.GITHUB_RUN_ID,
    commit: process.env.GITHUB_SHA, ...await readIndex() }));
} catch (error) {
  const cause = error?.cause?.code;
  const reason = ['ENOTFOUND','ECONNRESET','ETIMEOUT','UND_ERR_CONNECT_TIMEOUT','UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID'].includes(cause) ? cause
    : error?.name === 'TimeoutError' ? 'TIMEOUT' : error instanceof SyntaxError ? 'INVALID_JSON' : 'UNAVAILABLE';
  throw Error(/^(HTTP_[1-5][0-9]{2}|LIMIT|INDEX_CHANGED|MEDIA|REDIRECT_INVALID)$/.test(error?.message) ? error.message : reason);
}
