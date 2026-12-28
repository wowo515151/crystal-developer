import { issueAndReviewTerminalSourceFit } from '../../../packages/sdk/src/terminal-source-fit.ts';

const check = (value, code) => { if (!value) throw Object.assign(Error(code), { code }); };
let fetchAttempts = 0;
globalThis.fetch = async () => { fetchAttempts++; throw Object.assign(Error('FETCH_DENIED'), { code: 'VALIDATION_FAILED' }); };
const controller = new AbortController();
const deadline = setTimeout(() => { controller.abort(); process.stdin.destroy(); }, 15000);
try {
  const chunks = []; let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length; check(bytes <= 16384, 'RESOURCE_LIMIT'); chunks.push(chunk);
  }
  check(bytes > 0, 'VALIDATION_FAILED');
  const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  const result = await issueAndReviewTerminalSourceFit(input, controller.signal);
  check(!controller.signal.aborted && fetchAttempts === 0, 'CANCELLED');
  const output = JSON.stringify({ mode: 'terminal-source-fit',
    trust: 'native-issued-assessment-same-call; response JSON cannot replay issuance', result,
    fetchPolicy: 'deny-all-fetch', fetchAttempts });
  check(Buffer.byteLength(output) <= 1048576, 'RESOURCE_LIMIT');
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('TERMINAL_SOURCE_FIT_REJECTED ' +
    (['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT'].includes(error?.code) ? error.code : 'VALIDATION_FAILED') + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
