export function formatPeriodicTransport(report) {
  const lines = ['Exact retained selection: ' + report.selected.structureId + ' · SHA-256 ' + report.selected.structureSHA256,
    'Transport review: ' + report.status + ' · records ' + report.rows.length + ' · adjacent comparisons ' + report.pairs.length,
    'Declarations reviewed: ' + (report.reviewableDeclarations.length ? report.reviewableDeclarations.join(', ') : 'none'),
    'Metadata comparability is separate from numerical convergence. Supplied values are compared, never calculated.',
    'Line paths do not establish bulk integration. Periodic 3D weighted meshes are required for transport metadata.',
    'Time dynamics remain a separate withheld question; group velocity, absolute conductivity, mobility and ZT are also withheld.'];
  for (const row of report.rows)
    lines.push('Record ' + row.index + ' · ' + (row.reportId ?? 'unknown ID') + ' · ' + row.status +
      ' · input file SHA-256 ' + (row.fileSHA256 ?? 'unavailable') +
      ' · grid ' + (row.shape ? row.shape.join('×') : 'invalid') + ' · points ' + (row.pointCount ?? 'not checked') +
      (row.reasons.length ? ' · reasons: ' + row.reasons.join('; ') : ' · no metadata blocker'));
  for (const pair of report.pairs)
    lines.push('Adjacent pair ' + pair.from + ' → ' + pair.to + ' · ' + pair.status +
      (pair.reasons.length ? ' · reasons: ' + pair.reasons.join('; ') : ''));
  const numerical = report.numerical ?? { status:'not-supplied', reasons:['numerical-review-required'] };
  lines.push('', 'Numerical convergence eligibility: ' + numerical.status);
  if (numerical.status === 'not-supplied') {
    lines.push('No numerical series supplied. Metadata coverage alone does not evaluate convergence.');
  } else {
    lines.push('Freeze: ' + (numerical.freezeId ?? 'unavailable') + ' · SHA-256 ' + (numerical.freezeSHA256 ?? 'unavailable'));
    lines.push('Held-out reference: ' + (numerical.holdoutReportId ?? 'unavailable') + ' · file SHA-256 ' +
      (numerical.holdoutFileSHA256 ?? 'unavailable'));
    lines.push('Evidence files checked against hashes and declarations: ' + (numerical.sourceBytesVerified ?? false));
    lines.push('Holdout chronology: caller asserted; temporal independence verified: ' +
      (numerical.temporalIndependenceVerified ?? false));
    for (const reason of numerical.reasons ?? []) lines.push('Numerical failure reason: ' + reason);
    if (numerical.properties) for (const [name, property] of Object.entries(numerical.properties)) {
      lines.push(name + ' · unit ' + property.unit + ' · absolute tolerance ' + property.absoluteTolerance +
        ' · relative tolerance ' + property.relativeTolerance + ' · result ' +
        (property.converged ? 'tolerance met' : 'tolerance not met'));
      for (const check of property.refinementChecks)
        lines.push('  Mesh refinement ' + check.from + ' → ' + check.to + ' · absolute error ' + check.absoluteError +
          ' · ' + (check.passed ? 'pass' : 'fail'));
      lines.push('  Held-out absolute error ' + property.heldOutError + ' · ' +
        (property.heldOutPassed ? 'pass' : 'fail') + ' · ' + property.nearZeroAbsoluteHandling);
    }
  }
  lines.push('Electronic models admitted: ' + report.modelAdmissionCount + ' · independent verification: ' +
    report.independentlyVerified + ' · convergence evaluated: ' + report.convergenceEvaluated +
    ' · physical qualification: ' + report.physicalQualification);
  return lines.join('\n');
}
