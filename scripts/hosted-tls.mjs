import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

export function assertSecureFixtureOptions({ secureFixture, metadataOnlyErrors }) {
  assert.equal(typeof secureFixture, 'boolean');
  if (secureFixture) assert.equal(metadataOnlyErrors, true, 'Secure fixtures require metadata-only errors');
}
export function fixtureContextOptions(secureFixture) {
  assert.equal(typeof secureFixture, 'boolean');
  return secureFixture ? { ignoreHTTPSErrors: true } : {};
}
export function assertPrivateTemporaryPath(directory, temporaryRoot) {
  const target = path.resolve(directory), root = path.resolve(temporaryRoot);
  assert.equal(path.dirname(target), root, 'TLS directory must be a direct private temporary child');
  assert.match(path.basename(target), /^crystal-hosted-tls-[A-Za-z0-9]+$/);
  return target;
}
export function tlsFixtureMetadata({ certificateSHA256, generationMs }) {
  assert.match(certificateSHA256, /^[a-f0-9]{64}$/);
  assert.ok(Number.isSafeInteger(generationMs) && generationMs >= 0);
  return { source: 'runner-provided-openssl', selfSigned: true, certificateSHA256, generationMs,
    validityDays: 1, loopbackOnly: true, clientTrust: 'ignoreHTTPSErrors only in this Playwright fixture context',
    scope: 'HTTPS production-protocol/origin test; not public-PKI or deployed-origin acceptance' };
}
/** Never call on the workstation. No certificate/key is written under dist or evidence. */
export function createHostedTLSFixture() {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.platform, 'linux', 'Secure fixture requires the approved Ubuntu runner');
  const openssl = '/usr/bin/openssl';
  assert.ok(existsSync(openssl), 'Existing runner OpenSSL is required; no installer/download is used');
  const temporaryRoot = realpathSync(tmpdir());
  const workspace = realpathSync(process.cwd());
  assert.ok(temporaryRoot !== workspace && !temporaryRoot.startsWith(workspace + path.sep),
    'TLS files must remain outside the checkout/artifact/evidence tree');
  const directory = mkdtempSync(path.join(temporaryRoot, 'crystal-hosted-tls-'));
  assertPrivateTemporaryPath(directory, temporaryRoot);
  const keyPath = path.join(directory, 'key.pem'), certificatePath = path.join(directory, 'certificate.pem');
  let key;
  const cleanup = () => {
    key?.fill(0);
    if (!existsSync(directory)) return;
    assert.ok(lstatSync(directory).isDirectory() && !lstatSync(directory).isSymbolicLink());
    const absolute = assertPrivateTemporaryPath(realpathSync(directory), temporaryRoot);
    rmSync(absolute, { recursive: true, force: true });
  };
  try {
    chmodSync(directory, 0o700);
    const started = Date.now();
    // OpenSSL3 req options; fixed arguments, no shell or untrusted interpolation.
    // https://docs.openssl.org/3.0/man1/openssl-req/
    const result = spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '1', '-noenc',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
      '-keyout', keyPath, '-out', certificatePath], { stdio: 'ignore', timeout: 30000 });
    assert.equal(result.status, 0, 'Runner fixture certificate generation failed');
    for (const filename of [keyPath, certificatePath]) {
      const stat = lstatSync(filename);
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 65536);
      chmodSync(filename, 0o600);
    }
    key = readFileSync(keyPath);
    const cert = readFileSync(certificatePath);
    return { options: { key, cert, minVersion: 'TLSv1.2' }, cleanup,
      metadata: tlsFixtureMetadata({ certificateSHA256: createHash('sha256').update(cert).digest('hex'),
        generationMs: Date.now() - started }) };
  } catch {
    cleanup();
    throw new Error('Hosted HTTPS fixture initialization failed; no secret diagnostics retained');
  }
}
