// Keep browser text, provider responses and raw stack traces out of annotations.
export function controlledCheckLocation(error, script) {
  if (!['check-dataviewer.mjs', 'check-lattice-electronic.mjs'].includes(script)) {
    throw new Error('Unknown controlled check');
  }
  const frame = String(error?.stack ?? '').split('\n').find(line =>
    /^\s+at /.test(line) && line.includes('/scripts/' + script + ':'));
  const line = frame?.match(/:(\d{1,6}):\d+\)?$/)?.[1];
  const kind = error?.code === 'ERR_ASSERTION' ? 'assertion' :
    error?.name === 'TimeoutError' ? 'timeout' : 'error';
  const location = line ? ',line=' + line : '';
  return '::error file=scripts/' + script + location + '::Controlled browser ' + kind;
}
