import DOMPurify from '../../node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js';

window.__cspViolations = 0;
window.addEventListener('securitypolicyviolation', () => {
  window.__cspViolations = Math.min(16, window.__cspViolations + 1);
});

const result = {
  kind: 'dompurify-browser-fixture',
  version: DOMPurify.version,
  checks: {},
  completed: false
};

try {
  result.checks.expectedVersion = DOMPurify.version === '3.5.1';

  const benign = DOMPurify.sanitize('<p>INERT_BENIGN_TOKEN</p><b>INERT_BOLD_TOKEN</b>');
  const benignProbe = document.createElement('div');
  benignProbe.innerHTML = benign;
  result.checks.benignMarkupPreserved = benignProbe.querySelector('p')?.textContent === 'INERT_BENIGN_TOKEN' &&
    benignProbe.querySelector('b')?.textContent === 'INERT_BOLD_TOKEN';

  const plainSanitized = DOMPurify.sanitize('<p>INERT_SAFE_TOKEN</p><img onerror="INERT_HANDLER_TOKEN">');
  const plainProbe = document.createElement('div');
  plainProbe.innerHTML = plainSanitized;
  result.checks.defaultSanitizationKeepsBenignText = plainProbe.textContent === 'INERT_SAFE_TOKEN';
  result.checks.defaultSanitizationDropsHandlerAttribute = !plainProbe.querySelector('[onerror]');

  // Synthetic brace text only: sanitize and reparse into a detached inert div.
  // No template compiler consumes this result.
  const templateText = '{{INERT_TEST_TOKEN}}<form><form></form></form> INERT_AFTER_TOKEN';
  const templateSanitized = DOMPurify.sanitize(templateText, { SAFE_FOR_TEMPLATES: true });
  const reparsed = document.createElement('div');
  reparsed.innerHTML = templateSanitized;
  const reparsedText = reparsed.textContent ?? '';
  result.checks.templateMarkerRemoved = !reparsedText.includes('INERT_TEST_TOKEN');
  result.checks.benignTextSurvivesTemplateReparse = reparsedText.includes('INERT_AFTER_TOKEN');
  result.checks.nestedFormReparseIsNotNested = ![...reparsed.querySelectorAll('form')].some(form => form.parentElement?.closest('form'));
  result.completed = Object.values(result.checks).every(Boolean);
} catch {
  result.checks.fixtureExecution = false;
}

document.getElementById('fixture').textContent = 'Fixture complete';
window.__dompurifyFixtureResult = result;
