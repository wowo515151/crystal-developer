"""First-party independent Decimal antiderivatives/arithmetic; synthetic device only.
Exact decimal SI h/c/q/k from NIST SP330 section2; no TypeScript helper imports.
"""
from decimal import Decimal, localcontext
from pathlib import Path
import json

with localcontext() as ctx:
    ctx.prec = 90
    D = Decimal
    h, c, q, k = D('6.62607015e-34'), D('299792458'), D('1.602176634e-19'), D('1.380649e-23')
    r = D('0.8') * q * D('500e-9') / (h * c)
    dark, background = 2 * q * D('2e-9'), 2 * q * D('3e-9')
    thermal = 4 * k * D(300) / D('5e8')
    excess, readout = D('3e-13') ** 2, D('4e-13') ** 2
    variance = dark + background + thermal + excess + readout
    signal = 2 * q * (r * D('1e-6'))
    measured_asd = D('2e-12')
    output = {
        'schema': 1,
        'method': '90-digit Python stdlib Decimal independent direct equations; synthetic device only',
        'constantsSource': 'https://www.nist.gov/pml/special-publication-330/sp-330-section-2',
        'values': {name: str(value) for name, value in {
            'responsivity500Nm': r,
            'currentOneMicrowatt': r * D('1e-6'),
            'measuredNep': measured_asd / r,
            'measuredRmsCurrent100Hz': measured_asd * D(100).sqrt(),
            'measuredRmsPower100Hz': measured_asd * D(100).sqrt() / r,
            'measuredDetectivityOneCm2': r / measured_asd,
            'darkShotPsd': dark,
            'backgroundShotPsd': background,
            'shuntJohnsonPsd': thermal,
            'excessPsd': excess,
            'readoutPsd': readout,
            'whiteAsd': variance.sqrt(),
            'whiteNep': variance.sqrt() / r,
            'whiteOperatingPointAsd': (variance + signal).sqrt(),
            'shotFactorTwoAsd': (2 * (dark + background) + thermal + excess + readout).sqrt(),
        }.items()}
    }
Path(__file__).with_name('oracles.json').write_text(json.dumps(output, indent=2) + '\n', encoding='utf-8')
