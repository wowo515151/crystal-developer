"""One source-cell-volume target procedure; local tests use synthetic cells only.

The official JARVIS methodology describes final optimized cells, not verified
global equilibrium. Exact source/rights/unit pins remain separate from that
general method statement. No geometry is an input feature or generated label.
"""
from collections import Counter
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
POLICY_SHA256 = '38facd6112b9cd7fc4e184749492a38bf84b540e4eddf5fc08b3182f189f35ce'
FILES = ['model-pipeline/volume-pchem-policy.json', 'model-pipeline/fit-volume-pchem.py',
         'tests/model-training/test_volume_pchem.py', 'docs/volume-pchem.md', '.github/workflows/volume-pchem.yml']


class VolumeError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Source-cell volume procedure rejected')


def reject(code):
    raise VolumeError(code)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


COMMON = owned('cd_volume_metric_utilities', 'formation-pipeline/pchem-first-fit.py')
DESCRIPTORS = owned('cd_volume_descriptor_profile', 'model-pipeline/composition-descriptors.py')
RBF = owned('cd_volume_rbf_numerics', 'model-pipeline/rbf.py')
PANELS, AUDIT, SURVEY = COMMON.PANELS, COMMON.AUDIT, COMMON.SURVEY
digest = COMMON.digest


def load_policy():
    raw = (ROOT / FILES[0]).read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    value = json.loads(raw, object_pairs_hook=AUDIT._unique)
    validate_policy(value)
    return value


def validate_policy(value):
    if digest(value) != POLICY_SHA256:
        reject('VOLUME_POLICY_MISMATCH')


def dependencies(policy):
    validate_policy(policy)
    old = COMMON.load_policy()
    source = COMMON.dependencies(old)
    if (digest(old) != policy['structuralCollectorPolicySHA256']
            or digest(source) != policy['sourcePolicySHA256']
            or digest(PANELS.load_policy()) != policy['panelPolicySHA256']
            or DESCRIPTORS.PROFILE_SHA256 != policy['features']['profileSHA256']
            or len(DESCRIPTORS.FEATURES) != policy['features']['dimensions']
            or RBF.LIMITS['landmarks'] != policy['model']['landmarks']):
        reject('PROCEDURE_DEPENDENCY_MISMATCH')
    return source


def collect(records, policy, *, expected_records=None):
    """Reuse only the old structural collector, projecting away all old labels."""
    dependencies(policy)
    def projected():
        for row in records:
            if type(row) is not dict:
                reject('SOURCE_RECORD_SHAPE')
            yield {key: row.get(key) for key in ('jid', 'func', 'spg_number', 'atoms')}
    return COMMON.collect(projected(), COMMON.load_policy(), expected_records=expected_records)


def population_binding(prepared, membership, summary, policy):
    source = dependencies(policy)
    audit = PANELS.check_membership(prepared, membership, 'Pchem', source)
    groups = PANELS.composition_groups(prepared)
    lookup = {row['materialId']: row['role'] for row in membership}
    counts = {role: sum(lookup[group[0]['materialId']] == role for group in groups.values()) for role in ROLES}
    chemistries = {role: len({row['keys']['chemistry'] for row in prepared if lookup[row['materialId']] == role}) for role in ROLES}
    actual = {'domainRecords': len(prepared), 'domainCompositions': len(groups),
              'membershipSHA256': digest(membership), 'compositions': counts, 'chemistries': chemistries}
    if any(actual[key] != policy['population'][key] for key in actual):
        reject('FROZEN_POPULATION_MISMATCH')
    if (summary['membershipSHA256'] != actual['membershipSHA256'] or summary['domainMaterials'] != len(prepared)
            or summary['domainCompositions'] != len(groups) or summary['audit'] != audit):
        reject('POPULATION_SUMMARY_MISMATCH')
    if any(summary[key] != policy['population'][key] for key in
           ('structurallyRejectedMaterials', 'outsideDomainMaterials')):
        reject('SOURCE_POPULATION_DISPOSITION_MISMATCH')
    if summary['sourceMaterials'] != policy['population']['sourceRecords']:
        reject('SOURCE_POPULATION_DISPOSITION_MISMATCH')
    return actual, audit


class TargetUnavailable(ValueError):
    def __init__(self, state, reason):
        self.state, self.reason = state, reason


def target_unknown(state, reason):
    raise TargetUnavailable(state, reason)


def rational_number(value, policy):
    if value is None or isinstance(value, Enum):
        target_unknown('unknown', 'GEOMETRY_VALUE_UNKNOWN')
    if type(value) not in (int, float):
        target_unknown('malformed', 'GEOMETRY_NUMBER_TYPE')
    if type(value) is float and not math.isfinite(value):
        target_unknown('unknown', 'GEOMETRY_NONFINITE')
    if abs(value) > policy['bounds']['sourceGeometryAbsolute']:
        target_unknown('malformed', 'GEOMETRY_NUMBER_BOUND')
    if not math.isfinite(value):
        target_unknown('unknown', 'GEOMETRY_NONFINITE')
    result = Fraction(value)
    return bounded_ratio(result, policy)


def bounded_ratio(value, policy):
    if max(abs(value.numerator).bit_length(), value.denominator.bit_length()) > policy['bounds']['rationalBits']:
        target_unknown('unknown', 'TARGET_RATIONAL_WORK_BOUND')
    return value


def source_volume(record, composition, policy):
    """Exact absolute determinant/N of source numbers, never candidate geometry.

    All units/method context come from the guarded fixed source mapping. A raw
    caller assertion of equilibrium or a unit label grants no source authority.
    """
    try:
        if type(record) is not dict or record.get('func') != policy['target']['method']:
            target_unknown('incompatible', 'SOURCE_METHOD_MISMATCH')
        if 'atoms' not in record:
            target_unknown('missing', 'SOURCE_ATOMS_MISSING')
        atoms = record['atoms']
        if atoms is None:
            target_unknown('unknown', 'SOURCE_ATOMS_UNKNOWN')
        if type(atoms) is not dict or set(atoms) - {'lattice_mat', 'coords', 'elements', 'abc', 'angles', 'cartesian', 'props'}:
            target_unknown('malformed', 'SOURCE_ATOMS_FIELDS')
        if any(key not in atoms for key in ('lattice_mat', 'coords', 'elements', 'cartesian')):
            target_unknown('missing', 'ORDERED_CELL_FIELDS_MISSING')
        elements, coords = atoms['elements'], atoms['coords']
        if (type(elements) is not list or not 1 <= len(elements) <= 10000 or type(coords) is not list
                or len(coords) != len(elements) or any(type(name) is not str or name not in DESCRIPTORS.Z for name in elements)):
            target_unknown('malformed', 'ORDERED_SITE_COUNT_OR_IDENTITY')
        if type(atoms['cartesian']) is not bool:
            target_unknown('incompatible', 'COORDINATE_CONVENTION_UNKNOWN')
        props = atoms.get('props')
        if not (props is None or props == [] or type(props) is list and len(props) == len(elements)
                and all(type(value) is str and value == '' for value in props)):
            target_unknown('incompatible', 'OCCUPANCY_UNREVIEWED')
        counts = Counter(elements)
        divisor = math.gcd(*counts.values())
        if sorted((name, amount // divisor) for name, amount in counts.items()) != [tuple(row) for row in composition]:
            target_unknown('incompatible', 'SOURCE_COMPOSITION_MISMATCH')
        def vector(raw):
            if type(raw) is not list or len(raw) != 3:
                target_unknown('malformed', 'GEOMETRY_VECTOR_SHAPE')
            return [rational_number(value, policy) for value in raw]
        lattice = atoms['lattice_mat']
        if type(lattice) is not list or len(lattice) != 3:
            target_unknown('malformed', 'LATTICE_SHAPE')
        a, b, c = [vector(row) for row in lattice]
        for row in coords:
            vector(row)
        determinant = bounded_ratio(a[0] * (b[1] * c[2] - b[2] * c[1])
            - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]), policy)
        if determinant == 0:
            target_unknown('malformed', 'SINGULAR_SOURCE_CELL')
        return {'state': 'valid', 'reason': None,
                'exact': bounded_ratio(abs(determinant) / len(elements), policy), 'orderedAtoms': len(elements)}
    except TargetUnavailable as error:
        return {'state': error.state, 'reason': error.reason, 'exact': None, 'orderedAtoms': None}


def composition_reference(group, raw, policy):
    if not 1 <= len(group) <= policy['bounds']['records']:
        reject('COMPOSITION_GROUP_BOUND')
    if any(item['composition'] != group[0]['composition'] or item['keys']['composition'] != group[0]['keys']['composition']
           for item in group):
        reject('COMPOSITION_GROUP_INCONSISTENT')
    states, reasons, values = Counter(), Counter(), []
    for item in sorted(group, key=lambda row: row['materialId']):
        observed = source_volume(raw[item['materialId']], item['composition'], policy)
        states[observed['state']] += 1
        if observed['reason']:
            reasons[observed['reason']] += 1
        if observed['state'] == 'valid':
            values.append(observed['exact'])
    target, reason = None, None
    if states['valid'] == len(group):
        try:
            total = Fraction(0)
            for value in values:
                total = bounded_ratio(total + value, policy)
            exact = bounded_ratio(total / len(values), policy)
            target = float(exact)
            if not math.isfinite(target) or target <= 0:
                target_unknown('unknown', 'TARGET_BINARY64_RANGE_OR_POSITIVE_UNDERFLOW')
        except (TargetUnavailable, OverflowError) as error:
            target, reason = None, error.reason if isinstance(error, TargetUnavailable) else 'TARGET_BINARY64_RANGE'
    else:
        reason = 'INCOMPLETE_COMPOSITION_SOURCE_REFERENCE'
    feature_reason, vector = None, None
    try:
        vector = DESCRIPTORS.descriptors({'basis': 'atom-count-ratio', 'basisStatus': 'exact',
            'elements': [{'element': name, 'amount': str(amount)} for name, amount in group[0]['composition']]})
    except DESCRIPTORS.DescriptorError as error:
        feature_reason = error.code
    return {'id': group[0]['keys']['composition'], 'chemistry': group[0]['keys']['chemistry'],
        'sourceRecords': len(group), 'sourceLabelStates': {key: states[key] for key in ('valid', 'missing', 'unknown', 'malformed', 'incompatible')},
        'sourceTargetReasons': dict(sorted(reasons.items())), 'complete': target is not None, 'target': target,
        'referenceReason': reason, 'vector': vector, 'featureReason': feature_reason}


def numeric_coefficients(model):
    """Data projection, deliberately not the numerical library's scope certificate."""
    return {key: model[key] for key in ('format', 'input', 'kernel', 'affine', 'output', 'training')}


def predict_rows(model, rows):
    result = []
    for row in rows:
        if row['vector'] is None:
            predicted = {'status': 'abstained', 'reason': 'DESCRIPTOR_UNAVAILABLE'}
        else:
            value = RBF.evaluate(model, row['vector'])
            predicted = ({'status': 'predicted', 'value': value['value']}
                         if value['status'] == 'evaluated' and value['value'] > 0
                         else {'status': 'abstained', 'reason': value.get('reason', 'NONPOSITIVE_VOLUME_PREDICTION')})
        result.append({**row, 'prediction': predicted})
    return result


def select_model(fit_rows, selection, policy):
    """Numerical fixed-grid helper; its return grants no source/model authority."""
    candidates, choices = [], []
    for width in policy['model']['widthGrid']:
        for lam in policy['model']['lambdaGrid']:
            ordinal = len(candidates)
            if ordinal >= policy['bounds']['fitCandidates']:
                reject('FIT_GRID_BOUND')
            entry = {'gridOrdinal': ordinal, 'width': width, 'ridge': lam}
            candidates.append(entry)
            try:
                model = RBF.fit(fit_rows, width=width, regularization=lam,
                                requested_landmarks=16, output_bounds=tuple(policy['model']['outputBounds']))
                observed = COMMON.metrics(predict_rows(model, selection), model['training']['baseline'], policy)
                entry.update(state='selection-evaluated-once', metrics=observed, fitSHA256=digest(numeric_coefficients(model)))
                if COMMON.availability(observed, policy):
                    choices.append((observed['penalizedMAE'], ordinal, model))
            except (RBF.RbfError, RBF.RIDGE.RidgeError) as error:
                entry.update(state='numerical-fit-failed', code=error.code)
    return candidates, choices


def proposal_envelope(report, proposal, policy):
    value = {key: report[key] for key in ('sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt')}
    value.update(schema=1, state='unadopted-data-only-volume-proposal', kind='volume-pchem-data-only-proposal-envelope',
                 proposalSHA256=digest(proposal), proposal=proposal)
    text = json.dumps(value, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > policy['bounds']['proposalBytes']:
        reject('PROPOSAL_ENVELOPE_BOUND')
    return text


class VolumeFirstFit:
    """One process-owned sequence; governance of a second dispatch is not a sandbox."""
    def __init__(self, prepared, raw, membership, summary, policy, *, population=None):
        self.source = dependencies(policy)
        actual, audit = population_binding(prepared, membership, summary, policy)
        if population is not None and population != actual:
            reject('CALLER_POPULATION_FLAGS_NOT_AUTHORITY')
        if set(raw) != {row['materialId'] for row in prepared}:
            reject('RAW_MEMBERSHIP_JOIN')
        # Private snapshots prevent edits between deferred label stages.
        self.raw = json.loads(AUDIT.canonical(raw), object_pairs_hook=AUDIT._unique)
        self.groups = PANELS.composition_groups(json.loads(AUDIT.canonical(prepared)))
        self.policy = json.loads(AUDIT.canonical(policy))
        lookup = {row['materialId']: row['role'] for row in membership}
        self.roles = {key: lookup[group[0]['materialId']] for key, group in self.groups.items()}
        self.consumed, self.state, self.selected_fit_hash = set(), 'ready', None
        self.report = {'schema': 1, 'procedureId': policy['procedureId'], 'policySHA256': digest(policy),
            'criteriaSHA256': digest(policy['criteria']), 'targetMappingSHA256': digest(policy['target']),
            'descriptorProfileSHA256': DESCRIPTORS.PROFILE_SHA256, 'sourceSHA256': self.source['source']['archiveSHA256'],
            'population': actual, 'sourcePopulation': summary, 'implementedKeyOverlaps': audit,
            'priorExposure': policy['population']['priorExposure'], 'target': policy['target'], 'stages': {},
            'actualPrototypeAudit': None, 'arbitraryEquivalenceAudit': None, 'nativeAdmission': False,
            'scientificAdmission': False, 'equilibriumVolumeAdmission': False, 'browserEquivalence': 'not-observed'}
        for role in ROLES:
            groups = [group for key, group in self.groups.items() if self.roles[key] == role]
            self.report['stages'][role] = {'state': 'unattempted', 'potentialCompositions': len(groups),
                                         'potentialSourceRecords': sum(map(len, groups))}

    def stage(self, role):
        if role in self.consumed or len(self.consumed) >= 4:
            reject('STAGE_ALREADY_CONSUMED')
        if role != ROLES[len(self.consumed)]:
            reject('STAGE_ORDER')
        if role in ('calibration', 'evaluation') and self.selected_fit_hash is None:
            reject('SELECTION_NOT_FROZEN')
        self.consumed.add(role)
        rows = [composition_reference(group, self.raw, self.policy) for key, group in sorted(self.groups.items()) if self.roles[key] == role]
        reasons = Counter(row['referenceReason'] for row in rows if not row['complete'])
        source_reasons = Counter()
        for row in rows:
            source_reasons.update(row['sourceTargetReasons'])
        self.report['stages'][role].update(state='source-target-consumed-once', referenceComplete=sum(row['complete'] for row in rows),
            referenceUnknown=sum(not row['complete'] for row in rows), referenceUnknownReasons=dict(sorted(reasons.items())),
            sourceTargetReasons=dict(sorted(source_reasons.items())))
        return rows

    def run(self):
        if self.state != 'ready' or self.consumed:
            reject('PROCEDURE_ALREADY_CONSUMED')
        self.state = 'consumed'
        training, selection = self.stage('training'), self.stage('selection')
        fit_rows = [{'vector': row['vector'], 'target': row['target'], 'weight': 1.0}
                    for row in training if row['complete'] and row['vector'] is not None]
        self.report['trainingUsable'] = len(fit_rows)
        self.report['trainingUnknownOrFeatureUnavailable'] = len(training) - len(fit_rows)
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
        self.report['selectionDecision'] = {'gridOrdinal': ordinal, 'fitSHA256': self.selected_fit_hash,
                                          'tieRule': 'fixed-width-then-ridge-grid-order', 'refit': False}
        calibration = predict_rows(model, self.stage('calibration'))
        intervals = COMMON.calibrate(calibration)
        cal_metrics = COMMON.metrics(calibration, model['training']['baseline'], self.policy)
        self.report['calibration'] = intervals
        self.report['stages']['calibration']['metrics'] = cal_metrics
        half_width = intervals['composition']['halfWidth']
        evaluation = predict_rows(model, self.stage('evaluation'))
        observed = COMMON.metrics(evaluation, model['training']['baseline'], self.policy, half_width)
        self.report['stages']['evaluation']['metrics'] = observed
        checks = COMMON.engineering_checks(observed, half_width, self.policy)
        checks['calibrationAvailability'] = COMMON.availability(cal_metrics, self.policy)
        checks['finiteCalibrationRank'] = intervals['composition']['finiteRankAvailable']
        self.report['engineeringChecks'] = checks
        self.report['failedCriteria'] = [key for key, passed in checks.items() if not passed]
        self.report['state'] = 'volume-proposal-engineering-checks-passed' if all(checks.values()) else 'volume-proposal-engineering-checks-failed'
        self.report['evaluationSensitivity'] = COMMON.sensitivity(evaluation, model['training']['baseline'], self.policy, half_width)
        if digest(numeric_coefficients(model)) != self.selected_fit_hash:
            reject('FIT_CHANGED_AFTER_SELECTION')
        proposal = {'schema': 1, 'kind': 'data-only-source-cell-volume-coefficient-proposal', 'procedureId': self.policy['procedureId'],
            'policySHA256': digest(self.policy), 'fitSHA256': self.selected_fit_hash, 'target': self.policy['target'],
            'descriptorProfileSHA256': DESCRIPTORS.PROFILE_SHA256, 'featureNames': list(DESCRIPTORS.FEATURES),
            'numericCoefficients': numeric_coefficients(model), 'interval': intervals, 'failedCriteria': self.report['failedCriteria'],
            'nativeFeatureSHA256': None, 'nativeCoefficientSHA256': None, 'nativeAdmission': False, 'scientificAdmission': False,
            'equilibriumVolumeAdmission': False, 'browserEquivalence': 'not-observed', 'weightsRightsReview': 'pending',
            'priorExposure': self.policy['population']['priorExposure'],
            'hashConvention': 'python-policy-canonical-data-proposal-only-no-native-manifest-or-validation-receipt'}
        self.report['proposalSHA256'] = digest(proposal)
        return self.report, proposal


def main():
    report = {'schema': 1, 'task': 'volume-pchem-one-new-target-data-only-proposal', 'state': 'running',
        **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'),
            ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]},
        'scientificAdmission': False, 'nativeAdmission': False, 'equilibriumVolumeAdmission': False,
        'limitations': ['One new source-cell target; prior formation failure is unchanged and no fallback is allowed.',
            'Source-reported optimized cells are not independently proven global equilibrium or experimental volume.',
            'Previously inspected public geometry/panels and exposed formation labels prevent a fresh-unseen-population claim.',
            'Composition marginal means cannot distinguish phase, specimen, pressure, temperature or generated unrelaxed geometry.',
            'Source-family overlap is reported; actual prototype and arbitrary equivalence audits remain unknown.',
            'Empirical composition-residual intervals have no guaranteed chemistry-shift coverage; no native model admission.']}
    controller, temporary, proposal, phase, code = None, None, None, 'owned-policy', 1
    try:
        if len(sys.argv) != 1:
            reject('NO_COMMAND_LINE_OVERRIDES')
        policy = load_policy()
        source = dependencies(policy)
        controller = owned('cd_volume_fixed_source_guard', 'data-pipeline/pipeline.py')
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
        with tempfile.TemporaryDirectory(prefix='cd-volume-pchem-') as temporary:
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
            report['result'], proposal = VolumeFirstFit(prepared, raw, membership, summary, policy).run()
        if Path(temporary).exists():
            reject('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'], code = ('succeeded-data-only-volume-proposal' if proposal is not None else 'completed-no-volume-proposal'), 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = ({'stage': phase, 'code': error.code}
            if isinstance(error, (VolumeError, COMMON.PchemError, PANELS.PanelError, SURVEY.SurveyError, AUDIT.AuditError,
                                  DESCRIPTORS.DescriptorError, RBF.RbfError, RBF.RIDGE.RidgeError))
            else controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'})
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
    dependencies_ = ['formation-pipeline/pchem-first-fit.py', 'formation-pipeline/pchem-policy-v2.json',
        'model-pipeline/composition-descriptors.py', 'model-pipeline/rbf.py', 'model-pipeline/ridge.py',
        'model-pipeline/formation-training-policy.json', 'model-pipeline/formation-panel-policy.json',
        'model-pipeline/survey-formation-panels.py', 'model-pipeline/formation-survey-policy.json',
        'model-pipeline/survey-formation.py', 'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json',
        'packages/contracts/schemas/v1/Element.schema.json', 'data-pipeline/pipeline.py',
        'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES + dependencies_}
    destination = ROOT / 'volume-pchem-evidence'
    destination.mkdir(parents=True, exist_ok=True)
    proposal_text = None
    if proposal is not None:
        try:
            proposal_text = proposal_envelope(report, proposal, load_policy())
        except VolumeError as error:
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
