(() => {
  const records = [];
  Object.defineProperty(window, '__qftTrialCspViolations', { value: records, configurable: false, writable: false });
  addEventListener('securitypolicyviolation', event => {
    if (records.length >= 24) return;
    const blocked = event.blockedURI === 'inline' ? 'inline'
      : event.blockedURI === 'eval' ? 'eval'
        : event.blockedURI.startsWith('data:') ? 'data'
          : event.blockedURI.startsWith(location.origin) ? 'same-origin' : event.blockedURI ? 'external-or-other' : 'none';
    records.push({ effectiveDirective: String(event.effectiveDirective).slice(0, 120), violatedDirective: String(event.violatedDirective).slice(0, 160), blocked });
  }, { capture: true });
})();
