"""Independent synthetic finite-band SLME references, Python standard library only.
No native quadrature/bisection: exact solar antiderivative or exponential series,
finite-band Planck series, and high-precision Newton maximum-power solution.
"""
from decimal import Decimal, localcontext
from pathlib import Path
import json

with localcontext() as ctx:
    ctx.prec = 90
    D = Decimal
    h, c, q, k = D('6.62607015e-34'), D('299792458'), D('1.602176634e-19'), D('1.380649e-23')
    pi = D('3.141592653589793238462643383279502884197169399375105820974944592307816406286208998628034825')
    temperature, thickness, lower, upper = D(300), D('5e-7'), D(1), D(3)
    beta = q / (k * temperature)

    def moment(rate):
        def primitive(x):
            return (-(rate * x)).exp() * (x*x/rate + 2*x/rate**2 + 2/rate**3)
        return primitive(lower) - primitive(upper)

    def solve(name, alpha_a, alpha_b, fundamental, layer_thickness=thickness):
        # alpha(E[eV]) = alpha_a + alpha_b*E, so a(E)=1-exp(-A-B*E).
        A, B = 2 * alpha_a * layer_thickness, 2 * alpha_b * layer_thickness
        factor = (-A).exp()
        solar_primitive = (upper/lower).ln()
        exp_over_e = solar_primitive
        factorial = D(1)
        for n in range(1, 120):
            factorial *= n
            exp_over_e += (-B)**n * (upper**n-lower**n) / (D(n)*factorial)
        jsc = D(1000) * (solar_primitive - factor*exp_over_e)
        thermal = sum((moment(D(n)*beta) - factor*moment(D(n)*beta+B) for n in range(1, 100)), D(0))
        j0rad = q * 2*pi*q**3/(h**3*c**2) * thermal
        fr = (-(lower-fundamental)*q/(k*temperature)).exp()
        j0 = j0rad/fr
        voc_x = (1+jsc/j0).ln()
        x = voc_x / 2
        for _ in range(100):
            change = (x + (1+x).ln() - voc_x) / (1 + 1/(1+x))
            x -= change
            if abs(change) < D('1e-80'):
                break
        voltage = k*temperature*x/q
        current = jsc-j0*(x.exp()-1)
        power = voltage*current
        return {key: str(value) for key,value in {'incident': D(2500), 'jsc': jsc, 'j0rad': j0rad, 'j0': j0, 'fr': fr, 'voc': k*temperature*voc_x/q, 'vmp': voltage, 'jmp': current, 'pmp': power, 'efficiency': power/D(2500)}.items()}

    cases = {
        'constant': solve('constant', D('1e6'), D(0), D(1)),
        'loss': solve('loss', D('1e6'), D(0), D('0.8')),
        'halfThickness': solve('halfThickness', D('1e6'), D(0), D(1), D('2.5e-7')),
        'ramp': solve('ramp', D('2e5'), D('4e5'), D(1)),
    }
    output = {'schema': 1, 'method': '90-digit Decimal solar antiderivative/exponential series, 99-term finite-band Planck series and Newton voltage root; synthetic only', 'constantsSource': 'https://www.nist.gov/pml/special-publication-330/sp-330-section-2', 'thermalBandEV': {'min': '0.5', 'max': '3'}, 'directAllowedGapEV': '1', 'cases': cases}
Path(__file__).with_name('oracles.json').write_text(json.dumps(output, indent=2) + '\n', encoding='utf-8')
