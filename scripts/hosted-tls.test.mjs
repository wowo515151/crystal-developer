import assert from 'node:assert/strict';
import test from 'node:test';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertSecureFixtureOptions, fixtureContextOptions, assertPrivateTemporaryPath, tlsFixtureMetadata } from './hosted-tls.mjs';

// These are pure option/path/projection checks. They never invoke OpenSSL,
// generate a certificate/key, start a server or execute a dependency locally.
test('HTTP defaults stay unchanged and only explicit safe HTTPS contexts ignore certificates', () => {
  assertSecureFixtureOptions({ secureFixture: false, metadataOnlyErrors: false });
  assert.deepEqual(fixtureContextOptions(false), {});
  assertSecureFixtureOptions({ secureFixture: true, metadataOnlyErrors: true });
  assert.deepEqual(fixtureContextOptions(true), { ignoreHTTPSErrors: true });
  assert.throws(() => assertSecureFixtureOptions({ secureFixture: true, metadataOnlyErrors: false }));
  assert.throws(() => assertSecureFixtureOptions({ secureFixture: 'true', metadataOnlyErrors: true }));
});
test('recursive TLS cleanup is confined to the exact private temporary child namespace', () => {
  const root = path.resolve(tmpdir());
  const good = path.join(root, 'crystal-hosted-tls-Ab12xy');
  assert.equal(assertPrivateTemporaryPath(good, root), good);
  for (const bad of [root, path.dirname(root), path.join(root, 'unrelated'), path.join(good, 'nested'),
    path.join(root + '-lookalike', 'crystal-hosted-tls-Ab12xy')]) {
    assert.throws(() => assertPrivateTemporaryPath(bad, root));
  }
});
test('TLS evidence is a finite hash/scope projection and cannot carry key/certificate bodies', () => {
  const projected = tlsFixtureMetadata({ certificateSHA256: 'a'.repeat(64), generationMs: 12,
    key: 'WITHHELD_KEY_BODY', cert: 'WITHHELD_CERTIFICATE_BODY' });
  assert.equal(projected.selfSigned, true);
  assert.equal(projected.loopbackOnly, true);
  assert.ok(!JSON.stringify(projected).includes('WITHHELD'));
  assert.ok(!Object.hasOwn(projected, 'key') && !Object.hasOwn(projected, 'cert'));
  assert.throws(() => tlsFixtureMetadata({ certificateSHA256: 'not-a-hash', generationMs: 12 }));
});
