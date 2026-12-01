"""One fixed first-party composition descriptor profile; no labels, fit or acquisition."""
import hashlib
import json
import math
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parents[1]
ELEMENT_SCHEMA = 'packages/contracts/schemas/v1/Element.schema.json'
ELEMENT_SCHEMA_SHA256 = 'e005776a04c5ff2114dc27bff74d624102b0243e1e2f24031a0fec1a46f0366a'
ELEMENT_CHECKOUT_SHA256 = '7de7527ac279d2409adce8bec327c7b3edd2cf4429b5d08a0899c44f23c3d6aa'
FEATURES = ('count-elements', 'stoich-L2', 'stoich-L3', 'stoich-L5', 'stoich-L7', 'stoich-L10', 'entropy-natural', 'mean-Z', 'sd-Z', 'min-Z', 'max-Z', 'range-Z', 'oxygen-fraction')
LIMITS = {'inputBytes': 32768, 'elements': 118, 'features': 32, 'amountDigits': 40, 'rationalBits': 16384, 'intermediateBits': 32768, 'gcdIterations': 200000, 'rationalOperations': 1024}
PROFILE = {'schemaVersion': 1, 'id': 'atomic-number-stoichiometry-v1', 'elementSchemaSHA256': ELEMENT_SCHEMA_SHA256,
           'elementSchemaCheckoutSHA256': ELEMENT_CHECKOUT_SHA256, 'elementSourceIdentity': 'git-lf-canonical-windows-crlf-exact-representation-only',
           'features': [{'id': name, 'unit': '1'} for name in FEATURES], 'basis': 'atom-count-ratio',
           'fractions': 'exact-positive-ratios-then-nearest-even-binary64', 'norms': 'max-scaled-Lp-powers-2-3-5-7-10',
           'entropy': 'negative-sum-f-times-natural-log-f', 'atomicStatistics': 'fraction-weighted-population-two-pass',
           'order': 'ascending-atomic-number', 'normalization': 'none-model-training-only-separate', 'limits': LIMITS}


class DescriptorError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Composition descriptor rejected')


def reject(code):
    raise DescriptorError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


PROFILE_SHA256 = hashlib.sha256(canonical(PROFILE).encode()).hexdigest()


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result: reject('DUPLICATE_JSON_KEY')
        result[key] = value
    return result


def element_order(raw):
    if type(raw) is not bytes or len(raw) > 16384 or hashlib.sha256(raw).hexdigest() not in (ELEMENT_SCHEMA_SHA256, ELEMENT_CHECKOUT_SHA256): reject('ELEMENT_SCHEMA_PIN')
    schema = json.loads(raw, object_pairs_hook=unique)
    elements = schema.get('enum')
    if type(elements) is not list or len(elements) != 118 or any(type(v) is not str for v in elements) or len(set(elements)) != 118: reject('ELEMENT_ENUM')
    if any(elements[z - 1] != name for name, z in [('H', 1), ('He', 2), ('C', 6), ('O', 8), ('Fe', 26), ('Og', 118)]): reject('ELEMENT_LANDMARK')
    return tuple(elements)


ELEMENTS = element_order((ROOT / ELEMENT_SCHEMA).read_bytes())
Z = {name: i + 1 for i, name in enumerate(ELEMENTS)}


def parse_input(text):
    if type(text) is not str or len(text) > LIMITS['inputBytes']: reject('INPUT_BOUND')
    try:
        raw = text.encode('utf-8')
        if len(raw) > LIMITS['inputBytes']: reject('INPUT_BOUND')
        value = json.loads(text, object_pairs_hook=unique, parse_constant=lambda _: reject('NONFINITE_JSON'))
    except (UnicodeError, json.JSONDecodeError, RecursionError): reject('JSON_INPUT')
    return descriptors(value)


def descriptors(value):
    if type(value) is not dict or set(value) != {'basis', 'basisStatus', 'elements'}: reject('CLOSED_FIELDS')
    if value['basis'] != 'atom-count-ratio' or value['basisStatus'] != 'exact': reject('COMPOSITION_BASIS_UNRESOLVED')
    rows = value['elements']
    if type(rows) is not list or not 1 <= len(rows) <= 118: reject('ELEMENT_COUNT')
    # Bounds/types are established before JSON encoding or integer allocation.
    seen, parsed = set(), []
    for row in rows:
        if type(row) is not dict or set(row) != {'element', 'amount'}: reject('ELEMENT_FIELDS')
        name, amount = row['element'], row['amount']
        if type(name) is not str or name not in Z or name in seen: reject('UNKNOWN_OR_DUPLICATE_ELEMENT')
        if type(amount) is not str or len(amount) > 81 or not re.fullmatch(r'[1-9][0-9]{0,39}(?:/[1-9][0-9]{0,39})?', amount): reject('POSITIVE_RATIONAL')
        seen.add(name); parts = amount.split('/'); parsed.append((Z[name], int(parts[0]), int(parts[1]) if len(parts) == 2 else 1))
    if len(canonical(value).encode()) > LIMITS['inputBytes']: reject('INPUT_BOUND')
    work = {'gcdIterations': 0, 'rationalOperations': 0}
    def reduce(n, d):
        work['rationalOperations'] += 1
        if work['rationalOperations'] > LIMITS['rationalOperations'] or n <= 0 or d <= 0 or max(n.bit_length(), d.bit_length()) > LIMITS['intermediateBits']: reject('RATIONAL_WORK_BOUND')
        a, b = n, d
        while b:
            work['gcdIterations'] += 1
            if work['gcdIterations'] > LIMITS['gcdIterations']: reject('RATIONAL_WORK_BOUND')
            a, b = b, a % b
        n, d = n // a, d // a
        if max(n.bit_length(), d.bit_length()) > LIMITS['rationalBits']: reject('RATIONAL_WORK_BOUND')
        return n, d
    entries = [(z, *reduce(n, d)) for z, n, d in sorted(parsed)]
    tn, td = 0, 1
    for _, n, d in entries:
        tn, td = reduce(tn * d + n * td, td * d)
    fractions = [nearest_fraction(*reduce(n * td, d * tn)) for _, n, d in entries]
    largest = max(fractions)
    norms = []
    for p in (2, 3, 5, 7, 10):
        total = 0.0
        for f in fractions: total += (f / largest) ** p
        norms.append(largest * total ** (1.0 / p))
    entropy, mean = 0.0, 0.0
    for (z, _, _), f in zip(entries, fractions): entropy -= f * math.log(f); mean += f * z
    variance = 0.0
    for (z, _, _), f in zip(entries, fractions): variance += f * (z - mean) ** 2
    oxygen = next((f for (z, _, _), f in zip(entries, fractions) if z == 8), 0.0)
    values = [len(entries), *norms, entropy, mean, math.sqrt(variance), entries[0][0], entries[-1][0], entries[-1][0] - entries[0][0], oxygen]
    if len(values) != 13 or any(not math.isfinite(v) or v < 0 or v > 118 for v in values): reject('NUMERICAL_RANGE')
    return tuple(0.0 if v == 0 else float(v) for v in values)


def nearest_fraction(n, d):
    """Exact nearest-even conversion for normalized positive fractions, not n/d float division."""
    if not 0 < n <= d: reject('NORMALIZED_FRACTION')
    exponent = n.bit_length() - d.bit_length()
    below_power = n < (d << exponent) if exponent >= 0 else (n << -exponent) < d
    if below_power: exponent -= 1
    if not -1022 <= exponent <= 0: reject('NORMALIZED_NUMERICAL_RANGE')
    q, r = divmod(n << (52 - exponent), d)
    if 2 * r > d or 2 * r == d and q % 2: q += 1
    if q == 1 << 53: q >>= 1; exponent += 1
    bits = ((exponent + 1023) << 52) | (q - (1 << 52))
    result = struct.unpack('>d', bits.to_bytes(8, 'big'))[0]
    if not 0 < result <= 1: reject('NORMALIZED_NUMERICAL_RANGE')
    return result
