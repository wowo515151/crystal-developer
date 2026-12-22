import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { assertDataViewerPublisherIdentity } from './solver-publisher-identity.mjs';
const check = ok => { if (!ok) throw Error('ORT_ASSET'); };
const hash = b => createHash('sha256').update(b).digest('hex');
const integrity = '5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==';
const pins = [
  ['ort.wasm.min.mjs', 53725, 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234'],
  ['ort.webgpu.min.mjs', 70742, '329cd956772397a1aedd668e911195d39afefb182f6fc14aafa4f08ac8d8f379'],
  ['ort-wasm-simd-threaded.mjs', 24738, '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3'],
  ['ort-wasm-simd-threaded.wasm', 14848852, '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'],
  ['ort-wasm-simd-threaded.jsep.mjs', 47250, '7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3'],
  ['ort-wasm-simd-threaded.jsep.wasm', 29520971, '5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f'],
];
export async function readOrtRuntime({ wasmOnly = false, notices = false, publisher = false } = {}) {
  if (publisher) assertDataViewerPublisherIdentity();
  else check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.version === 'v24.22.3'
    && process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const response = await fetch('https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz',
    { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(60000) });
  check(response.status === 200 && response.body);
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try { for (;;) { const { value, done } = await reader.read(); if (done) break;
    size += value.length; check(size <= 128 * 1024 * 1024); chunks.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(() => {}); }
  const archive = Buffer.concat(chunks);
  check(createHash('sha512').update(archive).digest('base64') === integrity);
  const tar = gunzipSync(archive, { maxOutputLength: 512 * 1024 * 1024 });
  const required = wasmOnly ? pins.filter(([name]) => !name.includes('.jsep')) : pins;
  const found = new Map(); let pos = 0, count = 0, end = false;
  const str = b => b.toString('utf8').split('\0', 1)[0];
  const oct = b => { const s = str(b).trim(); check(/^[0-7]+$/.test(s)); return parseInt(s, 8); };
  while (pos + 512 <= tar.length) {
    const h = tar.subarray(pos, pos + 512);
    if (h.every(v => v === 0)) { end = true; break; }
    let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    check(sum === oct(h.subarray(148, 156)));
    const prefix = str(h.subarray(345, 500)), name = (prefix ? prefix + '/' : '') + str(h.subarray(0, 100));
    const kind = String.fromCharCode(h[156]), length = oct(h.subarray(124, 136));
    check(/^package\/[A-Za-z0-9_./@+-]{1,180}$/.test(name) && !name.includes('..')
      && ['0', '\0', '5'].includes(kind) && !str(h.subarray(157, 257))
      && Number.isSafeInteger(length) && pos + 512 + length <= tar.length && ++count <= 2000);
    if (kind === '5') check(length === 0);
    else {
      if (notices && ['LICENSE', 'ThirdPartyNotices.txt'].some(n => name === 'package/' + n)) {
        const key = name.slice('package/'.length), body = tar.subarray(pos + 512, pos + 512 + length);
        check(!found.has(key) && length > 0 && length <= 1024 * 1024 && !body.includes(0));
        found.set(key, body);
      }
      const pin = required.find(([n]) => name === 'package/dist/' + n);
      if (pin) {
        const body = tar.subarray(pos + 512, pos + 512 + length);
        check(!found.has(pin[0]) && length === pin[1] && hash(body) === pin[2]); found.set(pin[0], body);
      }
    }
    pos += 512 + Math.ceil(length / 512) * 512;
  }
  check(end && found.size === required.length + (notices ? 2 : 0));
  return found;
}
