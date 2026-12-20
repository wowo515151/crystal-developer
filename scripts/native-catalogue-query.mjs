import { queryNativeCatalogue } from '../packages/sdk/src/catalogue-query-native.mjs';
const safe = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','COVERAGE_UNAVAILABLE','DATA_CORRUPT','UNSUPPORTED_CAPABILITY']);
try {
  if (process.argv.length !== 3 || Buffer.byteLength(process.argv[2], 'utf8') > 18432)
    throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const result = await queryNativeCatalogue(JSON.parse(process.argv[2]));
  const text = JSON.stringify(result);
  if (Buffer.byteLength(text, 'utf8') > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  process.stdout.write(text + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({ status: 'failed', code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED' }) + '\n');
  process.exitCode = 1;
}
