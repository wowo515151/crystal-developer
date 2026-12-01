"""Bounded first-party numerical primitives. No dataset, network, subprocess or CLI."""
from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from fractions import Fraction
import hashlib
import json
import math
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
POLICY_SHA256 = '3bfe66e0f7584850f7402881255404545199a644ab19bd022db341999b9acd76'


class RidgeError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Bounded ridge preparation rejected')


def reject(code):
    raise RidgeError(code)


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            reject('DUPLICATE_POLICY_KEY')
        result[key] = value
    return result


def validate_policy(policy):
    text = json.dumps(policy, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)
    if hashlib.sha256(text.encode()).hexdigest() != POLICY_SHA256:
        reject('TRAINING_POLICY_MISMATCH')


def load_policy():
    raw = (ROOT / 'model-pipeline/formation-training-policy.json').read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    value = json.loads(raw.decode('utf-8'), object_pairs_hook=_unique)
    validate_policy(value)
    return value


POLICY = load_policy()
ELEMENTS = tuple(POLICY['elements'])
B = POLICY['bounds']
C = POLICY['engineeringCriteria']


def number(value):
    if type(value) not in (int, float) or abs(value) > B['absoluteNumericInput'] or not math.isfinite(value):
        reject('NUMERIC_INPUT')
    return float(value)


def computed(value):
    if not math.isfinite(value):
        reject('NUMERIC_OVERFLOW')
    return value


def total(values):
    try:
        return computed(math.fsum(values))
    except OverflowError:
        reject('NUMERIC_OVERFLOW')


def product(a, b):
    result = computed(a * b)
    if result == 0 and a != 0 and b != 0:
        reject('NUMERIC_UNDERFLOW')
    return result


@dataclass(frozen=True)
class Fit:
    means: tuple
    scales: tuple
    coefficients: tuple
    intercept: float
    baseline: float
    feature_bounds: tuple
    regularization: float
    objective: float
    relative_residual: float


@dataclass(frozen=True)
class Row:
    observation: str
    counts: tuple
    target: float


@dataclass(frozen=True)
class Candidate:
    mode: str
    fit: Fit
    training_ids: frozenset
    training_compositions: frozenset
    selection_ids: frozenset = frozenset()
    selection_compositions: frozenset = frozenset()


@dataclass(frozen=True)
class Calibrated:
    candidate: Candidate
    half_width: float
    rank: int
    calibration_total: int
    calibration_available: int
    calibration_ids: frozenset
    calibration_compositions: frozenset


def normalize_counts(counts):
    if (not isinstance(counts, (list, tuple)) or len(counts) != len(ELEMENTS)
            or any(type(value) is not int or value < 0 for value in counts)):
        reject('COMPOSITION_COUNTS')
    count_sum = sum(counts)
    species = sum(value > 0 for value in counts)
    if (not 0 < count_sum <= POLICY['domain']['maximumCountSum'] or counts[0] == 0
            or not POLICY['domain']['minimumElements'] <= species <= POLICY['domain']['maximumElements']):
        reject('COMPOSITION_DOMAIN')
    divisor = math.gcd(*counts)
    return tuple(value // divisor for value in counts)


def feature_vector(counts, mode):
    counts = normalize_counts(counts)
    if mode not in POLICY['featureGrid']:
        reject('FEATURE_PROFILE')
    count_sum = sum(counts)
    # Small exact integer counts/reduced fractions match the native rational-to-f64 boundary.
    fractions = tuple(float(Fraction(value, count_sum)) for value in counts)
    return fractions if mode == 'fractions' else fractions + tuple(float(value > 0) for value in counts)


def rows(raw):
    if not isinstance(raw, (list, tuple)) or not 1 <= len(raw) <= B['rows']:
        reject('ROW_BOUND')
    result, seen = [], set()
    for value in raw:
        if (type(value) is not dict or set(value) != {'id', 'counts', 'target'}
                or type(value['id']) is not str or not re.fullmatch('[A-Za-z0-9:_.@/-]{1,160}', value['id'])
                or value['id'] in seen):
            reject('OBSERVATION_ID')
        seen.add(value['id'])
        result.append(Row(value['id'], normalize_counts(value['counts']), number(value['target'])))
    return tuple(sorted(result, key=lambda value: (value.counts, value.observation)))


def composition_weights(data):
    counts = Counter(value.counts for value in data)
    return tuple(1.0 / counts[value.counts] for value in data)


def _solve(matrix, rhs):
    dimension = len(rhs)
    work = [list(row) + [rhs[index]] for index, row in enumerate(matrix)]
    norm = max(total(abs(value) for value in row) for row in matrix)
    for column in range(dimension):
        pivot = max(range(column, dimension), key=lambda row: abs(work[row][column]))
        if abs(work[pivot][column]) <= B['minimumRelativePivot'] * max(1.0, norm):
            reject('SINGULAR_OR_ILL_CONDITIONED_SYSTEM')
        work[column], work[pivot] = work[pivot], work[column]
        for row in range(column + 1, dimension):
            factor = computed(work[row][column] / work[column][column])
            work[row][column] = 0.0
            for j in range(column + 1, dimension + 1):
                work[row][j] = computed(work[row][j] - product(factor, work[column][j]))
    solution = [0.0] * dimension
    for row in range(dimension - 1, -1, -1):
        solution[row] = computed((work[row][-1] - total(product(work[row][j], solution[j]) for j in range(row + 1, dimension))) / work[row][row])
    residual = max(abs(total(product(value, solution[j]) for j, value in enumerate(row)) - rhs[index]) for index, row in enumerate(matrix))
    denominator = computed(norm * max(abs(value) for value in solution) + max(abs(value) for value in rhs))
    relative = residual / denominator if denominator else residual
    if relative > B['maximumRelativeResidual']:
        reject('LINEAR_SYSTEM_RESIDUAL')
    return tuple(solution), relative


def fit_weighted(matrix, targets, weights, regularization):
    """Generic synthetic/reference primitive; caller supplies in-memory numeric arrays."""
    if not isinstance(matrix, (list, tuple)) or not 1 <= len(matrix) <= B['rows']:
        reject('ROW_BOUND')
    dimension = len(matrix[0]) if isinstance(matrix[0], (list, tuple)) else 0
    if not 1 <= dimension <= B['features'] or len(matrix) * dimension * dimension > B['fitWork']:
        reject('FIT_WORK_BOUND')
    if (not isinstance(targets, (list, tuple)) or not isinstance(weights, (list, tuple))
            or len(targets) != len(matrix) or len(weights) != len(matrix)):
        reject('FIT_SHAPE')
    x = []
    for row in matrix:
        if not isinstance(row, (list, tuple)) or len(row) != dimension:
            reject('FIT_SHAPE')
        x.append(tuple(number(value) for value in row))
    y, w = tuple(number(value) for value in targets), tuple(number(value) for value in weights)
    if any(not B['minimumWeight'] <= value <= B['maximumWeight'] for value in w):
        reject('WEIGHT_BOUND')
    lam = number(regularization)
    if not 0 <= lam <= 1000000:
        reject('REGULARIZATION_BOUND')
    weight_sum = total(w)
    normalized = tuple(value / weight_sum for value in w)
    means = tuple(x[0][j] if all(row[j] == x[0][j] for row in x)
                  else total(product(weight, row[j]) for row, weight in zip(x, normalized)) for j in range(dimension))
    scales = []
    for j, mean in enumerate(means):
        differences = [row[j] - mean for row in x]
        variance = total(product(weight, product(value, value)) for value, weight in zip(differences, normalized))
        scales.append(math.sqrt(variance) if variance else 1.0)
    scaled = [tuple(computed((value - means[j]) / scales[j]) for j, value in enumerate(row)) for row in x]
    z_means = tuple(total(product(weight, row[j]) for row, weight in zip(scaled, normalized)) for j in range(dimension))
    baseline = total(product(weight, value) for weight, value in zip(normalized, y))
    centered = [tuple(value - z_means[j] for j, value in enumerate(row)) for row in scaled]
    a = [[total(product(weight, product(row[j], row[k])) for row, weight in zip(centered, normalized)) + (lam if j == k else 0.0)
          for k in range(dimension)] for j in range(dimension)]
    b = [total(product(weight, product(row[j], value - baseline)) for row, value, weight in zip(centered, y, normalized)) for j in range(dimension)]
    coefficients, relative = _solve(a, b)
    intercept = computed(baseline - total(product(value, z_means[j]) for j, value in enumerate(coefficients)))
    errors = []
    for vector, value in zip(scaled, y):
        prediction = intercept
        for coefficient, item in zip(coefficients, vector):
            prediction = computed(prediction + product(coefficient, item))
        errors.append(value - prediction)
    objective = computed(total(product(weight, product(error, error)) for weight, error in zip(normalized, errors)) + lam * total(product(value, value) for value in coefficients))
    bounds = tuple((min(row[j] for row in x), max(row[j] for row in x)) for j in range(dimension))
    return Fit(means, tuple(scales), coefficients, intercept, baseline, bounds, lam, objective, relative)


def fit_candidate(data, mode, regularization):
    data = tuple(sorted(data, key=lambda row: (row.counts, row.observation)))
    fit = fit_weighted(tuple(feature_vector(row.counts, mode) for row in data), tuple(row.target for row in data), composition_weights(data), regularization)
    return Candidate(mode, fit, frozenset(row.observation for row in data), frozenset(row.counts for row in data))


def predict(candidate, counts):
    try:
        vector = feature_vector(counts, candidate.mode)
        fit = candidate.fit
        if any(value < bound[0] or value > bound[1] for value, bound in zip(vector, fit.feature_bounds)):
            return {'status': 'abstained', 'reason': 'FEATURE_OUT_OF_DOMAIN'}
        value = fit.intercept
        for index, item in enumerate(vector):
            scaled = computed((item - fit.means[index]) / fit.scales[index])
            value = computed(value + product(fit.coefficients[index], scaled))
    except RidgeError as error:
        return {'status': 'abstained', 'reason': error.code}
    if not POLICY['predictionBounds']['minimum'] <= value <= POLICY['predictionBounds']['maximum']:
        return {'status': 'abstained', 'reason': 'PREDICTION_NUMERIC_OR_PHYSICAL_RANGE'}
    return {'status': 'predicted', 'value': value}


def _disjoint(data, ids, compositions):
    if any(row.observation in ids or row.counts in compositions for row in data):
        reject('PARTITION_ID_OR_COMPOSITION_OVERLAP')


def metrics(candidate, data, half_width=None):
    if half_width is not None:
        half_width = number(half_width)
        if half_width < 0:
            reject('NEGATIVE_INTERVAL_WIDTH')
    by_composition = defaultdict(list)
    for row in data:
        by_composition[row.counts].append(row)
    available_errors, baseline_errors, covered, observation_coverage, ranking = [], [], [], [], []
    abstentions = Counter()
    for composition, group in sorted(by_composition.items()):
        prediction = predict(candidate, composition)
        baseline_errors.append(total(abs(row.target - candidate.fit.baseline) for row in group) / len(group))
        if prediction['status'] != 'predicted':
            abstentions[prediction['reason']] += 1
            continue
        value = prediction['value']
        available_errors.append(total(abs(row.target - value) for row in group) / len(group))
        if half_width is not None:
            statuses = [abs(row.target - value) <= half_width for row in group]
            covered.append(float(all(statuses)))
            observation_coverage.append(sum(statuses) / len(group))
        ranking.append((composition, total(row.target for row in group) / len(group), value))
    population = len(by_composition)
    if not population:
        reject('EMPTY_METRIC_POPULATION')
    unavailable = population - len(available_errors)
    result = {'compositions': population, 'available': len(available_errors), 'abstentions': dict(sorted(abstentions.items())),
        'availability': len(available_errors) / population,
        'mae': total(available_errors) / len(available_errors) if available_errors else None,
        'baselineMAEAll': total(baseline_errors) / population,
        'penalizedMAE': (total(available_errors) + unavailable * C['unavailablePenalty']) / population,
        'intervalCoverage': total(covered) / len(covered) if covered else None,
        'intervalObservationCoverage': total(observation_coverage) / len(observation_coverage) if observation_coverage else None}
    # Composition choice and bounded pair enumeration precede the target-margin test.
    panel = sorted(ranking, key=lambda value: hashlib.sha256(str(value[0]).encode()).hexdigest())[:B['rankingCompositions']]
    pairs = eligible = correct = 0
    for i, left in enumerate(panel):
        for right in panel[i + 1:]:
            if pairs >= B['rankingPairs']:
                break
            pairs += 1
            difference = left[1] - right[1]
            if abs(difference) >= C['rankingMargin']:
                eligible += 1
                correct += difference * (left[2] - right[2]) > 0
        if pairs >= B['rankingPairs']:
            break
    result['ranking'] = {'sampledPairs': pairs, 'eligiblePairs': eligible, 'correct': correct,
                         'accuracy': correct / eligible if eligible else None}
    return result


def select_candidate(training, selection):
    _disjoint(selection, frozenset(row.observation for row in training), frozenset(row.counts for row in training))
    choices = []
    for mode in POLICY['featureGrid']:
        for regularization in POLICY['lambdaGrid']:
            candidate = fit_candidate(training, mode, regularization)
            observed = metrics(candidate, selection)
            if observed['availability'] >= C['minimumAvailability']:
                choices.append((observed['penalizedMAE'], len(choices), candidate))
    if not choices:
        reject('NO_SELECTION_CANDIDATE_WITH_COVERAGE')
    candidate = min(choices, key=lambda value: (value[0], value[1]))[2]
    return replace(candidate, selection_ids=frozenset(row.observation for row in selection), selection_compositions=frozenset(row.counts for row in selection))


def finite_sample_quantile(residuals, numerator=1, denominator=10):
    if (not isinstance(residuals, (list, tuple)) or not 1 <= len(residuals) <= B['rows']
            or type(numerator) is not int or type(denominator) is not int or not 0 < numerator < denominator <= 1000000):
        reject('QUANTILE_SHAPE')
    values = sorted(number(value) for value in residuals)
    if values[0] < 0:
        reject('NEGATIVE_RESIDUAL')
    rank = ((len(values) + 1) * (denominator - numerator) + denominator - 1) // denominator
    if rank > len(values):
        reject('QUANTILE_RANK_UNAVAILABLE')
    return values[rank - 1], rank


def calibrate(candidate, calibration):
    _disjoint(calibration, candidate.training_ids | candidate.selection_ids, candidate.training_compositions | candidate.selection_compositions)
    groups = defaultdict(list)
    for row in calibration:
        groups[row.counts].append(row)
    residuals = []
    for composition, group in sorted(groups.items()):
        prediction = predict(candidate, composition)
        if prediction['status'] == 'predicted':
            residuals.append(max(abs(row.target - prediction['value']) for row in group))
    if not groups or len(residuals) / len(groups) < C['minimumAvailability']:
        reject('CALIBRATION_AVAILABILITY')
    q, rank = finite_sample_quantile(residuals, POLICY['calibration']['alphaNumerator'], POLICY['calibration']['alphaDenominator'])
    return Calibrated(candidate, q, rank, len(groups), len(residuals), frozenset(row.observation for row in calibration), frozenset(row.counts for row in calibration))


def _minimum(data, name):
    if len({row.counts for row in data}) < POLICY['minimumCompositions'][name]:
        reject('PREFIT_POPULATION_PROFILE_DECISION_REQUIRED')


def prepare(training_raw, selection_raw, calibration_raw):
    validate_policy(POLICY)
    training, selection, calibration = rows(training_raw), rows(selection_raw), rows(calibration_raw)
    for name, data in [('training', training), ('selection', selection), ('calibration', calibration)]:
        _minimum(data, name)
    _disjoint(selection, frozenset(row.observation for row in training), frozenset(row.counts for row in training))
    _disjoint(calibration, frozenset(row.observation for row in training + selection), frozenset(row.counts for row in training + selection))
    return calibrate(select_candidate(training, selection), calibration)


def evaluate(prepared, evaluation_raw):
    validate_policy(POLICY)
    data = rows(evaluation_raw)
    _minimum(data, 'evaluation')
    candidate = prepared.candidate
    _disjoint(data, candidate.training_ids | candidate.selection_ids | prepared.calibration_ids,
              candidate.training_compositions | candidate.selection_compositions | prepared.calibration_compositions)
    observed = metrics(candidate, data, prepared.half_width)
    baseline = observed['baselineMAEAll']
    checks = {'availability': observed['availability'] >= C['minimumAvailability'],
        'absoluteMAE': observed['mae'] is not None and observed['mae'] <= C['maximumMAE'],
        'baselineImprovement': baseline > 0 and observed['penalizedMAE'] <= (1 - C['minimumRelativeImprovement']) * baseline,
        'intervalWidth': prepared.half_width <= C['maximumIntervalHalfWidth'],
        'intervalCoverage': observed['intervalCoverage'] is not None and observed['intervalCoverage'] >= C['minimumIntervalCoverage'],
        'rankingPopulation': observed['ranking']['eligiblePairs'] >= C['minimumRankingPairs'],
        'rankingAccuracy': observed['ranking']['accuracy'] is not None and observed['ranking']['accuracy'] >= C['minimumRankingAccuracy']}
    failures = [name for name, passed in checks.items() if not passed]
    return {'state': 'engineering-criteria-passed' if not failures else 'engineering-criteria-failed', 'metrics': observed,
            'failedCriteria': failures, 'scientificAdmission': False, 'browserEquivalence': 'not-observed'}


def _digest(value):
    if type(value) is not str or not re.fullmatch('[a-f0-9]{64}', value):
        reject('NATIVE_HASH_REQUIRED')


def identity_table(rights_sha256):
    _digest(rights_sha256)
    return {'schemaVersion': 1, 'id': 'formation:element-identity', 'version': '1.0.0', 'rightsSHA256': rights_sha256,
        'fields': [{'id': 'is_' + element, 'unit': '1'} for element in ELEMENTS],
        'elements': [{'element': element, 'values': [int(element == other) for other in ELEMENTS]} for element in ELEMENTS]}


def feature_content(candidate, table_sha256):
    _digest(table_sha256)
    specs = [{'id': 'fraction:' + element, 'kind': 'element_mean', 'field': 'is_' + element, 'unit': '1'} for element in ELEMENTS]
    if candidate.mode == 'fractions-and-presence':
        specs += [{'id': 'present:' + element, 'kind': 'element_max', 'field': 'is_' + element, 'unit': '1'} for element in ELEMENTS]
    result = {'id': 'formation:identity-' + candidate.mode, 'version': '1.0.0', 'tableSHA256': table_sha256,
        'specs': specs, 'means': list(candidate.fit.means), 'scales': list(candidate.fit.scales), 'missing': 'abstain'}
    if len(json.dumps(result, allow_nan=False).encode()) > B['metadataBytes']:
        reject('FEATURE_EXPORT_BOUND')
    return result


def coefficients(candidate, native_features_sha256):
    """Hash must come from the existing native canonicalizer, not Python JSON floats."""
    _digest(native_features_sha256)
    result = {'schemaVersion': 1, 'featuresSHA256': native_features_sha256, 'outputIds': ['formation-energy'],
        'weights': [list(candidate.fit.coefficients)], 'intercepts': [candidate.fit.intercept]}
    if len(json.dumps(result, allow_nan=False).encode()) > B['coefficientBytes']:
        reject('COEFFICIENT_EXPORT_BOUND')
    return result
