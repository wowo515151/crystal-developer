"""Private hosted bridge to the reviewed source collector and audited metrics."""
from collections import Counter
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import platform
import re
import shutil
import stat
import sys
import tempfile
import traceback
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ROLES = ('training', 'selection', 'calibration', 'evaluation')
EXPECTED = {'training': (229, 487, 75), 'selection': (103, 207, 30),
            'calibration': (71, 106, 22), 'evaluation': (67, 125, 22)}
MAX_JSON = 2 * 1024 * 1024
MAX_REPORT = 1024 * 1024
SOURCE_FILES = [
    'library-pipeline/formation-policy.json', 'library-pipeline/formation-training.mjs',
    'library-pipeline/formation-bridge.py', 'library-pipeline/formation-runner.mjs',
    'tests/library-models/formation-option-contract.mjs', 'tests/library-models/formation-mock.test.mjs',
    'tests/library-models/test_formation_bridge.py', '.github/workflows/formation-ml.yml',
    'docs/n-chalcogen-formation-ml.md', 'docs/verification/formation-library-options-20261201.json',
    'model-pipeline/n-chalcogen-formation-policy.json',
    'model-pipeline/n-chalcogen-formation-first-fit.py', 'model-pipeline/n-chalcogen-survey.py',
    'model-pipeline/n-chalcogen-survey-policy.json', 'model-pipeline/element-identity-table.json',
    'model-pipeline/element-identity-rights.txt', 'model-pipeline/gap-pchem-first-fit.py',
    'model-pipeline/gap-pchem-policy.json', 'model-pipeline/fit-volume-pchem.py',
    'model-pipeline/volume-pchem-policy.json', 'formation-pipeline/pchem-first-fit.py',
    'formation-pipeline/pchem-policy-v2.json', 'model-pipeline/composition-descriptors.py',
    'model-pipeline/rbf.py', 'model-pipeline/ridge.py', 'model-pipeline/formation-training-policy.json',
    'model-pipeline/formation-panel-policy.json', 'model-pipeline/survey-formation-panels.py',
    'model-pipeline/formation-survey-policy.json', 'model-pipeline/survey-formation.py',
    'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json',
    'data-pipeline/pipeline.py',
    'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json',
    'packages/contracts/schemas/v1/Element.schema.json',
    'tests/model-training/test_n_chalcogen_formation.py', 'docs/n-chalcogen-formation.md',
    '.github/workflows/n-chalcogen-formation.yml'
]
DEPENDENCY_FILES = [
    'library-pipeline/probe-model-libraries.mjs', 'library-pipeline/model-library-candidates.json',
    'library-pipeline/reviewed-package-lock.json', 'scripts/acquisition.mjs',
    'scripts/bootstrap-policy.mjs', 'scripts/workflow-readiness.mjs',
    'docs/verification/science-library-metadata-20261201.json', 'package.json', 'package-lock.json'
]
ACTIVE_PHASE = 'command-dispatch'
LAST_DIAGNOSTIC = {}
LAST_SOURCE_HASHES = None
LAST_DEPENDENCY_HASHES = None


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def reject(code):
    raise BridgeError(code)


class BridgeError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def json_bytes(value):
    raw = json.dumps(value, separators=(',', ':'), allow_nan=False).encode('utf-8')
    if len(raw) > MAX_REPORT:
        reject('BRIDGE_REPORT_BOUND')
    return raw


def read_json(raw):
    if len(raw) > MAX_JSON:
        reject('BRIDGE_INPUT_BOUND')
    def constant(_value):
        reject('BRIDGE_NONFINITE_JSON')
    try:
        return json.loads(raw, parse_constant=constant)
    except (UnicodeError, json.JSONDecodeError):
        reject('BRIDGE_JSON_INVALID')


def sha_file(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def source_hashes():
    return {name: sha_file(ROOT / name) for name in SOURCE_FILES}


def dependency_hashes():
    return {name: sha_file(ROOT / name) for name in DEPENDENCY_FILES}


def safe_failure_diagnostic(error):
    trace = error.__traceback__
    safe_frame = None
    owned_files = {'formation-bridge.py', 'n-chalcogen-formation-first-fit.py', 'pipeline.py', 'normalization.py'}
    while trace:
        frame = trace.tb_frame
        filename = Path(frame.f_code.co_filename).name
        if filename in owned_files:
            safe_frame = {'file': filename, 'function': frame.f_code.co_name, 'line': trace.tb_lineno}
        trace = trace.tb_next
    diagnostic = {'phase': ACTIVE_PHASE, 'exceptionType': type(error).__name__, 'trace': safe_frame}
    if isinstance(getattr(error, 'errno', None), int):
        diagnostic['errno'] = error.errno
    diagnostic.update(LAST_DIAGNOSTIC)
    return diagnostic


def select_reviewed_python(base_python, accepted_image_versions, observed_python):
    expected_fields = {'version', 'implementation', 'cacheTag', 'binarySHA256', 'imageOS', 'imageVersion'}
    if (not isinstance(base_python, dict) or set(base_python) != expected_fields
            or not isinstance(accepted_image_versions, list) or len(accepted_image_versions) != 2
            or any(not isinstance(item, str) or not re.fullmatch(r'20[0-9]{6}\.[0-9]+\.[0-9]+', item)
                   for item in accepted_image_versions)
            or len(set(accepted_image_versions)) != len(accepted_image_versions)):
        reject('INTERPRETER_CANDIDATES_INVALID')
    for image_version in accepted_image_versions:
        candidate = dict(base_python)
        candidate['imageVersion'] = image_version
        if candidate == observed_python:
            return candidate
    reject('INTERPRETER_PIN_MISMATCH')


def load_context():
    global ACTIVE_PHASE, LAST_DIAGNOSTIC
    ACTIVE_PHASE = 'load-reviewed-context'
    formation = owned('cd_formation_ml_audited_formation', 'model-pipeline/n-chalcogen-formation-first-fit.py')
    policy = formation.load_policy()
    pins_path = ROOT / 'data-pipeline/reviewed-pins.json'
    pins = json.loads(pins_path.read_bytes(), object_pairs_hook=formation.AUDIT._unique)
    expected_library_policy = json.loads((ROOT / 'library-pipeline/formation-policy.json').read_bytes())
    if expected_library_policy.get('sourcePolicySHA256') != formation.POLICY_SHA256:
        reject('SOURCE_POLICY_PIN_MISMATCH')
    controller = formation.owned('cd_formation_ml_fixed_source_guard', 'data-pipeline/pipeline.py')
    ACTIVE_PHASE = 'hosted-interpreter-guard'
    observed_python = {
        'version': platform.python_version(),
        'implementation': sys.implementation.name,
        'cacheTag': sys.implementation.cache_tag,
        'binarySHA256': sha_file(Path(sys.executable).resolve(strict=True)),
        'imageOS': os.environ.get('ImageOS'), 'imageVersion': os.environ.get('ImageVersion')}
    LAST_DIAGNOSTIC['observedPython'] = observed_python
    identity_observation = pins.get('pythonIdentityObservation')
    if not isinstance(identity_observation, dict):
        reject('INTERPRETER_CANDIDATES_INVALID')
    selected_python = select_reviewed_python(pins.get('python'), identity_observation.get('acceptedImageVersions'), observed_python)
    selected_pins = dict(pins)
    selected_pins['python'] = selected_python
    formation.dependencies(policy, selected_pins)
    controller.assert_hosted(selected_pins)
    if os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true' or os.environ.get('GITHUB_RUN_ATTEMPT') != '1':
        reject('HOSTED_RUN_GATE')
    return formation, policy, selected_pins, controller


def checked_run_dir(token):
    temp = os.environ.get('RUNNER_TEMP')
    if not isinstance(temp, str) or not Path(temp).is_absolute():
        reject('PRIVATE_TEMP_REQUIRED')
    root = Path(token)
    if not root.is_absolute() or not re.fullmatch(r'formation-ml-[0-9a-f]{32}', root.name):
        reject('PRIVATE_TEMP_TOKEN_INVALID')
    resolved_temp = Path(temp).resolve(strict=True)
    resolved_root = root.resolve(strict=True)
    if resolved_root.parent != resolved_temp or not resolved_root.is_dir():
        reject('PRIVATE_TEMP_OUTSIDE_RUNNER')
    mode = stat.S_IMODE(resolved_root.stat().st_mode)
    if mode & 0o077:
        reject('PRIVATE_TEMP_PERMISSIONS')
    return resolved_root


def safe_remove(root):
    temp = Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
    target = Path(root).resolve(strict=True)
    if target.parent != temp or not re.fullmatch(r'formation-ml-[0-9a-f]{32}', target.name):
        reject('PRIVATE_TEMP_CLEANUP_SCOPE')
    shutil.rmtree(target)


def load_state(root):
    path = root / 'state.json'
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 64 * 1024:
        reject('BRIDGE_STATE_INVALID')
    state = read_json(path.read_bytes())
    if state.get('schema') != 1 or state.get('tempName') != root.name:
        reject('BRIDGE_STATE_INVALID')
    if state.get('sourceHashes') != source_hashes():
        reject('SOURCE_CLOSURE_CHANGED')
    if state.get('dependencyHashes') != dependency_hashes():
        reject('DEPENDENCY_CLOSURE_CHANGED')
    return state


def save_state(root, state):
    raw = json.dumps(state, separators=(',', ':'), allow_nan=False).encode('utf-8')
    if len(raw) > 64 * 1024:
        reject('BRIDGE_STATE_BOUND')
    temp = root / 'state.next'
    if temp.exists() or temp.is_symlink():
        reject('BRIDGE_STATE_TEMP_EXISTS')
    temp.write_bytes(raw)
    os.replace(temp, root / 'state.json')


def collect_runner(root, formation, policy, pins, controller):
    archive_path = root / 'source.zip'
    if archive_path.is_symlink() or not archive_path.is_file():
        reject('SOURCE_ARCHIVE_MISSING')
    source_sha = pins['source']['sha256']
    if sha_file(archive_path) != source_sha:
        reject('SOURCE_ARCHIVE_SHA256_MISMATCH')
    with zipfile.ZipFile(archive_path) as archive:
        entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
        with archive.open(entry) as body:
            population, raw = formation.collect(controller.normalization.iter_records(body, pins['bounds']), policy, pins)
    population_binding, summary = formation.population_binding(population, policy)
    stages = formation.FormationFirstFit(population, raw, policy, pins)
    return stages, population_binding, summary


def prepare():
    global ACTIVE_PHASE, LAST_SOURCE_HASHES, LAST_DEPENDENCY_HASHES
    ACTIVE_PHASE = 'declared-source-hashes'
    hashes = source_hashes()
    dependencies = dependency_hashes()
    LAST_SOURCE_HASHES, LAST_DEPENDENCY_HASHES = hashes, dependencies
    ACTIVE_PHASE = 'hosted-context-guard'
    formation, policy, pins, controller = load_context()
    ACTIVE_PHASE = 'synthetic-option-contract-check'
    option_receipt = json.loads((ROOT / 'docs/verification/formation-library-options-20261201.json').read_bytes())
    observation = option_receipt.get('observations', {})
    option_grid = observation.get('options', {})
    observed_trees = observation.get('serialization', [])
    observed_grid = {(item.get('nEstimators'), item.get('maxDepth'), item.get('observedMaxTreeDepth')) for item in observed_trees}
    if (observation.get('state') != 'passed' or observation.get('data') != 'invented-only'
            or observation.get('featureCount') != 26
            or option_grid != {'seed': 3, 'maxFeatures': 26, 'replacement': False, 'nEstimators': [64, 128],
                               'treeOptions': {'maxDepth': [4, 8], 'minNumSamples': 2}}
            or observed_grid != {(64, 4, 4), (64, 8, 8), (128, 4, 4), (128, 8, 8)}):
        reject('SYNTHETIC_OPTION_CONTRACT_MISMATCH')
    source = pins['source']
    ACTIVE_PHASE = 'publisher-identity-check'
    controller.source_identity(source)
    ACTIVE_PHASE = 'publisher-metadata-check'
    publisher = controller.verify_metadata(source, pins['bounds'])
    temp = Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
    name = 'formation-ml-' + os.urandom(16).hex()
    root = temp / name
    root.mkdir(mode=0o700)
    try:
        ACTIVE_PHASE = 'hosted-source-acquisition'
        archive_path = root / 'source.zip'
        acquisition = controller.acquire(source, archive_path)
        ACTIVE_PHASE = 'frozen-population-rebuild'
        stages, population, summary = collect_runner(root, formation, policy, pins, controller)
        if stages.report['population'] != population:
            reject('POPULATION_BINDING_MISMATCH')
        state = {'schema': 1, 'tempName': name, 'sourceCommit': os.environ['GITHUB_SHA'],
            'sourceSHA256': acquisition['sha256'], 'membershipSHA256': population['membershipSHA256'],
            'policySHA256': formation.POLICY_SHA256, 'sourceHashes': hashes, 'dependencyHashes': dependencies,
            'consumed': [], 'selectedFitSHA256': None}
        save_state(root, state)
        report = {
            'schema': 1, 'state': 'source-and-population-bound', 'sourceCommit': os.environ['GITHUB_SHA'],
            'sourceRepository': os.environ['GITHUB_REPOSITORY'], 'sourceRef': os.environ['GITHUB_REF'],
            'workflowRunId': os.environ['GITHUB_RUN_ID'], 'workflowRunAttempt': os.environ['GITHUB_RUN_ATTEMPT'],
            'observedPython': pins['python'],
            'publisherMetadata': publisher, 'acquisition': {key: acquisition[key] for key in ('bytes', 'sha256', 'publisherMD5', 'sha256State')},
            'population': population, 'sourceSummary': {key: summary[key] for key in ('sourceRecords', 'structurallyRejectedRecords',
                'domainRecords', 'domainCompositions', 'domainChemistries', 'membershipSHA256', 'excludedOldExposedRecords',
                'excludedOldExposedCompositions')},
            'sourceFamilyProxyKeysAcrossRoles': population['sourceFamilyProxyKeysAcrossRoles'],
            'minimumAvailability': policy['criteria']['minimumAvailability'],
            'syntheticOptionContract': {'runId': option_receipt['collector']['runId'],
                'sourceCommit': option_receipt['collector']['sourceCommit'], 'workflow': option_receipt['collector']['workflow'],
                'artifactId': option_receipt['collector']['artifactId'], 'archiveSHA256': option_receipt['collector']['archiveSHA256'],
                'conclusion': option_receipt['collector']['conclusion'], 'scope': option_receipt['scope'],
                'currentCodeRelation': 'The approved synthetic option receipt predates later bridge integration edits; it verifies this unchanged grid/options, not all current source bytes.'},
            'target': policy['target'], 'features': policy['features'],
            'sourcePolicySHA256': formation.POLICY_SHA256, 'sourceHashes': hashes, 'dependencyHashes': dependencies,
            'rights': {'tablePath': policy['features']['tablePath'], 'tableSHA256': policy['features']['tableRawSHA256'],
                'rightsPath': policy['features']['rightsPath'], 'rightsSHA256': policy['features']['rightsSHA256']},
            'priorFailedCampaigns': policy['priorFailedCampaigns'],
            'additionalPriorFailure': 'N/chalcogen RBF formation campaign failed baseline improvement, interval width, and ranking accuracy; historical evidence unchanged.',
            'exposure': {'publicBenchmarkReused': True, 'untouchedOrExperimentalClaim': False,
                'familyProxyOverlapsAcrossRoles': population['sourceFamilyProxyKeysAcrossRoles'],
                'actualPrototypeOrArbitraryEquivalence': 'unknown', 'priorPublic143ReferenceOverlap': 'unknown',
                'globalUnseenPopulationClaim': False},
            'limitations': ['Raw source archive, labels, stage rows and predictions stay under the private hosted temp directory/processes and are removed after completion.',
                'No scientific or native admission follows this development benchmark.']
        }
        json_bytes(report)
        return {'ok': True, 'token': str(root), 'minimumAvailability': policy['criteria']['minimumAvailability'],
            'outputBounds': policy['model']['outputBounds'], 'sourceHashes': hashes,
            'dependencyHashes': dependencies, 'hostedSource': report}
    except Exception:
        safe_remove(root)
        raise


def validate_stage_rows(rows, role):
    expected_count, expected_records, expected_chemistries = EXPECTED[role]
    if len(rows) != expected_count:
        reject('FROZEN_ROLE_COUNT_MISMATCH')
    chemistry = set()
    source_records = 0
    for row in rows:
        if not isinstance(row, dict) or not re.fullmatch(r'[0-9a-f]{64}', row.get('chemistry', '')):
            reject('CHEMISTRY_IDENTITY_INVALID')
        chemistry.add(row['chemistry'])
        if type(row.get('sourceRecords')) is not int or row['sourceRecords'] < 1:
            reject('SOURCE_RECORD_COUNT_INVALID')
        source_records += row['sourceRecords']
        if type(row.get('complete')) is not bool:
            reject('REFERENCE_STATE_INVALID')
        target = row.get('target')
        if row['complete']:
            if type(target) not in (int, float) or not math.isfinite(target):
                reject('SIGNED_REFERENCE_INVALID')
        elif target is not None:
            reject('UNKNOWN_REFERENCE_HAS_VALUE')
        vector = row.get('vector')
        if type(vector) not in (list, tuple) or len(vector) != 26 or any(type(value) not in (int, float) or not math.isfinite(value) for value in vector):
            reject('IDENTITY_VECTOR_INVALID')
    if source_records != expected_records or len(chemistry) != expected_chemistries:
        reject('FROZEN_ROLE_CHEMISTRY_OR_RECORD_MISMATCH')


def prediction_state(row, raw_prediction, support, bounds):
    vector = row.get('vector')
    if type(vector) not in (list, tuple) or len(vector) != 26:
        reject('IDENTITY_VECTOR_INVALID')
    if any(value < support[index]['min'] or value > support[index]['max'] for index, value in enumerate(vector)):
        return {'status': 'abstained', 'reason': 'INPUT_OUT_OF_SUPPORT'}
    if type(raw_prediction) not in (int, float) or not math.isfinite(raw_prediction):
        return {'status': 'abstained', 'reason': 'MODEL_OUTPUT_NONFINITE_OR_INVALID'}
    if raw_prediction < bounds[0] or raw_prediction > bounds[1]:
        return {'status': 'abstained', 'reason': 'PREDICTION_OUT_OF_BOUNDS'}
    # A finite signed zero is a valid prediction; no clipping is performed.
    return {'status': 'predicted', 'value': raw_prediction}


def stage(token, role, fit_hash):
    if role not in ROLES:
        reject('STAGE_ROLE_INVALID')
    root = checked_run_dir(token)
    state = load_state(root)
    if state['consumed'] != list(ROLES[:len(state['consumed'])]) or len(state['consumed']) >= len(ROLES):
        reject('BRIDGE_STAGE_HISTORY_INVALID')
    if role != ROLES[len(state['consumed'])]:
        reject('STAGE_ORDER')
    if role in ('calibration', 'evaluation'):
        if not isinstance(fit_hash, str) or not re.fullmatch(r'[0-9a-f]{64}', fit_hash):
            reject('SELECTION_NOT_FROZEN')
        if state['selectedFitSHA256'] not in (None, fit_hash):
            reject('SELECTED_FIT_BINDING_MISMATCH')
    elif fit_hash is not None:
        reject('FIT_HASH_EARLY')
    formation, policy, pins, controller = load_context()
    runner, population, summary = collect_runner(root, formation, policy, pins, controller)
    if population['membershipSHA256'] != state['membershipSHA256'] or formation.POLICY_SHA256 != state['policySHA256']:
        reject('STAGE_POPULATION_BINDING_CHANGED')
    runner.consumed = set(state['consumed'])
    runner.selected_fit_hash = state['selectedFitSHA256'] or fit_hash
    rows = runner.stage(role)
    validate_stage_rows(rows, role)
    state['consumed'].append(role)
    if role == 'calibration':
        state['selectedFitSHA256'] = fit_hash
    save_state(root, state)
    raw = json_bytes({'ok': True, 'role': role, 'rows': rows,
        'stageSummary': runner.report['stages'][role], 'membershipSHA256': state['membershipSHA256']})
    sys.stdout.buffer.write(raw)


def evaluate(token, request):
    root = checked_run_dir(token)
    state = load_state(root)
    formation, policy, pins, controller = load_context()
    if formation.POLICY_SHA256 != state['policySHA256']:
        reject('SOURCE_POLICY_PIN_MISMATCH')
    phase = request.get('phase')
    expected_count = {'selection': 103, 'calibration': 71, 'evaluation': 67}.get(phase)
    if expected_count is None:
        reject('METRIC_PHASE_INVALID')
    rows, training, predictions = request.get('rows'), request.get('trainingRows'), request.get('predictions')
    if type(rows) is not list or len(rows) != expected_count or type(training) is not list or len(training) != 229:
        reject('METRIC_ROWS_INVALID')
    if type(predictions) is not list or len(predictions) != len(rows):
        reject('PREDICTION_COUNT_MISMATCH')
    validate_stage_rows(rows, phase)
    validate_stage_rows(training, 'training')
    complete_training = [row for row in training if row['complete']]
    if not complete_training:
        reject('TRAINING_REFERENCE_EMPTY')
    usable = [row for row in complete_training if row.get('vector') is not None]
    training_availability = len(usable) / len(training)
    minimum_availability = policy['criteria']['minimumAvailability']
    if request.get('trainingAvailability') != training_availability:
        reject('TRAINING_AVAILABILITY_BINDING_MISMATCH')
    if training_availability < minimum_availability:
        reject('TRAINING_AVAILABILITY_BELOW_FROZEN_THRESHOLD')
    # Reuse the existing checked finite-sum primitive for the frozen equal-weight baseline.
    targets = [row['target'] for row in usable]
    baseline = formation.RBF.RIDGE.total(value / len(targets) for value in targets)
    support = [{'min': min(row['vector'][j] for row in usable), 'max': max(row['vector'][j] for row in usable)} for j in range(26)]
    bounds = policy['model']['outputBounds']
    observed = []
    for row, raw_prediction in zip(rows, predictions):
        predicted = prediction_state(row, raw_prediction, support, bounds)
        observed.append({**row, 'prediction': predicted})
    metrics = formation.NUM.metrics(observed, baseline, policy,
        request.get('calibration', {}).get('composition', {}).get('halfWidth') if phase == 'evaluation' else None)
    if phase == 'selection':
        return {'ok': True, 'availabilityQualified': formation.COMMON.availability(metrics, policy)
            and training_availability >= minimum_availability, 'penalizedMAE': metrics['penalizedMAE'],
            'metrics': metrics, 'trainingAvailability': training_availability,
            'trainingSupport': support, 'outputBounds': bounds}
    if phase == 'calibration':
        intervals = formation.COMMON.calibrate(observed)
        return {'ok': True, 'interval': intervals, 'metrics': formation.NUM.metrics(observed, baseline, policy),
            'trainingAvailability': training_availability, 'trainingSupport': support, 'outputBounds': bounds}
    calibration = request.get('calibration')
    calibration_metrics = request.get('calibrationMetrics')
    if not isinstance(calibration, dict) or not isinstance(calibration_metrics, dict):
        reject('CALIBRATION_BINDING_REQUIRED')
    half_width = calibration.get('composition', {}).get('halfWidth')
    checks = formation.COMMON.engineering_checks(metrics, half_width, policy)
    checks['calibrationAvailability'] = formation.COMMON.availability(calibration_metrics, policy)
    checks['finiteCalibrationRank'] = calibration.get('composition', {}).get('finiteRankAvailable') is True
    sensitivity = formation.NUM.sensitivity(observed, baseline, policy, half_width)
    return {'ok': True, 'metrics': metrics, 'engineeringChecks': checks,
        'failedCriteria': [key for key, value in checks.items() if not value],
        'evaluationSensitivity': sensitivity, 'trainingAvailability': training_availability,
        'trainingSupport': support, 'outputBounds': bounds,
        'scientificAdmission': False, 'nativeAdmission': False}


def main():
    global ACTIVE_PHASE
    if len(sys.argv) < 2 or sys.argv[1] not in {'prepare', 'stage', 'evaluate', 'cleanup'}:
        reject('BRIDGE_COMMAND_INVALID')
    action = sys.argv[1]
    if action == 'prepare':
        ACTIVE_PHASE = 'prepare'
        result = prepare()
    elif action == 'cleanup':
        if len(sys.argv) != 3:
            reject('BRIDGE_COMMAND_INVALID')
        root = checked_run_dir(sys.argv[2])
        safe_remove(root)
        result = {'ok': True, 'sourceRemoved': True}
    else:
        if len(sys.argv) != 3:
            reject('BRIDGE_COMMAND_INVALID')
        token = sys.argv[2]
        raw = sys.stdin.buffer.read(MAX_JSON + 1)
        if len(raw) > MAX_JSON:
            reject('BRIDGE_INPUT_BOUND')
        request = read_json(raw)
        if action == 'stage':
            ACTIVE_PHASE = 'stage'
            result = stage(token, request.get('role'), request.get('selectedFitSHA256'))
            if result is None:
                return
        else:
            ACTIVE_PHASE = 'evaluate'
            result = evaluate(token, request)
    sys.stdout.buffer.write(json_bytes(result))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        code = error.code if isinstance(error, (BridgeError,)) else getattr(error, 'code', None)
        if not isinstance(code, str) or not re.fullmatch(r'[A-Z0-9_]{1,64}', code):
            code = 'BRIDGE_FAILURE'
        diagnostic = safe_failure_diagnostic(error)
        result = {'ok': False, 'code': code, 'diagnostic': diagnostic}
        if LAST_SOURCE_HASHES is not None:
            result['sourceHashes'] = LAST_SOURCE_HASHES
        if LAST_DEPENDENCY_HASHES is not None:
            result['dependencyHashes'] = LAST_DEPENDENCY_HASHES
        sys.stdout.buffer.write(json.dumps(result, separators=(',', ':')).encode('utf-8'))
