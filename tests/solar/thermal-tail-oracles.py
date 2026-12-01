"""Independent stdlib Fraction/upward-float and 90-digit Decimal tail fixtures.
No native BigInt implementation, acquisition, scientific data or third-party code.
"""
from decimal import Decimal, localcontext
from fractions import Fraction
import json
import math
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[2]
DESTINATION = ROOT / 'tests/solar/thermal-tail-oracles.json'
Q, K, H, C = map(Fraction, ('1.602176634e-19', '1.380649e-23', '6.62607015e-34', '299792458'))


def hex_float(value):
    return struct.pack('>d', value).hex()


def upward(value):
    result = float(value)
    if Fraction.from_float(result) < value:
        result = math.nextafter(result, math.inf)
    return result


def ratio(value):
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def true_tail(x):
    # 1/(exp(x)-1)=sum_{m>=1} exp(-m*x); integrate each nonnegative term.
    z, power, total = (-x).exp(), Decimal(1), Decimal(0)
    for m in range(1, 8193):
        power *= z
        j = Decimal(m)
        total += power * (x*x/j + 2*x/(j*j) + 2/(j*j*j))
        following = Decimal(m + 1)
        remainder = power*z/(1-z) * (x*x/following + 2*x/(following*following) + 2/(following**3))
        if remainder < abs(total) * Decimal('1e-100'):
            return total, remainder, m
    raise ValueError('Decimal series work bound')


def generate():
    grid = [(t, e) for t in (100.0, 300.0, 1000.0) for e in (0.01, 0.1, 1.0, 20.0)]
    # Exact dyadic hand fixture: x0=1, D=1, polynomial=5, B=40*q*(kT)^3/(h^3*c^2).
    hand_t, hand_e = 8010883170 / 16777216, 1380649 / 33554432
    grid += [(hand_t, math.nextafter(hand_e, 0)), (hand_t, hand_e), (hand_t, math.nextafter(hand_e, math.inf))]
    cases = []
    with localcontext() as context:
        context.prec = 115
        pi = Decimal('3.141592653589793238462643383279502884197169399375105820974944592307816406286208998628034825342117068')
        for t, e in grid:
            tf, ef = Fraction.from_float(t), Fraction.from_float(e)
            x = ef * Q / (K * tf)
            floor = x.numerator // x.denominator
            denominator = Fraction(2 ** floor - 1) if floor >= 1 else x
            coarse = 8 * Q * (K * tf) ** 3 / (H ** 3 * C ** 2) * (x*x + 2*x + 2) / denominator
            xd = Decimal(x.numerator) / Decimal(x.denominator)
            integral, remainder, terms = true_tail(xd)
            factor = 2*pi * Decimal(Q.numerator)/Decimal(Q.denominator) * (Decimal(K.numerator)/Decimal(K.denominator)*Decimal.from_float(t))**3 / ((Decimal(H.numerator)/Decimal(H.denominator))**3 * Decimal(299792458)**2)
            current = factor * integral
            with localcontext() as output:
                output.prec = 90
                true90, remainder90 = str(+current), str(+(factor * remainder))
            cases.append({'temperatureK': t, 'cutoffEV': e, 'floorX0': floor, 'x0Rational': ratio(x),
                'exactCoarseUpper': ratio(coarse), 'upwardBits': hex_float(upward(coarse)),
                'blackbodyTail90': true90, 'seriesRemainderEstimate90': remainder90, 'seriesTerms': terms,
                'handX0EqualsOne': t == hand_t and e == hand_e})
    minimum_normal = Fraction(1, 2**1022)
    maximum = Fraction.from_float(sys.float_info.max)
    rounding = [('one', Fraction(1)), ('one-third', Fraction(1, 3)), ('one-halfway-up', Fraction(2**53+1, 2**53)),
        ('carry-to-two', Fraction(2**54-1, 2**53)), ('minimum-normal', minimum_normal),
        ('just-below-normal', minimum_normal-Fraction(1, 2**1075)), ('just-above-normal', minimum_normal+Fraction(1, 2**1100)),
        ('minimum-subnormal', Fraction(1, 2**1074)), ('half-minimum-subnormal', Fraction(1, 2**1075)),
        ('deep-underflow', Fraction(1, 2**4095)), ('large-normal', Fraction(2**1023)), ('maximum-finite', maximum)]
    return {'schema': 1, 'scope': 'independent-synthetic-math-only-no-source-adoption-or-SLME-certificate',
        'precision': 90, 'cases': cases, 'rounding': [{'name': name, **ratio(value), 'upwardBits': hex_float(upward(value))} for name, value in rounding]}


if __name__ == '__main__':
    text = json.dumps(generate(), indent=2, allow_nan=False) + '\n'
    if sys.argv[1:] == ['--check']:
        if DESTINATION.read_text(encoding='utf-8') != text:
            raise SystemExit('THERMAL_TAIL_ORACLE_MISMATCH')
    elif sys.argv[1:] == []:
        DESTINATION.write_text(text, encoding='utf-8')
    else:
        raise SystemExit('NO_ORACLE_OPTIONS')
