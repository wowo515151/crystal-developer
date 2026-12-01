"""One explicit Pchem first-fit proposal; local tests use synthetic labels only.

Primary-method verification: NIST JARVIS lists optB88-vdW formation energy/atom
in eV (https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-22533.html).
Ridge/scaling definitions checked against primary scikit-learn Ridge and
StandardScaler documentation. The reused first-party objective divides squared
error by total weight, so its lambda is not an unscaled sklearn alpha.
No dependency implementation is acquired or imported. Mean labels are our
declared source-snapshot target, not an assertion of experimental validity.
"""
from collections import Counter, defaultdict
from enum import Enum
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ROLES = ('training', 'selection', 'calibration', 'evaluation')
POLICY_SHA256 = '3449ca5449b46f549bbbdb286454d566387c6edff237b206227e68eadabe623c'


class PchemError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Pchem first-fit proposal rejected')


def reject(code):
    raise PchemError(code)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


PANELS = owned('cd_pchem_panels', 'model-pipeline/survey-formation-panels.py')
RIDGE = owned('cd_pchem_ridge', 'model-pipeline/ridge.py')
AUDIT, SURVEY = PANELS.AUDIT, PANELS.SURVEY
digest = PANELS.digest


def validate_policy(policy):
    if digest(policy) != POLICY_SHA256:
        reject('PCHEM_POLICY_MISMATCH')


def load_policy():
    raw = (ROOT / 'formation-pipeline/pchem-policy-v2.json').read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    result = json.loads(raw, object_pairs_hook=AUDIT._unique)
    validate_policy(result)
    return result


def dependencies(policy):
    validate_policy(policy)
    panel = PANELS.load_policy()
    source, ridge = PANELS.dependencies(panel)
    if (digest(source) != policy['sourcePolicySHA256'] or digest(panel) != policy['panelPolicySHA256']
            or digest(ridge) != policy['ridgePolicySHA256'] or digest(RIDGE.POLICY) != policy['ridgePolicySHA256']
            or policy['criteria'] != ridge['engineeringCriteria']
            or policy['featureGrid'] != ridge['featureGrid'] or policy['lambdaGrid'] != ridge['lambdaGrid']):
        reject('PCHEM_DEPENDENCY_MISMATCH')
    return source


def label(record, target):
    """Closed raw-label mapping; no numeric-string conversion or sign filtering."""
    if record.get('func') != target['method']:
        return 'incompatible', None
    field = target['field']
    if field not in record:
        return 'missing', None
    value = record[field]
    if value is None or isinstance(value, Enum) or type(value) is str and value.strip().lower() in ('na', 'nan', 'none', 'null', 'unknown'):
        return 'unknown', None
    if type(value) not in (int, float):
        return 'malformed', None
    if type(value) is int and abs(value) > RIDGE.B['absoluteNumericInput']:
        return 'malformed', None
    if not math.isfinite(value):
        return 'unknown', None
    if abs(value) > RIDGE.B['absoluteNumericInput']:
        return 'malformed', None
    return 'valid', float(value)


def collect(records, policy, *, expected_records=None):
    """Label-blind structural population and exact tickets; raw rows stay private."""
    source = dependencies(policy)
    base, elements = AUDIT.load_policy()
    prepared, raw, seen, rejected = [], {}, set(), Counter()
    count = outside = 0
    for record in records:
        count += 1
        if count > policy['bounds']['records']:
            reject('RECORD_BOUND')
        if (type(record) is not dict or type(record.get('jid')) is not str
                or not re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', record['jid']) or record['jid'] in seen):
            reject('SOURCE_MATERIAL_ID')
        seen.add(record['jid'])
        try:
            if record.get('func') != source['source']['functional']:
                reject('FUNCTIONAL_UNREVIEWED')
            item = AUDIT.prepare_record({key: record.get(key) for key in ('jid', 'spg_number', 'atoms')}, base, elements)
        except (PchemError, AUDIT.AuditError) as error:
            rejected[error.code] += 1
            continue
        chemistry = {element for element, _ in item['composition']}
        domain = source['domain']
        if (not domain['minimumElements'] <= len(chemistry) <= domain['maximumElements']
                or domain['requiredElement'] not in chemistry or not chemistry <= set(domain['elements'])):
            outside += 1
            continue
        prepared.append(item)
        raw[item['materialId']] = record
    if count != (source['source']['records'] if expected_records is None else expected_records):
        reject('PINNED_RECORD_COUNT_MISMATCH')
    if count != len(prepared) + outside + sum(rejected.values()):
        reject('SOURCE_POPULATION_CONSERVATION')
    if len(PANELS.composition_groups(prepared)) > policy['bounds']['compositions']:
        reject('COMPOSITION_BOUND')
    membership = PANELS.assign_membership(prepared, 'Pchem', source)
    audit = PANELS.check_membership(prepared, membership, 'Pchem', source)
    summary = {'sourceMaterials': count, 'structurallyRejectedMaterials': sum(rejected.values()),
        'rejections': dict(sorted(rejected.items())), 'outsideDomainMaterials': outside,
        'domainMaterials': len(prepared), 'domainCompositions': len(PANELS.composition_groups(prepared)),
        'membershipSHA256': digest(membership), 'audit': audit, 'auditSHA256': digest(audit),
        'actualPrototypeAudit': None, 'arbitraryEquivalenceAudit': None}
    return prepared, raw, membership, summary


def composition_reference(group, raw, policy):
    states, values = Counter(), []
    for item in sorted(group, key=lambda row: row['materialId']):
        state, value = label(raw[item['materialId']], policy['target'])
        states[state] += 1
        if state == 'valid':
            values.append(value)
    complete = states['valid'] == len(group)
    # At most 100000 bounded 1e100 values: the sum is bounded by 1e105.
    target = RIDGE.total(values) / len(values) if complete else None
    counts = dict(group[0]['composition'])
    vector = RIDGE.normalize_counts([counts.get(element, 0) for element in RIDGE.ELEMENTS])
    return {'counts': vector, 'chemistry': group[0]['keys']['chemistry'], 'sourceRecords': len(group),
        'sourceLabelStates': {key: states[key] for key in ('valid', 'missing', 'unknown', 'malformed', 'incompatible')},
        'target': target, 'complete': complete, 'id': group[0]['keys']['composition']}


def predict_rows(candidate, rows):
    return [{**row, 'prediction': RIDGE.predict(candidate, row['counts'])} for row in rows]


def ranking(rows, policy):
    n = len(rows)
    potential = n * (n - 1) // 2
    if potential > policy['bounds']['rankingPairs']:
        reject('RANKING_PAIR_BOUND')
    counts = Counter()
    for i, left in enumerate(rows):
        for right in rows[i + 1:]:
            if not left['complete'] or not right['complete']:
                counts['referenceUnavailable'] += 1
                continue
            delta = left['target'] - right['target']
            predicted = left['prediction']['status'] == right['prediction']['status'] == 'predicted'
            if abs(delta) < policy['criteria']['rankingMargin']:
                counts['belowMarginPredicted' if predicted else 'belowMarginAbstained'] += 1
            elif not predicted:
                counts['eligibleAbstained'] += 1
            else:
                difference = left['prediction']['value'] - right['prediction']['value']
                counts['eligibleTied' if difference == 0 else 'correct' if (difference > 0) == (delta > 0) else 'incorrect'] += 1
    keys = ('referenceUnavailable', 'belowMarginPredicted', 'belowMarginAbstained', 'eligibleAbstained', 'eligibleTied', 'correct', 'incorrect')
    if sum(counts.values()) != potential:
        reject('PAIR_CONSERVATION')
    eligible = counts['eligibleAbstained'] + counts['eligibleTied'] + counts['correct'] + counts['incorrect']
    scored = eligible - counts['eligibleAbstained']
    return {'potentialPairs': potential, **{key: counts[key] for key in keys}, 'eligibleReferencePairs': eligible,
        'scoredEligiblePairs': scored, 'accuracyIncludingAbstentions': counts['correct'] / eligible if eligible else None,
        'conditionalScoredAccuracy': counts['correct'] / scored if scored else None}


def metrics(rows, baseline, policy, half_width=None):
    potential = len(rows)
    referenced = [row for row in rows if row['complete']]
    predicted = [row for row in rows if row['prediction']['status'] == 'predicted']
    scored = [row for row in referenced if row['prediction']['status'] == 'predicted']
    errors = [abs(row['target'] - row['prediction']['value']) for row in scored]
    baseline_errors = [abs(row['target'] - baseline) for row in referenced]
    mean = lambda values: RIDGE.total(value / len(values) for value in values) if values else None
    unavailable = len(referenced) - len(scored)
    penalized = ((RIDGE.total(errors) + policy['criteria']['unavailablePenalty'] * unavailable) / len(referenced)) if referenced else None
    covered = sum(error <= half_width for error in errors) if half_width is not None else None
    labels = Counter()
    for row in rows:
        labels.update(row['sourceLabelStates'])
    return {'potentialCompositions': potential, 'sourceRecordObservations': sum(row['sourceRecords'] for row in rows),
        'sourceLabelStates': dict(labels), 'referenceComplete': len(referenced), 'referenceUnknown': potential - len(referenced),
        'predicted': len(predicted), 'abstained': potential - len(predicted), 'scored': len(scored),
        'abstentionReasons': dict(sorted(Counter(row['prediction']['reason'] for row in rows if row['prediction']['status'] != 'predicted').items())),
        'referenceAvailability': len(referenced) / potential if potential else None,
        'predictionAvailability': len(predicted) / potential if potential else None,
        'scoringAvailability': len(scored) / potential if potential else None,
        'mae': mean(errors), 'baselineMAE': mean(baseline_errors), 'penalizedMAE': penalized,
        'coveredCompositions': covered, 'observedCoverage': covered / len(scored) if covered is not None and scored else None,
        'ranking': ranking(rows, policy)}


def availability(observed, policy):
    return all(observed[key] is not None and observed[key] >= policy['criteria']['minimumAvailability']
               for key in ('referenceAvailability', 'predictionAvailability', 'scoringAvailability'))


def quantile_report(residuals, total_groups):
    m = len(residuals)
    rank = ((m + 1) * 9 + 9) // 10
    finite = m > 0 and rank <= m
    return {'potentialGroups': total_groups, 'usableGroups': m, 'rank': rank,
        'halfWidth': RIDGE.finite_sample_quantile(residuals, 1, 10)[0] if finite else None,
        'finiteRankAvailable': finite, 'nominalCoverage': 0.9,
        'interpretation': 'empirical-no-exchangeability-or-distribution-free-guarantee'}


def calibrate(rows):
    residuals, chemistry = [], defaultdict(list)
    for row in rows:
        usable = row['complete'] and row['prediction']['status'] == 'predicted'
        residual = abs(row['target'] - row['prediction']['value']) if usable else None
        chemistry[row['chemistry']].append(residual)
        if usable:
            residuals.append(residual)
    grouped = [max(values) for values in chemistry.values() if all(value is not None for value in values)]
    return {'composition': quantile_report(residuals, len(rows)), 'chemistry': quantile_report(grouped, len(chemistry))}


def engineering_checks(observed, interval, policy):
    c = policy['criteria']
    baseline, score = observed['baselineMAE'], observed['penalizedMAE']
    rank = observed['ranking']
    return {'availability': availability(observed, policy),
        'absoluteMAE': observed['mae'] is not None and observed['mae'] <= c['maximumMAE'],
        'baselineImprovement': baseline is not None and baseline > 0 and score is not None and score <= (1 - c['minimumRelativeImprovement']) * baseline,
        'intervalWidth': interval is not None and interval <= c['maximumIntervalHalfWidth'],
        'intervalCoverage': observed['observedCoverage'] is not None and observed['observedCoverage'] >= c['minimumIntervalCoverage'],
        'rankingPopulation': rank['eligibleReferencePairs'] >= c['minimumRankingPairs'],
        'rankingAccuracy': rank['accuracyIncludingAbstentions'] is not None and rank['accuracyIncludingAbstentions'] >= c['minimumRankingAccuracy']}


def sensitivity(rows, baseline, policy, half_width):
    groups = defaultdict(list)
    for row in rows:
        groups[row['chemistry']].append(row)
    per, leave = [], []
    # Opaque ordinal only: no chemistry identities or per-composition values in artifacts.
    for index, key in enumerate(sorted(groups)):
        per.append({'chemistryOrdinal': index, 'metrics': metrics(groups[key], baseline, policy, half_width)})
        retained = [row for row in rows if row['chemistry'] != key]
        leave.append({'omittedChemistryOrdinal': index, 'metrics': metrics(retained, baseline, policy, half_width)})
    return {'chemistries': len(groups), 'perChemistry': per, 'leaveOneEvaluationChemistryOut': leave,
        'refittedOrReselectedOrRecalibrated': False, 'coverageGuarantee': False}


def candidate_content(candidate):
    fit = candidate.fit
    return {'mode': candidate.mode, 'regularization': fit.regularization, 'means': fit.means,
        'scales': fit.scales, 'weights': fit.coefficients, 'intercept': fit.intercept,
        'baseline': fit.baseline, 'featureBounds': fit.feature_bounds}


class FirstFit:
    """Single-use stage sequencing; not a hostile-process anti-tampering boundary."""
    def __init__(self, prepared, raw, membership, summary, policy):
        self.policy, self.source = policy, dependencies(policy)
        PANELS.check_membership(prepared, membership, 'Pchem', self.source)
        if set(raw) != {row['materialId'] for row in prepared}:
            reject('RAW_MEMBERSHIP_JOIN')
        self.groups, self.raw = PANELS.composition_groups(prepared), raw
        lookup = {row['materialId']: row['role'] for row in membership}
        self.roles = {key: lookup[group[0]['materialId']] for key, group in self.groups.items()}
        self.state, self.consumed, self.summary = 'ready', set(), summary
        self.selected_fit_hash = None
        self.report = {'schema': 2, 'procedureId': policy['procedureId'], 'profile': policy['profile'],
            'policySHA256': digest(policy), 'criteriaSHA256': digest(policy['criteria']), 'targetMappingSHA256': digest(policy['target']),
            'groupDefinitionsSHA256': digest({'sourceGrouping': AUDIT.load_policy()[0]['grouping'], 'panelAssignment': PANELS.load_policy()['assignment']}),
            'sourceSHA256': self.source['source']['archiveSHA256'], 'population': summary, 'stages': {},
            'scientificAdmission': False, 'nativeAdmission': False, 'browserEquivalence': 'not-observed',
            'actualPrototypeAudit': None, 'arbitraryEquivalenceAudit': None}
        for role in ROLES:
            selected = [group for key, group in self.groups.items() if self.roles[key] == role]
            self.report['stages'][role] = {'state': 'unattempted', 'potentialCompositions': len(selected),
                'potentialSourceRecords': sum(map(len, selected)), 'chemistries': len({g[0]['keys']['chemistry'] for g in selected})}

    def stage(self, role):
        if role in self.consumed:
            reject('STAGE_ALREADY_CONSUMED')
        if len(self.consumed) >= len(ROLES) or role != ROLES[len(self.consumed)]:
            reject('STAGE_ORDER')
        if role in ('calibration', 'evaluation') and self.selected_fit_hash is None:
            reject('SELECTION_NOT_FROZEN')
        self.consumed.add(role)
        result = [composition_reference(group, self.raw, self.policy) for key, group in sorted(self.groups.items()) if self.roles[key] == role]
        self.report['stages'][role]['state'] = 'labels-consumed-once'
        labels = Counter()
        for row in result:
            labels.update(row['sourceLabelStates'])
        self.report['stages'][role].update(referenceComplete=sum(row['complete'] for row in result),
            referenceUnknown=sum(not row['complete'] for row in result), sourceLabelStates=dict(labels))
        return result

    def run(self):
        if self.state != 'ready':
            reject('FIRST_FIT_ALREADY_CONSUMED')
        self.state = 'consumed'
        training, selection = self.stage('training'), self.stage('selection')
        complete = [RIDGE.Row(row['id'], row['counts'], row['target']) for row in training if row['complete']]
        if not complete or not selection:
            self.report['state'] = 'no-nonempty-fit-and-selection'
            return self.report, None
        choices, candidates = [], []
        for mode in self.policy['featureGrid']:
            for lam in self.policy['lambdaGrid']:
                entry = {'gridOrdinal': len(candidates), 'mode': mode, 'lambda': lam}
                candidates.append(entry)
                try:
                    candidate = RIDGE.fit_candidate(tuple(complete), mode, lam)
                except RIDGE.RidgeError as error:
                    entry.update(state='numerical-fit-failed', code=error.code)
                    continue
                observed = metrics(predict_rows(candidate, selection), candidate.fit.baseline, self.policy)
                entry.update(state='selection-evaluated-once', metrics=observed, fitSHA256=digest(candidate_content(candidate)))
                if availability(observed, self.policy) and len(complete) / len(training) >= self.policy['criteria']['minimumAvailability']:
                    choices.append((observed['penalizedMAE'], entry['gridOrdinal'], candidate))
        self.report['selectionGrid'] = candidates
        self.report['trainingReferenceComplete'] = len(complete)
        self.report['trainingReferenceUnknown'] = len(training) - len(complete)
        if not choices:
            self.report['state'] = 'no-selection-candidate-with-full-population-availability'
            return self.report, None
        _, ordinal, candidate = min(choices, key=lambda item: (item[0], item[1]))
        fit_hash = digest(candidate_content(candidate))
        self.report['selectionDecision'] = {'gridOrdinal': ordinal, 'fitSHA256': fit_hash,
            'tieRule': 'fixed-grid-order', 'refit': False}
        self.selected_fit_hash = fit_hash
        calibration = predict_rows(candidate, self.stage('calibration'))
        intervals = calibrate(calibration)
        self.report['calibration'] = intervals
        cal_metrics = metrics(calibration, candidate.fit.baseline, self.policy)
        self.report['stages']['calibration']['metrics'] = cal_metrics
        interval = intervals['composition']['halfWidth']
        # Even an unavailable calibration rank cannot hide final full-population failures.
        evaluation = predict_rows(candidate, self.stage('evaluation'))
        observed = metrics(evaluation, candidate.fit.baseline, self.policy, interval)
        self.report['stages']['evaluation']['metrics'] = observed
        checks = engineering_checks(observed, interval, self.policy)
        checks['calibrationAvailability'] = availability(cal_metrics, self.policy)
        checks['finiteCalibrationRank'] = intervals['composition']['finiteRankAvailable']
        self.report['engineeringChecks'] = checks
        self.report['failedCriteria'] = [key for key, passed in checks.items() if not passed]
        self.report['state'] = 'proposal-engineering-checks-passed' if all(checks.values()) else 'proposal-engineering-checks-failed'
        self.report['evaluationSensitivity'] = sensitivity(evaluation, candidate.fit.baseline, self.policy, interval)
        if digest(candidate_content(candidate)) != fit_hash:
            reject('FIT_CHANGED_AFTER_SELECTION')
        # Explicit proposal only: not native JS canonical hashes, pins or a ValidationReceipt.
        proposal = {'schema': 2, 'kind': 'data-only-pchem-coefficient-proposal', 'procedureId': self.policy['procedureId'],
            'policySHA256': digest(self.policy), 'fitSHA256': fit_hash, 'target': self.policy['target'],
            'fit': candidate_content(candidate), 'elementOrder': list(RIDGE.ELEMENTS),
            'identityIndicators': [[int(a == b) for b in RIDGE.ELEMENTS] for a in RIDGE.ELEMENTS],
            'featureSemantics': 'element_mean-fractions-optionally-element_max-presence-in-elementOrder',
            'nativeFeatureSHA256': None, 'nativeTableSHA256': None, 'nativeCoefficients': None,
            'hashConvention': 'python-policy-canonical-only-native-export-and-canonical-hashes-pending',
            'nativeAdmission': False, 'scientificAdmission': False, 'weightsRightsReview': 'pending',
            'interval': intervals, 'failedCriteria': self.report['failedCriteria']}
        if len(AUDIT.canonical(proposal).encode()) > self.policy['bounds']['proposalBytes']:
            reject('PROPOSAL_BOUND')
        self.report['proposalSHA256'] = digest(proposal)
        return self.report, proposal


def main():
    report = {'schema': 2, 'task': 'one-pchem-first-fit-v2-data-only-proposal', 'state': 'running',
        'sourceRepository': os.environ.get('GITHUB_REPOSITORY'), 'sourceCommit': os.environ.get('GITHUB_SHA'),
        'sourceRef': os.environ.get('GITHUB_REF'), 'workflowRunId': os.environ.get('GITHUB_RUN_ID'),
        'workflowRunAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'),
        'limitations': ['One fixed source/policy/seed/procedure; no retry, fallback, native or scientific admission.',
            'Labels are source-static formation-energy composition means over all source polymorph records, not phase-specific or experimental truth.',
            'Unknown labels, unsupported predictions and every potential pair retain their full population denominators.',
            'Six chemistry calibration groups cannot give a finite 90-percent rank-seven interval; composition intervals have no chemistry-shift coverage guarantee.',
            'Family overlap is diagnosed; verified prototypes and arbitrary equivalence remain unresolved.',
            'Per-chemistry and leave-one-evaluation-chemistry summaries reuse frozen predictions, without selection or fitting.',
            'Coefficient/table proposals contain numeric data only and have no native manifest, approval pins or admitted receipt.']}
    controller, temporary, proposal, code, phase = None, None, None, 1, 'owned-policy'
    try:
        if len(sys.argv) != 1:
            reject('NO_COMMAND_LINE_OVERRIDES')
        policy = load_policy()
        source = dependencies(policy)
        controller = owned('cd_pchem_source_controller', 'data-pipeline/pipeline.py')
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=AUDIT._unique)
        SURVEY.validate_pins(source, pins)
        phase = 'hosted-environment'
        controller.assert_hosted(pins)
        if os.environ.get('GITHUB_RUN_ATTEMPT') != '1':
            reject('ONE_FIRST_FIT_ATTEMPT_REQUIRED')
        controller.source_identity(pins['source'])
        report['python'] = pins['python']
        phase = 'publisher-metadata'
        report['publisherMetadata'] = controller.verify_metadata(pins['source'], pins['bounds'])
        with tempfile.TemporaryDirectory(prefix='cd-pchem-first-fit-') as temporary:
            archive_path = Path(temporary) / 'numeric.zip'
            phase = 'acquisition'
            report['acquisition'] = controller.acquire(pins['source'], archive_path)
            report['retrievedAt'] = controller.utc()
            with zipfile.ZipFile(archive_path) as archive:
                entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
                with archive.open(entry) as body:
                    phase = 'label-blind-population'
                    prepared, raw, membership, summary = collect(controller.normalization.iter_records(body, pins['bounds']), policy)
            phase = 'one-fixed-first-fit'
            result, proposal = FirstFit(prepared, raw, membership, summary, policy).run()
            report['result'] = result
        if Path(temporary).exists():
            reject('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'], code = ('succeeded-data-only-proposal' if proposal is not None else 'completed-no-proposal'), 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = ({'stage': phase, 'code': error.code}
            if isinstance(error, (PchemError, PANELS.PanelError, SURVEY.SurveyError, AUDIT.AuditError, RIDGE.RidgeError))
            else controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'})
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
    files = ['formation-pipeline/pchem-policy-v2.json', 'formation-pipeline/pchem-first-fit.py',
        'tests/formation/test_pchem_first_fit.py', 'docs/pchem-first-fit.md', '.github/workflows/pchem-first-fit.yml',
        'model-pipeline/ridge.py', 'model-pipeline/formation-training-policy.json', 'model-pipeline/formation-panel-policy.json',
        'model-pipeline/survey-formation-panels.py', 'model-pipeline/formation-survey-policy.json', 'model-pipeline/survey-formation.py',
        'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json', 'packages/contracts/schemas/v1/Element.schema.json',
        'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in files}
    destination = ROOT / 'pchem-first-fit-evidence'
    destination.mkdir(parents=True, exist_ok=True)
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > load_policy()['bounds']['metadataBytes']:
        reject('METADATA_REPORT_BOUND')
    (destination / 'report.json').write_text(text, encoding='utf-8')
    if proposal is not None:
        # Match the same immutable hosted run identity as report.json. This is a
        # numeric-data envelope, never executable source or native authority.
        envelope = {key: report[key] for key in ('sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt')}
        envelope.update(schema=2, kind='pchem-first-fit-data-only-proposal-envelope', state='unadopted-data-only-proposal',
                        proposalSHA256=digest(proposal), proposal=proposal)
        proposal_text = json.dumps(envelope, indent=2, allow_nan=False) + '\n'
        if len(proposal_text.encode()) > policy['bounds']['proposalBytes']:
            reject('PROPOSAL_ENVELOPE_BOUND')
        (destination / 'proposal.json').write_text(proposal_text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
