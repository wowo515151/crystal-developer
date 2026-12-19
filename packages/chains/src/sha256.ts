/** Platform SHA-256 over UTF-8 text. Requires the host WebCrypto service. */
export async function sha256Text(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 16 * 1024 * 1024) throw new RangeError('Hash input exceeds profile');
  if (!globalThis.crypto?.subtle) throw Object.assign(new Error('WebCrypto is unavailable'), { code: 'DEPENDENCY_UNAVAILABLE' });
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
}
