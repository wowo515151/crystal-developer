"""First-party high-precision analytic oracle, Python stdlib only; no measured spectra.

SI decimal definitions: NIST SP330 section2. These values are independent of TS constants/helpers.
Integrals are direct antiderivatives of declared affine source functions, not numerical quadrature.
"""
from decimal import Decimal, localcontext
from pathlib import Path
import json

with localcontext() as ctx:
    ctx.prec = 90
    D = Decimal
    h = D("6.62607015e-34")
    c = D("299792458")
    q = D("1.602176634e-19")
    H = h * c * D("1e9")
    K = H / q
    u = D.from_float(500.0)
    v = D.from_float(500.00000000000006)
    slope = (D("2e20") - D("1e20")) / (v - u)
    tiny = H * (slope * (v - u) + (D("1e20") - slope * u) * (v / u).ln())
    values = {
        "hcJNm": H,
        "hcEVNm": K,
        "energyEV500Nm": K / D(500),
        "energyJ500Nm": H / D(500),
        "irradianceToPhotonsAt500": D(500) / H,
        "jacobianNmToEVAt500": D(250000) / K,
        "constantIrradianceNm400To800": D(400),
        "constantIrradianceNmPhotonIntegral": D(240000) / H,
        "constantPhotonNmPowerIntegral": H * D(2).ln(),
        "linearIrradianceNmPowerIntegral": D(800),
        "linearIrradianceNmPhotonIntegral": (D(1520000) / D(3)) / H,
        "linearPhotonNmPowerIntegral": H * (D(2) - D(2).ln()),
        "constantIrradianceEV1To3PhotonIntegral": D(3).ln() / q,
        "constantPhotonEV1To3PowerIntegral": D(4) * q,
        "linearIrradianceEV1To3PhotonIntegral": D(2) / q,
        "constantPhotonNmExtremePowerIntegral": H * D("1e10").ln(),
        "tinyPhotonNmPowerIntegral": tiny,
        "clippedLinearIrradianceNm450To750": D(600),
        "gapEnergyAxisSpanFraction": D(19) / D(35),
    }
    output = {
        "schema": 1,
        "method": "90-digit Python stdlib Decimal analytic antiderivatives; synthetic functions only",
        "constantsSource": "https://www.nist.gov/pml/special-publication-330/sp-330-section-2",
        "tinyInterval": {"min": repr(float(u)), "max": repr(float(v)), "definition": "Exact binary64 input endpoints converted using Decimal.from_float"},
        "values": {key: str(value) for key, value in values.items()},
    }
Path(__file__).with_name("oracles.json").write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
