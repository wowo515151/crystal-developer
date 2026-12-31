import test from 'node:test';
import assert from 'node:assert/strict';
import { controlledCheckLocation } from '../scripts/controlled-check-location.mjs';

test('controlled annotations retain the verifier line and omit provider text', () => {
  const error = { code: 'ERR_ASSERTION', stack: [
    'AssertionError: ::notice::unexpected text',
    '    at helper (file:///other/script.mjs:2:10)',
    '    at main (file:///repo/scripts/check-lattice-electronic.mjs:531:4)'
  ].join('\n') };
  assert.equal(controlledCheckLocation(error, 'check-lattice-electronic.mjs'),
    '::error file=scripts/check-lattice-electronic.mjs,line=531::Controlled browser assertion');
});

test('timeouts without a verifier frame report only the fixed check name', () => {
  assert.equal(controlledCheckLocation({ name: 'TimeoutError' }, 'check-dataviewer.mjs'),
    '::error file=scripts/check-dataviewer.mjs::Controlled browser timeout');
  assert.throws(() => controlledCheckLocation({}, 'unexpected'), /Unknown controlled check/);
});
