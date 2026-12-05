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

addEventListener('securitypolicyviolation', event => {
  if (violations.length >= 24) return;
  violations.push({
    directive: String(event.violatedDirective || '').slice(0, 80),
    blockedKind: blockedKind(String(event.blockedURI || '')),
  });
});
