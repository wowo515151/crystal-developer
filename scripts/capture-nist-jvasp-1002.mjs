import { createHash } from 'node:crypto';

const sourceUrl = 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html';
const response = await fetch(sourceUrl, {
  headers: { accept: 'text/html' },
  redirect: 'error',
  signal: AbortSignal.timeout(15000)
});
if (response.status !== 200) throw new Error('SOURCE_HTTP_' + response.status);
if (!/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? ''))
  throw new Error('SOURCE_MEDIA_TYPE');

const chunks = [];
let byteCount = 0;
for await (const chunk of response.body) {
  byteCount += chunk.length;
  if (byteCount > 2000000) throw new Error('SOURCE_SIZE_LIMIT');
  chunks.push(chunk);
}
const sourceBytes = Buffer.concat(chunks);
const sourceSHA256 = createHash('sha256').update(sourceBytes).digest('hex');
const html = new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes);
const text = html
  .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;|&#160;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&minus;/gi, '−')
  .replace(/&sup2;/gi, '²')
  .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, hex, decimal) =>
    String.fromCodePoint(Number.parseInt(hex ?? decimal, hex ? 16 : 10)))
  .replace(/\s+/g, ' ');

const checks = [
  ['record', /JARVIS-ID\s*:\s*JVASP-1002/i],
  ['formula', /Chemical formula\s*:\s*Si/i],
  ['spaceGroup', /Space-group\s*:\s*Fd-3m\s*,\s*227/i],
  ['crystalSystem', /Crystal system\s*:\s*cubic/i],
  ['conditions', /at\s*600\s*K\s+and\s*10.{0,30}20.{0,30}cm.{0,20}3\s*doping/i],
  ['nSeebeck', /n-Seebeck\s*(?:\|\s*)?-224\.03\s*(?:\|\s*)?-224\.03\s*(?:\|\s*)?-224\.03/i]
];
const missing = checks.filter(([, pattern]) => !pattern.test(text)).map(([name]) => name);
if (missing.length) throw new Error('SOURCE_FIELDS_MISSING_' + missing.join('_'));

process.stdout.write(JSON.stringify({
  schemaVersion: 1,
  sourceUrl,
  retrievedAt: new Date().toISOString(),
  responseBytes: byteCount,
  responseSHA256: sourceSHA256,
  record: 'JVASP-1002',
  material: 'Si',
  crystalSystem: 'cubic',
  spaceGroup: 'Fd-3m',
  spaceGroupNumber: 227,
  carrier: 'n-type',
  temperatureK: 600,
  dopingCmMinus3: '1e20',
  dopingUnit: 'cm^-3',
  evidenceClass: 'Computed NIST JARVIS source table observation',
  intendedUse: 'Same-source reproduction candidate only, not independent validation.',
  measured: false,
  observable: 'Seebeck coefficient',
  observableUnit: 'µV/K',
  diagonalValues: ['-224.03', '-224.03', '-224.03'],
  diagonalLabels: ['xx', 'yy', 'zz'],
  methodContext: 'Calculated using BoltzTraP according to the source page; the page links its constant relaxation time approximation warning to ZT, and applicability to this Seebeck row is undetermined.',
  sourceBytesRetained: false
}) + '\n');
