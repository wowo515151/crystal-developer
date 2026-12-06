import assert from 'node:assert/strict';
import test from 'node:test';
import { markControlPassed, markFixtureFailed, markFixturePassed } from './dompurify-browser-fixture.mjs';

function readyReport() {
  return {
    state: 'started',
    version: '3.5.1',
    checks: {
      expectedVersion: true,
      benignMarkupPreserved: true,
      defaultSanitizationKeepsBenignText: true,
      templateMarkerRemoved: true,
      benignTextSurvivesTemplateReparse: true,
      nestedFormReparseIsNotNested: true,
      fixtureCompleted: true
    },
    csp: { observed: true, violations: 0, diagnostics: [] },
    pageErrors: 0,
    blockedExternalRequests: 0,
    controlReceipt: { state: 'passed_expected_inline_handler_blocked' }
  };
}

function readyControl() {
  return {
    state: 'started',
    version: '3.5.1',
    checks: { expectedVersion: true, handlerAttributeRemoved: true, benignControlTextPreserved: true, fixtureCompleted: true },
    csp: { observed: true, violations: 1, diagnostics: [{ directive: 'script-src-attr', blocked: 'inline', disposition: 'enforce' }] },
    pageErrors: 1,
    pageErrorCategories: { 'csp-console': 1 },
    blockedExternalRequests: 0
  };
}

test('fixture cannot become passed when a CSP event was observed', () => {
  const report = readyReport();
  report.csp.violations = 1;
  report.csp.diagnostics = [{ directive: 'script-src-attr', blocked: 'inline', disposition: 'enforce' }];
  report.pageErrors = 1;
  assert.throws(() => markFixturePassed(report, markControlPassed(readyControl())), /fixture_acceptance_checks_failed/);
  assert.notEqual(report.state, 'passed');
});

test('fixture cannot pass when any named check is missing', () => {
  const report = readyReport();
  delete report.checks.nestedFormReparseIsNotNested;
  assert.throws(() => markFixturePassed(report), /fixture_acceptance_checks_failed/);
  assert.notEqual(report.state, 'passed');
});

test('late failure overwrites a prior passed state', () => {
  const report = markFixturePassed(readyReport(), markControlPassed(readyControl()));
  assert.equal(report.state, 'passed');
  markFixtureFailed(report);
  assert.equal(report.state, 'failed-policy-or-browser-check');
});

test('fixture passes only with strict CSP and clean browser outcomes', () => {
  const control = markControlPassed(readyControl());
  const report = markFixturePassed(readyReport(), control);
  assert.equal(report.state, 'passed');
  assert.equal(report.failureCategory, undefined);
});

test('negative control rejects additional or misclassified CSP events', () => {
  const control = readyControl();
  control.csp.violations = 2;
  control.csp.diagnostics.push({ directive: 'img-src', blocked: 'external-origin', disposition: 'enforce' });
  assert.throws(() => markControlPassed(control), /handler_control_acceptance_checks_failed/);
});
