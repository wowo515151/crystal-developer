'use strict';

const { isDeepStrictEqual } = require('node:util');
const crypto = require('node:crypto');
const { validateAssignmentEvidence } = require('./hourly-admin-closeout.cjs');

const SHA256 = /^[a-f0-9]{64}$/;
const ROLE_NAMES = ['Conformance', 'Performance', 'Ethics'];

function issue(code, detail) { return { code, detail }; }

// Normalize separators and redundant dot segments, while rejecting paths that
// escape the project or name an absolute filesystem location.
function exactProjectPath(value) {
  if (typeof value !== 'string' || !value) return null;
  const path = value.replace(/\\/g, '/');
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) return null;
  const parts = path.split('/');
  if (parts.includes('..')) return null;
  const normalized = parts.filter(part => part && part !== '.').join('/');
  return normalized || null;
}

function samePath(actual, expected) {
  const a = exactProjectPath(actual), e = exactProjectPath(expected);
  return a !== null && e !== null && a === e;
}

function rawJsonMatches(bytes, value) {
  if (!Buffer.isBuffer(bytes)) return false;
  try { return isDeepStrictEqual(JSON.parse(bytes.toString('utf8')), value); }
  catch { return false; }
}

function validateHourlyAdminPrepublication({ input, approval, approvalBytes, performanceReceipt, performanceReceiptBytes, performanceReadback, performanceReadbackBytes } = {}) {
  const errors = [];
  if (!input || typeof input !== 'object') return [issue('input-missing', 'Prepublication evidence is required.')];
  errors.push(...validateAssignmentEvidence(input));
  if (!approval || approval.finalOwnerRelease !== true || approval.rolesAccepted !== true)
    errors.push(issue('approval-not-released', 'The exact accepted Root approval is required.'));
  const approvalDigest = Buffer.isBuffer(approvalBytes)
    ? crypto.createHash('sha256').update(approvalBytes).digest('hex') : null;
  if (!SHA256.test(input.approval?.sha256 || '') || approvalDigest !== input.approval.sha256 ||
      !rawJsonMatches(approvalBytes, approval))
    errors.push(issue('approval-digest-mismatch', 'Raw accepted approval bytes must match the approval digest carried by the input.'));
  if (!Array.isArray(approval?.approvedRoleReadbacks) || approval.approvedRoleReadbacks.length !== ROLE_NAMES.length)
    errors.push(issue('approved-readbacks-missing', 'Approval must contain all three ordered approved role readbacks.'));

  if (approval?.cycle !== input.cycle?.nextUTC || approval?.firstSequence !== input.cycle?.firstSequence)
    errors.push(issue('approval-cycle-sequence-mismatch', 'Input cycle UTC and first sequence must match the accepted approval.'));

  const roles = Array.isArray(input.roles) ? input.roles : [];
  for (let i = 0; i < ROLE_NAMES.length; i++) {
    const expected = approval?.approvedRoleReadbacks?.[i];
    const role = roles[i];
    if (!expected || !role) {
      errors.push(issue('approved-role-missing', `${ROLE_NAMES[i]} approved and supplied readbacks are required.`));
      continue;
    }
    if (role.role !== ROLE_NAMES[i] || role.sequence !== expected.seq || role.owner !== expected.owner)
      errors.push(issue('approved-role-identity-mismatch', `${ROLE_NAMES[i]} sequence and actual owner must match approval.`));
    if (!expected.configuredModel || !expected.effort ||
        (role.model ?? role.configuredModel) !== expected.configuredModel ||
        (role.configuredModel !== undefined && role.configuredModel !== expected.configuredModel) ||
        role.effort !== expected.effort)
      errors.push(issue('approved-role-model-mismatch', `${ROLE_NAMES[i]} configured model and effort must match approval.`));
    if (!samePath(role.readbackPath, expected.p) || role.readbackSHA256 !== expected.sha256)
      errors.push(issue('approved-readback-mismatch', `${ROLE_NAMES[i]} readback path and digest must match approval.`));
    if (!samePath(role.receiptPath, expected.receipt) || role.receiptSHA256 !== expected.receiptSHA256)
      errors.push(issue('approved-receipt-mismatch', `${ROLE_NAMES[i]} receipt path and digest must match approval.`));
    if (i !== 1 && role.installedSHA256 !== expected.page)
      errors.push(issue('approved-installed-mismatch', `${ROLE_NAMES[i]} installed digest must match its approved readback.`));
  }

  const performanceApproval = approval?.approvedRoleReadbacks?.[1];
  const usage = input.usage;
  if (usage?.queryCount !== 1 || !performanceApproval || usage.sequence !== performanceApproval.seq ||
      usage.sequence !== approval?.usage?.sequence)
    errors.push(issue('usage-sequence-mismatch', 'The single usage sample sequence must equal both approved Performance sequence values.'));
  if (!samePath(usage?.source, performanceApproval?.receipt))
    errors.push(issue('usage-source-mismatch', 'Usage source must be the normalized exact approved Performance receipt path.'));

  if (!performanceReceipt || !performanceApproval) {
    errors.push(issue('performance-receipt-missing', 'The actual Performance receipt is required for exact comparison.'));
  } else {
    if (!rawJsonMatches(performanceReceiptBytes, performanceReceipt))
      errors.push(issue('performance-receipt-bytes-mismatch', 'Parsed Performance receipt must match its exact supplied raw bytes.'));
    if (performanceReceipt.sequence !== performanceApproval.seq || performanceReceipt.owner !== performanceApproval.owner)
      errors.push(issue('performance-receipt-identity-mismatch', 'Performance receipt sequence and owner must match approval.'));
    const actualDigest = Buffer.isBuffer(performanceReceiptBytes)
      ? crypto.createHash('sha256').update(performanceReceiptBytes).digest('hex') : null;
    if (!SHA256.test(performanceApproval.receiptSHA256 || '') || actualDigest !== performanceApproval.receiptSHA256)
      errors.push(issue('performance-receipt-digest-mismatch', 'Raw Performance receipt bytes must match the approved receipt digest.'));
    const readbackDigest = Buffer.isBuffer(performanceReadbackBytes)
      ? crypto.createHash('sha256').update(performanceReadbackBytes).digest('hex') : null;
    if (!performanceReadback || !rawJsonMatches(performanceReadbackBytes, performanceReadback) || readbackDigest !== performanceApproval.sha256 ||
        performanceReadback.sha256 !== performanceApproval.page ||
        performanceReadback.managedStoreReadback?.sha256 !== performanceApproval.page ||
        !samePath(performanceReadback.receiptPath, performanceApproval.receipt) ||
        performanceReadback.receiptSHA256 !== performanceApproval.receiptSHA256)
      errors.push(issue('performance-readback-mismatch', 'Raw installed Performance readback and managed installed digest must match approval.'));
    const receiptUsage = performanceReceipt.usage;
    const approvedReceiptValues = {
      previousUsedPercent: approval.usage.previousUsedPercent,
      usedPercent: approval.usage.usedPercent,
      remainingPercent: approval.usage.remainingPercent,
    };
    const receiptUsageValues = receiptUsage && {
      previousUsedPercent: receiptUsage.previousUsedPercent,
      usedPercent: receiptUsage.usedPercent,
      remainingPercent: receiptUsage.remainingPercent,
    };
    if (!isDeepStrictEqual(performanceReadback?.accountUsageComparison, approval.usage) ||
        !isDeepStrictEqual(receiptUsageValues, approvedReceiptValues) || !isDeepStrictEqual(receiptUsageValues, {
      previousUsedPercent: usage.previousUsedPercent,
      usedPercent: usage.usedPercent,
      remainingPercent: usage.remainingPercent,
    }) || !isDeepStrictEqual(approval.usage, {
      previousSequence: usage.previousSequence,
      sequence: usage.sequence,
      previousUsedPercent: usage.previousUsedPercent,
      usedPercent: usage.usedPercent,
      remainingPercent: usage.remainingPercent,
      sameReset: usage.sameReset,
      percentagePointChange: usage.percentagePointChange,
    })) errors.push(issue('usage-receipt-mismatch', 'Usage values must exactly equal the approval, Performance receipt and installed readback comparison.'));
  }
  return errors;
}

module.exports = { exactProjectPath, validateHourlyAdminPrepublication };
