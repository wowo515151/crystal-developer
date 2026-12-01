"""First-party Decimal response references; no network or upstream code."""
from decimal import Decimal, localcontext
import json
from pathlib import Path
import sys


def generate():
    with localcontext() as context:
        context.prec = 50
        q, h, c = Decimal('1.602176634e-19'), Decimal('6.62607015e-34'), Decimal('299792458')
        rows = []
        for nm, percent, reported in [('620', '76.6', '0.38'), ('970', '43.4', '0.34')]:
            result = Decimal(percent) / 100 * q * Decimal(nm) * Decimal('1e-9') / (h * c)
            difference = abs(result - Decimal(reported))
            assert difference < Decimal('0.005')
            rows.append({'wavelengthNm': nm, 'eqePercent': percent, 'reportedResponsivityAW': reported,
                         'calculatedResponsivityAW': str(result), 'absoluteDisplayDifferenceAW': str(difference)})
        return {'schema': 1, 'precision': 50, 'scope': 'SI arithmetic reference only; source admission and experimental uncertainty remain separate',
                'displayToleranceAW': '0.005', 'arithmeticRelativeTolerance': '2e-12', 'rows': rows}


if __name__ == '__main__':
    result = json.dumps(generate(), indent=2, allow_nan=False) + '\n'
    destination = Path(__file__).with_name('oracles.json')
    if sys.argv[1:] == ['--check']:
        if destination.read_text(encoding='utf-8') != result:
            raise SystemExit('DETECTOR_REFERENCE_ORACLE_MISMATCH')
    elif sys.argv[1:] == []:
        destination.write_text(result, encoding='utf-8')
    else:
        raise SystemExit('DETECTOR_REFERENCE_ORACLE_OPTIONS')
