// First-party CSP observer loaded before any JSmol script.
const violations = [];
Object.defineProperty(window, '__jsmolTrialCspViolations', { value: violations, configurable: false, writable: false });

function blockedKind(uri) {
  if (!uri || uri === 'inline') return 'inline';
  if (uri === 'eval') return 'eval';
  if (uri === 'self' || uri.startsWith(location.origin)) return 'same-origin';
  if (uri.startsWith('blob:')) return 'blob';
  if (uri.startsWith('data:')) return 'data';
  return 'external-or-other';
}

function sameOriginSourcePath(sourceFile) {
  if (typeof sourceFile !== 'string' || !sourceFile || sourceFile.length > 2048) return null;
  try {
    const url = new URL(sourceFile, location.href);
    if (url.origin !== location.origin) return 'other-origin';
    const prefix = '/crystal-developer/jsmol-trial/';
    return url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length).slice(0, 260) : 'same-origin-other-path';
  } catch { return null; }
}

addEventListener('securitypolicyviolation', event => {
  if (violations.length >= 24) return;
  violations.push({
    directive: String(event.violatedDirective || '').slice(0, 80),
    effectiveDirective: String(event.effectiveDirective || '').slice(0, 80),
    blockedKind: blockedKind(String(event.blockedURI || '')),
    sourcePath: sameOriginSourcePath(event.sourceFile),
    lineNumber: Number.isSafeInteger(event.lineNumber) ? Math.max(0, Math.min(1_000_000, event.lineNumber)) : null,
    columnNumber: Number.isSafeInteger(event.columnNumber) ? Math.max(0, Math.min(1_000_000, event.columnNumber)) : null,
  });
});
