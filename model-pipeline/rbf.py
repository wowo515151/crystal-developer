"""Bounded first-party numerical RBF primitives; no dataset, CLI or acquisition.

Gaussian definition checked against the primary scikit-learn RBF-kernel docs:
https://scikit-learn.org/stable/modules/generated/sklearn.metrics.pairwise.rbf_kernel.html
gamma = 1/(2*width**2). This is an explicit landmark basis, not Nyström whitening.
The unchanged first-party ridge solver supplies weighted normalized-basis fitting.
No descriptor semantics, source rights, scientific validity or model admission.
"""
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('cd_rbf_existing_ridge', ROOT / 'model-pipeline/ridge.py')
RIDGE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = RIDGE
SPEC.loader.exec_module(RIDGE)
LIMITS = {'dimensions': 32, 'landmarks': 16, 'rows': 512, 'bytes': 131072,
          'absolute': 1e100, 'minimumScale': 1e-100, 'maximumScale': 1e100,
          'scaled': 1e6, 'minimumWidth': 1e-6, 'maximumWidth': 1e6}
FORMAT = 'rbf-landmark-f64-v1'
SELECTION = 'train-only-target-blind-farthest-point-v1'
SEMANTICS = 'unassigned-vector-no-physical-domain'
OBJECTIVE = 'sum(w*(y-intercept-normalizedPhi*beta)^2)/sum(w)+lambda*sum(beta^2); unpenalized intercept'


class RbfError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Bounded numerical RBF request rejected')


def reject(code):
    raise RbfError(code)


def number(value, bound=1e100):
    if type(value) not in (int, float) or abs(value) > bound or not math.isfinite(value):
        reject('NUMERIC_RANGE')
    return float(value)


def positive(value, lower, upper):
    value = number(value, upper)
    if value < lower:
        reject('POSITIVE_RANGE')
    return value


def vector(value, dimension=None, bound=1e100):
    if (type(value) not in (list, tuple) or not 1 <= len(value) <= LIMITS['dimensions']
            or dimension is not None and len(value) != dimension):
        reject('VECTOR_SHAPE')
    return tuple(number(item, bound) for item in value)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def distance_squared(left, right):
    left = vector(left, bound=LIMITS['scaled'])
    right = vector(right, len(left), LIMITS['scaled'])
    total = 0.0
    for a, b in zip(left, right):
        delta = a - b
        total += delta * delta
    return total


def gaussian(left, right, width):
    width = positive(width, LIMITS['minimumWidth'], LIMITS['maximumWidth'])
    exponent = distance_squared(left, right) / (2.0 * width * width)
    # exp(-large) == 0 is a legitimate rounded basis value, never a physical zero.
    return math.exp(-exponent)


def landmarks(scaled_vectors, requested=16):
    if type(requested) is not int or not 1 <= requested <= LIMITS['landmarks']:
        reject('LANDMARK_COUNT')
    if type(scaled_vectors) not in (list, tuple) or not 1 <= len(scaled_vectors) <= LIMITS['rows']:
        reject('ROW_BOUND')
    dimension = len(vector(scaled_vectors[0], bound=LIMITS['scaled']))
    remaining = sorted(set(vector(row, dimension, LIMITS['scaled']) for row in scaled_vectors))
    chosen = [remaining.pop(0)]
    while remaining and len(chosen) < requested:
        # Lexicographically first candidate wins an exact distance tie.
        selected = max(range(len(remaining)), key=lambda index: min(distance_squared(remaining[index], center) for center in chosen))
        chosen.append(remaining.pop(selected))
    return tuple(chosen)


def normalize(raw, means, scales):
    means = vector(means)
    scales = vector(scales, len(means))
    for scale in scales:
        positive(scale, LIMITS['minimumScale'], LIMITS['maximumScale'])
    values = vector(raw, len(means))
    result = []
    for value, mean, scale in zip(values, means, scales):
        difference = value - mean
        item = difference / scale
        if not math.isfinite(item) or abs(item) > LIMITS['scaled'] or item == 0 and difference != 0:
            reject('NORMALIZATION_RANGE')
        result.append(item)
    return tuple(result)


def closed(value, fields):
    if type(value) is not dict or set(value) != set(fields):
        reject('CLOSED_FIELDS')
    return value


def validate_model(model):
    # Serialized artifacts are inert JSON, not Python objects or executable formats.
    try:
        text = json.dumps(model, allow_nan=False)
    except (ValueError, TypeError, OverflowError, RecursionError):
        reject('MODEL_JSON')
    if len(text.encode()) > LIMITS['bytes']:
        reject('MODEL_BYTE_BOUND')
    closed(model, ('schemaVersion', 'format', 'scope', 'descriptorSemantics', 'input', 'kernel', 'affine', 'output', 'training'))
    if (type(model['schemaVersion']) is not int or model['schemaVersion'] != 1 or model['format'] != FORMAT
            or model['scope'] != 'synthetic-numerical-foundation' or model['descriptorSemantics'] != SEMANTICS):
        reject('MODEL_FORMAT_SCOPE')
    source = closed(model['input'], ('dimensions', 'means', 'scales', 'supportBounds'))
    dimension = source['dimensions']
    if type(dimension) is not int or not 1 <= dimension <= LIMITS['dimensions']:
        reject('DIMENSION_BOUND')
    means = vector(source['means'], dimension)
    scales = vector(source['scales'], dimension)
    for value in scales:
        positive(value, LIMITS['minimumScale'], LIMITS['maximumScale'])
    if type(source['supportBounds']) not in (list, tuple) or len(source['supportBounds']) != dimension:
        reject('SUPPORT_SHAPE')
    for mean, raw in zip(means, source['supportBounds']):
        bound = closed(raw, ('min', 'max'))
        low, high = number(bound['min']), number(bound['max'])
        if not low <= mean <= high:
            reject('SUPPORT_MEAN')
    kernel = closed(model['kernel'], ('width', 'centres', 'selection'))
    positive(kernel['width'], LIMITS['minimumWidth'], LIMITS['maximumWidth'])
    if kernel['selection'] != SELECTION or type(kernel['centres']) not in (list, tuple) or not 1 <= len(kernel['centres']) <= LIMITS['landmarks']:
        reject('LANDMARK_SHAPE')
    centers = tuple(vector(row, dimension, LIMITS['scaled']) for row in kernel['centres'])
    if len(set(centers)) != len(centers):
        reject('DUPLICATE_LANDMARK')
    for center in centers:
        for i, value in enumerate(center):
            bound = source['supportBounds'][i]
            if value < (bound['min'] - means[i]) / scales[i] or value > (bound['max'] - means[i]) / scales[i]:
                reject('LANDMARK_OUT_OF_SUPPORT')
    affine = closed(model['affine'], ('means', 'scales', 'weights', 'intercept'))
    for key in ('means', 'scales', 'weights'):
        values = vector(affine[key], len(centers))
        if key == 'means' and any(not 0 <= value <= 1 for value in values):
            reject('BASIS_MEAN')
        if key == 'scales':
            for value in values:
                positive(value, LIMITS['minimumScale'], LIMITS['maximumScale'])
    number(affine['intercept'])
    output = closed(model['output'], ('dimensions', 'unit', 'minimum', 'maximum'))
    if type(output['dimensions']) is not int or output['dimensions'] != 1 or output['unit'] != 'unassigned':
        reject('OUTPUT_SCOPE')
    if number(output['minimum']) > number(output['maximum']):
        reject('OUTPUT_BOUNDS')
    training = closed(model['training'], ('rows', 'uniqueVectors', 'requestedLandmarks', 'vectorSHA256', 'fittingSHA256', 'regularization', 'baseline', 'objective', 'objectiveValue', 'relativeResidual'))
    for key in ('rows', 'uniqueVectors'):
        if type(training[key]) is not int or not 1 <= training[key] <= LIMITS['rows']:
            reject('TRAINING_COUNT')
    requested = training['requestedLandmarks']
    if (type(requested) is not int or not 1 <= requested <= LIMITS['landmarks']
            or training['uniqueVectors'] > training['rows'] or len(centers) != min(requested, training['uniqueVectors'])):
        reject('TRAINING_LANDMARK_COUNT')
    for key in ('vectorSHA256', 'fittingSHA256'):
        value = training[key]
        if type(value) is not str or len(value) != 64 or any(c not in '0123456789abcdef' for c in value):
            reject('TRAINING_HASH')
    positive(training['regularization'], 1e-6, 1e6)
    number(training['baseline'])
    positive(training['objectiveValue'], 0, 1e300)
    positive(training['relativeResidual'], 0, RIDGE.B['maximumRelativeResidual'])
    if training['objective'] != OBJECTIVE:
        reject('OBJECTIVE_SCOPE')
    return model


def fit(raw, *, width=1.0, regularization=0.1, requested_landmarks=16, output_bounds=(-1e100, 1e100)):
    """Caller-authorized in-memory numerical rows only; no data source or selection."""
    width = positive(width, LIMITS['minimumWidth'], LIMITS['maximumWidth'])
    regularization = positive(regularization, 1e-6, 1e6)
    if type(raw) not in (list, tuple) or not 1 <= len(raw) <= LIMITS['rows']:
        reject('ROW_BOUND')
    data, dimension = [], None
    for row in raw:
        closed(row, ('vector', 'target', 'weight'))
        x = vector(row['vector'], dimension)
        dimension = len(x)
        data.append((x, number(row['target']), positive(row['weight'], 1e-12, 1e6)))
    data.sort(key=lambda row: (row[0], row[2], row[1]))
    x, y, weights = tuple(row[0] for row in data), tuple(row[1] for row in data), tuple(row[2] for row in data)
    normalized_weights = tuple(value / math.fsum(weights) for value in weights)
    means = tuple(x[0][j] if all(row[j] == x[0][j] for row in x) else math.fsum(RIDGE.product(w, row[j]) for row, w in zip(x, normalized_weights)) for j in range(dimension))
    scales = []
    for j, mean in enumerate(means):
        variance = math.fsum(RIDGE.product(w, RIDGE.product(row[j] - mean, row[j] - mean)) for row, w in zip(x, normalized_weights))
        scales.append(positive(math.sqrt(variance), LIMITS['minimumScale'], LIMITS['maximumScale']) if variance else 1.0)
    scaled = tuple(normalize(row, means, scales) for row in x)
    centers = landmarks(scaled, requested_landmarks)
    basis = tuple(tuple(gaussian(row, center, width) for center in centers) for row in scaled)
    fitted = RIDGE.fit_weighted(basis, y, weights, regularization)
    if type(output_bounds) not in (tuple, list) or len(output_bounds) != 2:
        reject('OUTPUT_BOUNDS')
    model = {'schemaVersion': 1, 'format': FORMAT, 'scope': 'synthetic-numerical-foundation', 'descriptorSemantics': SEMANTICS,
        'input': {'dimensions': dimension, 'means': list(means), 'scales': scales,
                  'supportBounds': [{'min': min(row[j] for row in x), 'max': max(row[j] for row in x)} for j in range(dimension)]},
        'kernel': {'width': width, 'centres': [list(row) for row in centers], 'selection': SELECTION},
        'affine': {'means': list(fitted.means), 'scales': list(fitted.scales), 'weights': list(fitted.coefficients), 'intercept': fitted.intercept},
        'output': {'dimensions': 1, 'unit': 'unassigned', 'minimum': number(output_bounds[0]), 'maximum': number(output_bounds[1])},
        'training': {'rows': len(data), 'uniqueVectors': len(set(x)), 'requestedLandmarks': requested_landmarks,
            'vectorSHA256': digest(sorted(set(x))), 'fittingSHA256': digest(data), 'regularization': regularization,
            'baseline': fitted.baseline, 'objective': OBJECTIVE, 'objectiveValue': fitted.objective, 'relativeResidual': fitted.relative_residual}}
    return validate_model(model)


def evaluate(model, raw):
    validate_model(model)
    source, kernel, affine = model['input'], model['kernel'], model['affine']
    values = vector(raw, source['dimensions'])
    if any(value < bound['min'] or value > bound['max'] for value, bound in zip(values, source['supportBounds'])):
        return {'status': 'abstained', 'reason': 'INPUT_OUT_OF_SUPPORT', 'scientificAdmission': False, 'nativeAdmission': False}
    try:
        scaled = normalize(values, source['means'], source['scales'])
        basis = tuple(gaussian(scaled, center, kernel['width']) for center in kernel['centres'])
        value = affine['intercept']
        for i, item in enumerate(basis):
            difference = item - affine['means'][i]
            normalized = difference / affine['scales'][i]
            if normalized == 0 and difference != 0:
                reject('NUMERIC_UNDERFLOW')
            value += RIDGE.product(affine['weights'][i], normalized)
            if not math.isfinite(value):
                reject('AFFINE_NUMERIC_RANGE')
        if abs(value) > LIMITS['absolute'] or not model['output']['minimum'] <= value <= model['output']['maximum']:
            reject('OUTPUT_NUMERIC_OR_DECLARED_RANGE')
    except (RbfError, RIDGE.RidgeError) as error:
        return {'status': 'abstained', 'reason': error.code, 'scientificAdmission': False, 'nativeAdmission': False}
    return {'status': 'evaluated', 'value': value, 'basis': list(basis), 'scientificAdmission': False, 'nativeAdmission': False}
