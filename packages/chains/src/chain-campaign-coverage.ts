import type { CampaignEvidence } from './chain-campaign.ts';
import { acquiredCampaignMethod, acquiredProjectionMethod, campaignMethodAvailability } from './chain-campaign.ts';

/** Describe terminal states without turning a failed attempt into a negative measurement. */
export function campaignOutputGap(status: CampaignEvidence['rows'][number]['status']) {
  switch (status) {
    case 'validation-failed': return 'Preflight rejected the input. The chain did not start and produced no output.';
    case 'operator-failed': return 'The chain was attempted but failed. No completed output is available.';
    case 'duplicate': return 'No separate run was made. The referenced record is not independent validation.';
    case 'cancelled': return 'Chain output was not completed for this record. The attempt was cancelled.';
    case 'skipped': return 'Chain output was not completed for this record. The chain did not start.';
    case 'succeeded': return null;
  }
}

/** Derived display data only. Call with native or verified inert campaign evidence.
 * No changes to the sealed evidence format or authority are made.
 */
export function acquiredCampaignReport(evidence: CampaignEvidence) {
  const binding = evidence.manifest.acquisition;
  if (evidence.schemaVersion !== 2 || !binding || !evidence.acquiredCoverage) return null;
  const categories = ['succeeded', 'unavailable', 'ineligible', 'validation-failed', 'operator-failed',
    'cancelled', 'skipped', 'duplicate'] as const;
  const terminal = Object.fromEntries(categories.map(status => [status, 0])) as Record<typeof categories[number], number>;
  let acquired = 0, normalized = 0, eligible = 0, attempted = 0;
  const sourceClass = { id: 'pubchem-pug-sdf', source: 'PubChem PUG SDF', requested: 0,
    retrieved: 0, eligible: 0, attempted: 0, completed: 0,
    retrievedDimensions: { '2d': 0, '3d': 0, unknown: 0 } };
  const rows = evidence.acquiredCoverage.map((coverage, index) => {
    const capture = binding.capture.records[index], projection = binding.rows[index];
    const execution = evidence.rows.find(row => row.id === 'cid' + coverage.cid);
    // A retained response can fail projection. Projection precedes campaign preflight.
    sourceClass.requested++;
    if (!('unavailable' in capture)) {
      acquired++; sourceClass.retrieved++;
      if (capture.dimension === 2) sourceClass.retrievedDimensions['2d']++;
      else if (capture.dimension === 3) sourceClass.retrievedDimensions['3d']++;
      else sourceClass.retrievedDimensions.unknown++;
    }
    if (projection.state === 'eligible') normalized++;
    const rowEligible = projection.state === 'eligible' && execution?.status !== 'validation-failed';
    if (rowEligible) { eligible++; sourceClass.eligible++; }
    // A failed invocation can have a code instead of a result. Preflight,
    // duplicate references and skipped rows never invoke the chain.
    const rowAttempted = !!execution && !['validation-failed', 'duplicate', 'skipped'].includes(execution.status);
    if (rowAttempted) { attempted++; sourceClass.attempted++; }
    if (coverage.status === 'succeeded') sourceClass.completed++;
    terminal[coverage.status]++;
    const missingEvidence = [] as string[];
    if ('unavailable' in capture) missingEvidence.push('Retrieved source record and coordinates are unavailable.');
    else if (projection.state !== 'eligible') missingEvidence.push('A compatible projected geometry was not produced.');
    if (execution) {
      const gap = campaignOutputGap(execution.status);
      if (gap) missingEvidence.push(gap);
    }
    return { cid: coverage.cid, sourceSHA256: coverage.sourceSHA256, acquisition: projection.state,
      executionId: execution?.id ?? null, inputSHA256: coverage.inputSHA256,
      definitionSHA256: coverage.definitionSHA256, artifactSHA256: coverage.artifactSHA256,
      acquisitionReason: projection.reason, status: coverage.status, reason: coverage.reason,
      executionCode: execution?.code ?? execution?.result?.outputs[0]?.code ?? null,
      duplicateOf: execution?.duplicateOf ?? null, selected: coverage.selected, missingEvidence };
  });
  const methodAvailability = campaignMethodAvailability(evidence.manifest.methodBundleSHA256);
  const methodAvailable = methodAvailability === 'current-native';
  return { scope: 'retained-acquired-campaign' as const, stages: {
    requested: rows.length, acquired, normalized, eligible, attempted, completed: terminal.succeeded,
    converged: null, scientificallyQualified: 0
  }, sourceClasses: [sourceClass], checks: {
    method: { status: methodAvailable ? 'available' as const : 'unavailable-for-replay' as const,
      id: evidence.manifest.method, bundleSHA256: evidence.manifest.methodBundleSHA256, availability: methodAvailability },
    solver: { status: 'inapplicable' as const,
      reason: 'This chain computes a finite point-distance histogram; it does not solve an electronic-structure problem.' },
    model: { status: 'inapplicable' as const,
      reason: 'No molecular or material prediction model is invoked by this method.' },
    independentValidation: { status: 'unknown' as const,
      reason: 'The retained campaign has no independent reference comparison for its outputs.' }
  }, convergence: 'not-applicable-no-convergence-test' as const, terminal, rows,
    evidenceSHA256: evidence.evidenceSHA256 };
}

/** Inventory of the acquired authored evidence record, not the surrounding editable draft.
 * Portable inspection has already verified these bindings. Never export provider text. */
export function campaignDependencyText(evidence: CampaignEvidence, imported: boolean) {
  const report = acquiredCampaignReport(evidence), capture = evidence.manifest.acquisition;
  if (!report || !capture) return null;
  const availability = report.checks.method.availability;
  const included = 'included', reference = 'identity-only', absent = 'not-retained', omitted = 'omitted';
  const output = (result: CampaignEvidence['rows'][number]['result'], inCoverage: boolean) => {
    if (!result) return null;
    return {
      kind: result.executionKind, definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256,
      configurationInProject:included, configurationInCoverage:omitted,
      nodes: result.results.map((node, index) => {
        const name = result.definition.nodes.find(step => step.id === node.id)?.operator;
        const terminal = result.outputs.some(entry => entry.id === node.id);
        const method = name === 'pair-distance-histogram@1' ? 'first-party-pair-distance-histogram@1'
          : name === 'project-finite-points@1' ? 'explicit-index-projection@1' : 'unknown';
        return { position: index + 1, operator: name ?? 'unknown', method, state: node.status, terminal,
          operatorInputs:'included in retained definition', operatorBinary:'not bundled',
          artifactSHA256: node.artifact?.sha256 ?? null,
          project: node.artifact ? included : absent,
          coverage: node.artifact && inCoverage && terminal ? reference : omitted,
          projectReceipt: node.receipt == null ? absent : included, receiptSHA256: null };
      })
    };
  };
  const cases = report.rows.map((row,index) => {
    const record = capture.capture.records[index], study = capture.study.rows[index];
    const execution = evidence.rows.find(item => item.id === 'cid' + row.cid);
    const available = !('unavailable' in record);
    return {
      cid:row.cid, selected:row.selected, status:row.status, duplicateOf:row.duplicateOf,
      source:{ project:available ? included : absent, coverage:available ? reference : omitted,
        id:report.sourceClasses[0].id, dimension:available ? record.dimension : null,
        sha256:available ? record.sha256 : null, rightsNotice:available ? 'retained in project only' : 'unknown',
        redistribution:'unknown', unavailableOutcome:available ? null : included },
      study:output(study.result ?? undefined, false),
      projection:{ project:row.inputSHA256 ? included : absent, coverage:row.inputSHA256 ? reference : omitted,
        inputSHA256:row.inputSHA256, definitionSHA256:row.definitionSHA256 },
      campaign:output(execution?.result, true), artifactSHA256:row.artifactSHA256,
      missing:{ source:!available, studyResult:!study.result, input:!row.inputSHA256,
        definition:!row.definitionSHA256, output:!row.artifactSHA256 }
    };
  });
  return JSON.stringify({
    format:'acquired-campaign-dependencies@1', evidenceSHA256:evidence.evidenceSHA256,
    trust:imported ? 'imported-untrusted' : 'local-retained', requested:cases.length,
    project:'Full portable authored campaign evidence, excluding unrelated project records.',
    projectContent:'Native export embeds the manifest and the campaign evidence. Imported text is retained verbatim.',
    coverage:'Coverage-only JSON v1. Identity references omit the referenced bytes. This inventory is also read-only.',
    integrity:'SHA-256 digests bind retained representations. A missing digest is null. No dependency retrieval.',
    rights:'unknown; no licence or redistribution grant established for any item',
    dependencyDefaults:{ licence:'unknown', redistribution:'unknown', independentValidation:'unknown',
      absentDigest:null, incompleteRecords:'Retain failures in the requested population.',
      artifactDigest:'For a retained result, the digest identifies its artifact, not the complete session.' },
    independentValidation:'unknown', scientificallyQualified:0,
    export:{ project:'portable text for inspection', coverage:'inert fields only', importResumable:false,
      historicalRuntime:'not bundled', reopen:'Full project only; verified for integrity and still untrusted',
      portableExecution:'no automatic execution, resume or cache import',
      nativeComparison:imported && availability === 'current-native'
        ? 'explicit local study only after full manifest and installed method match' : 'unavailable for this record' },
    manifest:{ project:included, coverage:reference, sha256:evidence.manifestSHA256 },
    capture:{ project:included, coverage:reference, sha256:capture.captureSHA256 },
    study:{ project:included, coverage:reference, sha256:capture.studySHA256, selectedCID:capture.selection.cid,
      selectedArtifactSHA256:capture.selection.artifactSHA256, selectedOutputInCoverage:omitted },
    method:{ id:acquiredCampaignMethod, bundleSHA256:evidence.manifest.methodBundleSHA256, availability,
      project:reference, coverage:reference, implementation:'not bundled' },
    projection:{ id:acquiredProjectionMethod, bundleSHA256:capture.projectionBundleSHA256,
      project:reference, coverage:reference, implementation:'not bundled' },
    policy:{ project:included, coverage:omitted, duplicates:evidence.manifest.policy.duplicates,
      concurrency:evidence.manifest.policy.concurrency, minStartIntervalMs:evidence.manifest.policy.minStartIntervalMs,
      separateSHA256:null },
    context:{ execution:'native', hostVersion:'unknown', runtimeImageSHA256:null, toolBinarySHA256:null,
      packageLockSHA256:null, hostConfigurationSHA256:null, executionLogSHA256:null,
      runtimeImage:{project:absent,coverage:omitted}, approvals:{project:absent,coverage:omitted},
      toolBinary:{project:absent,coverage:omitted}, policyHashScope:'manifest',
      providerEntitlement:'unknown', scientificReference:'unknown', completeDependencyClosure:false,
      projectExecutionHandle:false, cachedValuesIncluded:false, rightsInCoverage:'unknown; source notices omitted',
      externallyRequired:'A compatible first-party workbench must be supplied separately to inspect a project.',
      notRecorded:['runner image and host version', 'operator binary pins', 'package licence grant',
        'per-execution prices and complete session history', 'installation and provider entitlement checks'],
      omittedHere:['raw capture, coordinates and URLs', 'provider text and project metadata',
        'configuration bodies, artifact values and execution receipts'] },
    cases
  }, null, 2);
}

/** A one-way projection of retained campaign evidence. No project parser or execution handle. */
export function campaignReviewText(evidence: CampaignEvidence, imported: boolean) {
  const report = acquiredCampaignReport(evidence), binding = evidence.manifest.acquisition;
  if (!report || !binding || evidence.manifest.method !== acquiredCampaignMethod ||
      binding.projectionMethod !== acquiredProjectionMethod) return null;
  // The source may supply arbitrary text even in a valid portable record.
  // Emit fixed reasons and opaque identity pins, never provider descriptions.
  const cases = report.rows.map(row => {
    const cid = row.cid;
    const reason = row.status === 'unavailable' ? (row.reason === 'CANCELLED' ? 'acquisition cancelled' : 'source unavailable')
      : row.status === 'ineligible' ? 'geometry projection rejected'
      : row.status === 'succeeded' ? null : row.status;
    const missing: string[] = [];
    if (!row.sourceSHA256) missing.push('source');
    if (!row.inputSHA256) missing.push('method input');
    if (!row.definitionSHA256) missing.push('definition');
    if (!row.artifactSHA256) missing.push('output artifact');
    return { cid, selected: row.selected, status: row.status, reason, duplicateOf: row.duplicateOf,
      sourceSHA256: row.sourceSHA256, inputSHA256: row.inputSHA256, definitionSHA256: row.definitionSHA256,
      artifactSHA256: row.artifactSHA256, missing };
  });
  return JSON.stringify({
    format: 'acquired-campaign-coverage-only@1',
    trust: imported ? 'imported-untrusted' : 'local-retained',
    resumable: false, independentValidation: 'unknown', scientificallyQualified: 0,
    rights: 'unknown; review the original records before redistribution',
    evidenceSHA256: report.evidenceSHA256, manifestSHA256: evidence.manifestSHA256,
    method: acquiredCampaignMethod, methodBundleSHA256: evidence.manifest.methodBundleSHA256,
    methodAvailability: report.checks.method.availability,
    projection: acquiredProjectionMethod, projectionBundleSHA256: binding.projectionBundleSHA256,
    captureSHA256: binding.captureSHA256, studySHA256: binding.studySHA256,
    sourceClass: report.sourceClasses[0].id, stages: report.stages, terminal: report.terminal, cases,
    omitted: ['project history and private fields', 'source payloads, provider messages, coordinates and URLs',
      'method definitions, receipts and output values', 'cache entries and execution handles',
      'provenance verification, redistribution permission and independent scientific qualification']
  }, null, 2);
}
