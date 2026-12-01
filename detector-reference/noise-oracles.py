"""Independent 90-digit stdlib Decimal arithmetic, no production implementation imports.

These are conditional engineering calculations from displayed manufacturer facts,
not experimental uncertainty estimates or independent measurements of current ASD.
"""
from decimal import Decimal, localcontext
from pathlib import Path
import argparse
import json


def calculate():
    with localcontext() as context:
        context.prec = 90
        D = Decimal
        # Fixed primary-source values. Deliberately do not consume the production
        # fixture so that a changed fixture cannot change its own expected values.
        peak_nep, peak_r, example_r = D('9.4e-15'), D('0.6'), D('0.4')
        bandwidth = D('100000')
        current_asd = peak_nep * peak_r
        nep = peak_nep * peak_r / example_r
        rounded_intermediate_nep = D('14e-15')
        h, c, q = D('6.62607015e-34'), D('299792458'), D('1.602176634e-19')
        values = {
            'equivalentCurrentASD': current_asd,
            'exactTransferredNEP': nep,
            'exactRMSCurrent': current_asd * bandwidth.sqrt(),
            'exactRMSPower': nep * bandwidth.sqrt(),
            'publishedIntermediateRMSPower': rounded_intermediate_nep * bandwidth.sqrt(),
            'nepDisplayDifference': abs(nep - rounded_intermediate_nep),
            'powerDisplayDifferenceAfterIntermediateRounding': abs(rounded_intermediate_nep * bandwidth.sqrt() - D('4.4e-12')),
            'powerDisplayDifferenceWithoutIntermediateRounding': abs(nep * bandwidth.sqrt() - D('4.4e-12')),
            'eqe600Nm': example_r * h * c / (q * D('600e-9')),
            'eqe960Nm': peak_r * h * c / (q * D('960e-9')),
            'guideRectangleAreaM2': D('2.4e-3') * D('2.8e-3'),
            'datasheetEffectiveAreaM2': D('6.6e-6'),
            # Area-unit convention control only; not a S1223 detectivity claim.
            'conditionalJonesOneCm2': D(1) / nep,
            'conditionalJonesQuarterCm2': D('0.25').sqrt() / nep,
        }
        return {
            'schema': 1,
            'method': '90-digit Python stdlib Decimal from independently specified primary numeric facts',
            'arithmeticRelativeTolerance': '2e-12',
            'nepDisplayAbsoluteToleranceWPerSqrtHz': '0.5e-15',
            'powerDisplayAbsoluteToleranceW': '0.05e-12',
            'toleranceBasis': 'half last displayed digit; power comparison uses published rounded intermediate only; not uncertainty',
            'values': {name: str(value) for name, value in values.items()},
        }


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    output = Path(__file__).with_name('noise-oracles.json')
    expected = calculate()
    if args.check:
        assert json.loads(output.read_text(encoding='utf-8')) == expected
        print('Independent noise reference Decimal oracle: matched')
    else:
        output.write_text(json.dumps(expected, indent=2) + '\n', encoding='utf-8')
