import DOMPurify from '../../node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js';

const result = {
  kind: 'dompurify-handler-negative-control',
  version: DOMPurify.version,
  checks: {},
  completed: false
};

try {
  result.checks.expectedVersion = DOMPurify.version === '3.5.1';
  const sanitized = DOMPurify.sanitize('<img onerror="INERT_HANDLER_TOKEN"><p>INERT_CONTROL_TEXT</p>');
  const reparsed = document.createElement('div');
  reparsed.innerHTML = sanitized;
  result.checks.handlerAttributeRemoved = !reparsed.querySelector('[onerror]');
  result.checks.benignControlTextPreserved = reparsed.textContent === 'INERT_CONTROL_TEXT';
  result.completed = Object.values(result.checks).every(Boolean);
} catch {
  result.checks.controlExecution = false;
}

document.getElementById('control').textContent = 'Control complete';
window.__dompurifyControlResult = result;
