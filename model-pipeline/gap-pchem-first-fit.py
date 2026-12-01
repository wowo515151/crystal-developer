"""One static source bandgap scalar target; local execution uses synthetic tests.

Uses the existing reviewed normalizer mapping, not a new physical gap definition.
The reused RBF/ridge equations and residual ranks retain their primary-reference
verification in their owning modules. No source gap, geometry or old label is a
feature. Gap type, temperature transfer and fine absorber qualification are unknown.
"""
from collections import Counter, defaultdict
from copy import deepcopy
from enum import Enum
from fractions import Fraction
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ROLES = ('training', 'selection', 'calibration', 'evaluation')
POLICY_SHA256 = '89ecde094394a91d7fbce904da0544401a82496842eda9cb88305215de905994'
FILES = ['model-pipeline/gap-pchem-policy.json', 'model-pipeline/gap-pchem-first-fit.py',
         'tests/model-training/test_gap_pchem.py', 'docs/gap-pchem.md', '.github/workflows/gap-pchem.yml']


class GapError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Static bandgap scalar procedure rejected')


def reject(code):
    raise GapError(code)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


VOLUME = owned('cd_gap_existing_population_helpers', 'model-pipeline/fit-volume-pchem.py')
COMMON, DESCRIPTORS, RBF = VOLUME.COMMON, VOLUME.DESCRIPTORS, VOLUME.RBF
PANELS, AUDIT, SURVEY = COMMON.PANELS, COMMON.AUDIT, COMMON.SURVEY
digest, numeric_coefficients = COMMON.digest, VOLUME.numeric_coefficients


def load_policy():
    raw = (ROOT / FILES[0]).read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    value = json.loads(raw, object_pairs_hook=AUDIT._unique)
    validate_policy(value)
    return value


def validate_policy(policy):
    if digest(policy) != POLICY_SHA256:
        reject('GAP_POLICY_MISMATCH')


def dependencies(policy):
    validate_policy(policy)
    prior = VOLUME.load_policy()
    source = VOLUME.dependencies(prior)
    if (any(policy[key] != prior[key] for key in ('sourcePolicySHA256', 'panelPolicySHA256',
            'structuralCollectorPolicySHA256', 'features'))
            or any(policy['population'][key] != prior['population'][key]
                   for key in prior['population'] if key != 'priorExposure')):
        reject('FROZEN_PROCEDURE_DEPENDENCY_MISMATCH')
    pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=AUDIT._unique)
    SURVEY.validate_pins(source, pins)
    mapping = {'field': policy['target']['field'], 'method': policy['target']['methodId'],
               **{key: policy['target'][key] for key in ('propertyId', 'unit', 'basis')}}
    if (digest(pins['mapping']) != policy['normalizerMappingSHA256']
            or pins['mapping']['state'] != 'reviewed-hosted-fields'
            or pins['mapping']['propertyMappings'].count(mapping) != 1):
        reject('REVIEWED_NORMALIZER_MAPPING_MISMATCH')
    return source


def collect(records, policy, *, expected_records=None):
    """Unchanged structural tickets; retain only the one new raw target column.

    No target value/availability is inspected to choose membership. Raw nonfinite
    parser markers stay private until their own role is consumed.
    """
    dependencies(policy)
    def projected():
        for row in records:
            if type(row) is not dict:
                reject('SOURCE_RECORD_SHAPE')
            kept = {key: row.get(key) for key in ('jid', 'func', 'spg_number', 'atoms')}
            if policy['target']['field'] in row:
                kept[policy['target']['field']] = row[policy['target']['field']]
            yield kept
    return COMMON.collect(projected(), COMMON.load_policy(), expected_records=expected_records)


def source_gap(record, policy):
    """Same numeric/missing/sign semantics as reviewed normalizer; zero is valid.

    Finite nonnegative references above the prediction support remain references.
    The bounded exact rational is only used for averaging, never for clipping.
    """
    if record.get('func') != policy['target']['method']:
        return 'incompatible', None, 'SOURCE_METHOD_MISMATCH'
    field = policy['target']['field']
    if field not in record:
        return 'missing', None, 'SOURCE_GAP_MISSING'
    value = record[field]
    if value is None or isinstance(value, Enum) or type(value) is str and value == 'na':
        return 'unknown', None, 'SOURCE_GAP_UNKNOWN'
    if type(value) not in (int, float):
        return 'malformed', None, 'SOURCE_GAP_NUMBER_TYPE'
    try:
        finite = math.isfinite(value)
    except OverflowError:
        return 'malformed', None, 'SOURCE_GAP_BINARY64_RANGE'
    if not finite:
        return 'unknown', None, 'SOURCE_GAP_NONFINITE'
    if value < 0:
        return 'malformed', None, 'SOURCE_GAP_NEGATIVE'
    exact = Fraction(value)
    if max(exact.numerator.bit_length(), exact.denominator.bit_length()) > policy['bounds']['rationalBits']:
        return 'unknown', None, 'SOURCE_GAP_RATIONAL_WORK_BOUND'
    return 'valid', exact, None


def composition_reference(group, raw, policy):
    if not 1 <= len(group) <= policy['bounds']['records']:
        reject('COMPOSITION_GROUP_BOUND')
    if any(row['composition'] != group[0]['composition'] or row['keys']['composition'] != group[0]['keys']['composition'] for row in group):
        reject('COMPOSITION_GROUP_INCONSISTENT')
    states, reasons, total, above, source_values = Counter(), Counter(), Fraction(0), 0, []
    for item in sorted(group, key=lambda row: row['materialId']):
        state, exact, reason = source_gap(raw[item['materialId']], policy)
        states[state] += 1
        if reason:
            reasons[reason] += 1
        if exact is not None:
            total += exact
            source_values.append(float(exact))
            above += exact > policy['model']['outputBounds'][1]
            if max(total.numerator.bit_length(), total.denominator.bit_length()) > policy['bounds']['rationalBits']:
                reject('COMPOSITION_RATIONAL_WORK_BOUND')
    complete = states['valid'] == len(group)
    exact_mean = total / len(group) if complete else None
    target = float(exact_mean) if complete else None
    reference_reason = None if complete else 'INCOMPLETE_COMPOSITION_SOURCE_REFERENCE'
    if complete and exact_mean > 0 and target == 0:
        complete, target, reference_reason = False, None, 'POSITIVE_REFERENCE_BINARY64_UNDERFLOW'
    feature_reason, vector = None, None
    try:
        vector = DESCRIPTORS.descriptors({'basis': 'atom-count-ratio', 'basisStatus': 'exact',
            'elements': [{'element': name, 'amount': str(amount)} for name, amount in group[0]['composition']]})
    except DESCRIPTORS.DescriptorError as error:
        feature_reason = error.code
    return {'id': group[0]['keys']['composition'], 'chemistry': group[0]['keys']['chemistry'],
        'sourceRecords': len(group), 'sourceLabelStates': {key: states[key] for key in ('valid', 'missing', 'unknown', 'malformed', 'incompatible')},
        'sourceTargetReasons': dict(sorted(reasons.items())), 'sourceReferencesAbovePredictionSupport': above,
        'sourceReferenceRange': {'minimum': min(source_values) if source_values else None,
                                 'maximum': max(source_values) if source_values else None},
        'complete': complete, 'target': target, 'referenceReason': reference_reason,
        'vector': vector, 'featureReason': feature_reason}


def predict_rows(model, rows):
    result = []
    for row in rows:
        if row['vector'] is None:
            predicted = {'status': 'abstained', 'reason': 'DESCRIPTOR_UNAVAILABLE'}
        else:
            value = RBF.evaluate(model, row['vector'])
            predicted = ({'status': 'predicted', 'value': value['value']} if value['status'] == 'evaluated'
                         else {'status': 'abstained', 'reason': value['reason']})
        result.append({**row, 'prediction': predicted})
    return result


def metrics(rows, baseline, policy, half_width=None):
    """Common denominators with overflow-safe means for finite reference extremes.

    The formation helper sums errors before dividing its penalized score. Dividing
    each nonnegative error first preserves finite means even for a 1e308 reference.
    """
    referenced = [row for row in rows if row['complete']]
    predicted = [row for row in rows if row['prediction']['status'] == 'predicted']
    scored = [row for row in referenced if row['prediction']['status'] == 'predicted']
    errors = [abs(row['target'] - row['prediction']['value']) for row in scored]
    mean = lambda values: math.fsum(value / len(values) for value in values) if values else None
    penalized = mean(errors + [policy['criteria']['unavailablePenalty']] * (len(referenced) - len(scored)))
    covered = sum(error <= half_width for error in errors) if half_width is not None else None
    labels = Counter()
    for row in rows:
        labels.update(row['sourceLabelStates'])
    potential = len(rows)
    return {'potentialCompositions': potential, 'sourceRecordObservations': sum(row['sourceRecords'] for row in rows),
        'sourceLabelStates': dict(labels), 'referenceComplete': len(referenced), 'referenceUnknown': potential - len(referenced),
        'predicted': len(predicted), 'abstained': potential - len(predicted), 'scored': len(scored),
        'abstentionReasons': dict(sorted(Counter(row['prediction']['reason'] for row in rows if row['prediction']['status'] != 'predicted').items())),
        'referenceAvailability': len(referenced) / potential if potential else None,
        'predictionAvailability': len(predicted) / potential if potential else None,
        'scoringAvailability': len(scored) / potential if potential else None,
        'mae': mean(errors), 'baselineMAE': mean([abs(row['target'] - baseline) for row in referenced]),
        'penalizedMAE': penalized, 'coveredCompositions': covered,
        'observedCoverage': covered / len(scored) if covered is not None and scored else None,
        'ranking': COMMON.ranking(rows, policy)}


def sensitivity(rows, baseline, policy, half_width):
    groups = defaultdict(list)
    for row in rows:
        groups[row['chemistry']].append(row)
    return {'chemistries': len(groups), 'perChemistry': [
        {'chemistryOrdinal': index, 'metrics': metrics(group, baseline, policy, half_width)}
        for index, (_, group) in enumerate(sorted(groups.items()))],
        'leaveOneEvaluationChemistryOut': [{'omittedChemistryOrdinal': index,
            'metrics': metrics([row for row in rows if row['chemistry'] != key], baseline, policy, half_width)}
            for index, key in enumerate(sorted(groups))], 'refittedOrReselectedOrRecalibrated': False, 'coverageGuarantee': False}


def select_model(training, selection, policy):
    candidates, choices = [], []
    for width in policy['model']['widthGrid']:
        for lam in policy['model']['lambdaGrid']:
            ordinal = len(candidates)
            if ordinal >= policy['bounds']['fitCandidates']:
                reject('FIT_GRID_BOUND')
            entry = {'gridOrdinal': ordinal, 'width': width, 'ridge': lam}
            candidates.append(entry)
            try:
                model = RBF.fit(training, width=width, regularization=lam, requested_landmarks=16,
                                output_bounds=tuple(policy['model']['outputBounds']))
                observed = metrics(predict_rows(model, selection), model['training']['baseline'], policy)
                entry.update(state='selection-evaluated-once', metrics=observed, fitSHA256=digest(numeric_coefficients(model)))
                if COMMON.availability(observed, policy):
                    choices.append((observed['penalizedMAE'], ordinal, model))
            except (RBF.RbfError, RBF.RIDGE.RidgeError) as error:
                entry.update(state='numerical-fit-failed', code=error.code)
    return candidates, choices


class GapFirstFit:
    """Single-use stage sequencing, with exact prior cohort admission unchanged."""
    def __init__(self, prepared, raw, membership, summary, policy):
        source = dependencies(policy)
        population, audit = VOLUME.population_binding(prepared, membership, summary, VOLUME.load_policy())
        if set(raw) != {row['materialId'] for row in prepared}:
            reject('RAW_MEMBERSHIP_JOIN')
        self.raw, self.groups, self.policy = deepcopy(raw), PANELS.composition_groups(deepcopy(prepared)), deepcopy(policy)
        lookup = {row['materialId']: row['role'] for row in membership}
        self.roles = {key: lookup[group[0]['materialId']] for key, group in self.groups.items()}
        self.consumed, self.state, self.selected_fit_hash = set(), 'ready', None
        self.report = {'schema': 1, 'procedureId': policy['procedureId'], 'policySHA256': digest(policy),
            'criteriaSHA256': digest(policy['criteria']), 'targetMappingSHA256': digest(policy['target']),
            'normalizerMappingSHA256': policy['normalizerMappingSHA256'], 'descriptorProfileSHA256': DESCRIPTORS.PROFILE_SHA256,
            'sourceSHA256': source['source']['archiveSHA256'], 'population': population, 'sourcePopulation': summary,
            'implementedKeyOverlaps': audit, 'target': policy['target'], 'priorExposure': policy['population']['priorExposure'],
            'actualPrototypeAudit': None, 'arbitraryEquivalenceAudit': None, 'nativeAdmission': False,
            'scientificAdmission': False, 'fineAbsorberQualification': 'unknown', 'browserEquivalence': 'not-observed',
            'stages': {role: {'state': 'unattempted', 'potentialCompositions': sum(value == role for value in self.roles.values()),
                'potentialSourceRecords': sum(len(group) for key, group in self.groups.items() if self.roles[key] == role)} for role in ROLES}}

    def stage(self, role):
        if role in self.consumed or len(self.consumed) >= 4:
            reject('STAGE_ALREADY_CONSUMED')
        if role != ROLES[len(self.consumed)]:
            reject('STAGE_ORDER')
        if role in ('calibration', 'evaluation') and self.selected_fit_hash is None:
            reject('SELECTION_NOT_FROZEN')
        self.consumed.add(role)
        rows = [composition_reference(group, self.raw, self.policy) for key, group in sorted(self.groups.items()) if self.roles[key] == role]
        reasons, source_reasons = Counter(), Counter()
        for row in rows:
            if row['referenceReason']:
                reasons[row['referenceReason']] += 1
            source_reasons.update(row['sourceTargetReasons'])
        complete = [row['target'] for row in rows if row['complete']]
        source_minima = [row['sourceReferenceRange']['minimum'] for row in rows if row['sourceReferenceRange']['minimum'] is not None]
        source_maxima = [row['sourceReferenceRange']['maximum'] for row in rows if row['sourceReferenceRange']['maximum'] is not None]
        self.report['stages'][role].update(state='source-target-consumed-once', referenceComplete=len(complete),
            referenceUnknown=len(rows) - len(complete), referenceUnknownReasons=dict(sorted(reasons.items())),
            sourceTargetReasons=dict(sorted(source_reasons.items())), referenceRange={'minimum': min(complete) if complete else None,
            'maximum': max(complete) if complete else None},
            sourceReferenceRange={'minimum': min(source_minima) if source_minima else None,
                                  'maximum': max(source_maxima) if source_maxima else None},
            sourceReferencesAbovePredictionSupport=sum(row['sourceReferencesAbovePredictionSupport'] for row in rows),
            completeCompositionsAbovePredictionSupport=sum(value > self.policy['model']['outputBounds'][1] for value in complete))
        return rows

    def run(self):
        if self.state != 'ready' or self.consumed:
            reject('PROCEDURE_ALREADY_CONSUMED')
        self.state = 'consumed'
        training, selection = self.stage('training'), self.stage('selection')
        fit_rows = [{'vector': row['vector'], 'target': row['target'], 'weight': 1.0}
                    for row in training if row['complete'] and row['vector'] is not None]
        self.report.update(trainingUsable=len(fit_rows), trainingUnknownOrFeatureUnavailable=len(training) - len(fit_rows))
        if not training or not selection or len(fit_rows) / len(training) < self.policy['criteria']['minimumAvailability']:
            self.report['state'] = 'no-fit-training-or-selection-population-unavailable'
            return self.report, None
        candidates, choices = select_model(fit_rows, selection, self.policy)
        self.report['selectionGrid'] = candidates
        if not choices:
            self.report['state'] = 'no-selection-candidate-with-full-population-availability'
            return self.report, None
        _, ordinal, model = min(choices, key=lambda row: (row[0], row[1]))
        self.selected_fit_hash = digest(numeric_coefficients(model))
        self.report['selectionDecision'] = {'gridOrdinal': ordinal, 'fitSHA256': self.selected_fit_hash, 'refit': False,
                                          'tieRule': 'fixed-width-then-ridge-grid-order'}
        calibration = predict_rows(model, self.stage('calibration'))
        intervals = COMMON.calibrate(calibration)
        cal_metrics = metrics(calibration, model['training']['baseline'], self.policy)
        self.report['calibration'] = intervals
        self.report['stages']['calibration']['metrics'] = cal_metrics
        half_width = intervals['composition']['halfWidth']
        evaluation = predict_rows(model, self.stage('evaluation'))
        observed = metrics(evaluation, model['training']['baseline'], self.policy, half_width)
        self.report['stages']['evaluation']['metrics'] = observed
        checks = COMMON.engineering_checks(observed, half_width, self.policy)
        checks.update(calibrationAvailability=COMMON.availability(cal_metrics, self.policy),
                      finiteCalibrationRank=intervals['composition']['finiteRankAvailable'])
        self.report['engineeringChecks'] = checks
        self.report['failedCriteria'] = [key for key, passed in checks.items() if not passed]
        self.report['state'] = 'gap-proposal-engineering-checks-passed' if all(checks.values()) else 'gap-proposal-engineering-checks-failed'
        self.report['evaluationSensitivity'] = sensitivity(evaluation, model['training']['baseline'], self.policy, half_width)
        if digest(numeric_coefficients(model)) != self.selected_fit_hash:
            reject('FIT_CHANGED_AFTER_SELECTION')
        proposal = {'schema': 1, 'kind': 'data-only-source-static-bandgap-scalar-coefficient-proposal',
            **{key: self.report[key] for key in ('procedureId', 'policySHA256', 'target', 'priorExposure')},
            'fitSHA256': self.selected_fit_hash, 'descriptorProfileSHA256': DESCRIPTORS.PROFILE_SHA256,
            'featureNames': list(DESCRIPTORS.FEATURES), 'numericCoefficients': numeric_coefficients(model),
            'interval': intervals, 'failedCriteria': self.report['failedCriteria'], 'nativeFeatureSHA256': None,
            'nativeCoefficientSHA256': None, 'nativeAdmission': False, 'scientificAdmission': False,
            'fineAbsorberQualification': 'unknown', 'weightsRightsReview': 'pending', 'browserEquivalence': 'not-observed',
            'hashConvention': 'python-policy-canonical-data-proposal-only-no-native-manifest-or-validation-receipt'}
        self.report['proposalSHA256'] = digest(proposal)
        return self.report, proposal


def proposal_envelope(report, proposal, policy):
    value = {key: report[key] for key in ('sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt')}
    value.update(schema=1, state='unadopted-data-only-static-gap-proposal', kind='gap-pchem-data-only-proposal-envelope',
                 proposalSHA256=digest(proposal), proposal=proposal)
    text = json.dumps(value, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > policy['bounds']['proposalBytes']:
        reject('PROPOSAL_ENVELOPE_BOUND')
    return text


def main():
    report = {'schema': 1, 'task': 'gap-pchem-one-new-target-data-only-proposal', 'state': 'running',
        **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'),
            ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]},
        'scientificAdmission': False, 'nativeAdmission': False, 'fineAbsorberQualification': 'unknown',
        'limitations': ['Coarse static source scalar screening/ranking only; fundamental/direct/optical type remains unresolved.',
            'Previous formation and volume failures remain failures; this is one new target and no retry/fallback is allowed.',
            'Prior source geometry/panels and old labels were exposed; this is not a fresh unseen population.',
            'Composition means cannot distinguish phase, specimen, temperature, pressure or generated geometry.',
            'No direct-allowed gap, temperature transfer, SLME, fine absorber qualification or achieved PV is supplied.',
            'Empirical intervals have no chemistry-shift coverage guarantee; prototype/equivalence audits remain unknown.']}
    controller, temporary, proposal, phase, code = None, None, None, 'owned-policy', 1
    try:
        if len(sys.argv) != 1:
            reject('NO_COMMAND_LINE_OVERRIDES')
        policy = load_policy()
        source = dependencies(policy)
        controller = owned('cd_gap_fixed_source_guard', 'data-pipeline/pipeline.py')
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=AUDIT._unique)
        SURVEY.validate_pins(source, pins)
        phase = 'hosted-environment'
        controller.assert_hosted(pins)
        if os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true' or os.environ.get('GITHUB_RUN_ATTEMPT') != '1':
            reject('ONE_AUTHORIZED_FIRST_ATTEMPT_REQUIRED')
        controller.source_identity(pins['source'])
        report['python'] = pins['python']
        phase = 'publisher-metadata'
        report['publisherMetadata'] = controller.verify_metadata(pins['source'], pins['bounds'])
        with tempfile.TemporaryDirectory(prefix='cd-gap-pchem-') as temporary:
            archive_path = Path(temporary) / 'numeric.zip'
            phase = 'exact-source-acquisition'
            report['acquisition'] = controller.acquire(pins['source'], archive_path)
            report['retrievedAt'] = controller.utc()
            with zipfile.ZipFile(archive_path) as archive:
                entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
                with archive.open(entry) as body:
                    phase = 'frozen-structural-population-no-old-labels'
                    prepared, raw, membership, summary = collect(controller.normalization.iter_records(body, pins['bounds']), policy)
            phase = 'one-new-target-fixed-procedure'
            report['result'], proposal = GapFirstFit(prepared, raw, membership, summary, policy).run()
        if Path(temporary).exists():
            reject('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'], code = ('succeeded-data-only-gap-proposal' if proposal is not None else 'completed-no-gap-proposal'), 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = ({'stage': phase, 'code': error.code}
            if isinstance(error, (GapError, VOLUME.VolumeError, COMMON.PchemError, PANELS.PanelError, SURVEY.SurveyError,
                                  AUDIT.AuditError, DESCRIPTORS.DescriptorError, RBF.RbfError, RBF.RIDGE.RidgeError))
            else controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'})
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
    dependencies_ = ['model-pipeline/fit-volume-pchem.py', 'model-pipeline/volume-pchem-policy.json',
        'formation-pipeline/pchem-first-fit.py', 'formation-pipeline/pchem-policy-v2.json',
        'model-pipeline/composition-descriptors.py', 'model-pipeline/rbf.py', 'model-pipeline/ridge.py',
        'model-pipeline/formation-training-policy.json', 'model-pipeline/formation-panel-policy.json',
        'model-pipeline/survey-formation-panels.py', 'model-pipeline/formation-survey-policy.json',
        'model-pipeline/survey-formation.py', 'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json',
        'packages/contracts/schemas/v1/Element.schema.json', 'data-pipeline/pipeline.py',
        'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES + dependencies_}
    destination = ROOT / 'gap-pchem-evidence'
    destination.mkdir(parents=True, exist_ok=True)
    proposal_text = None
    if proposal is not None:
        try:
            proposal_text = proposal_envelope(report, proposal, load_policy())
        except GapError as error:
            report['state'], code = 'failed', 1
            report['failure'] = {'stage': 'data-only-output', 'code': error.code}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > load_policy()['bounds']['metadataBytes']:
        reject('METADATA_REPORT_BOUND')
    (destination / 'report.json').write_text(text, encoding='utf-8')
    if proposal_text is not None:
        (destination / 'proposal.json').write_text(proposal_text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
