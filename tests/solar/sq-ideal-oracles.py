"""Independent first-party Decimal Planck moments and Newton reference. No acquisition."""
from decimal import Decimal, localcontext
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
POLICY = ROOT / 'solar-pipeline/sq-ideal-policy.json'
EXPECTED_POLICY = '22350cef36df4437b203e23f92b322bd870bac800280211aa95dfe55b7a26177'


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def calculate():
    policy = json.loads(POLICY.read_bytes())
    if hashlib.sha256(canonical(policy).encode()).hexdigest() != EXPECTED_POLICY:
        raise ValueError('SQ_POLICY_MISMATCH')
    with localcontext() as ctx:
        ctx.prec = policy['oracle']['decimalPrecision']
        D = Decimal
        h, c, q, k = (D(policy['constants'][name]) for name in ('hJs', 'cMetresPerSecond', 'joulesPerEV', 'kJPerK'))
        pi = D('3.141592653589793238462643383279502884197169399375105820974944592307816406286208998628034825')
        ts, tc, gap, factor = (D(policy['case'][name]) for name in ('sunTemperatureK', 'cellTemperatureK', 'fundamentalGapEV', 'normalizedSolarFactor'))
        lo, hi, thermal_hi = D(policy['source']['minimumEV']), D(policy['source']['maximumEV']), D(policy['thermalBandEV']['max'])
        tolerance = D(policy['oracle']['seriesAbsoluteTolerance'])
        moments, work = {}, []

        def moment(p, x):
            key = (p, str(x))
            if key in moments: return moments[key]
            r, power, total = (-x).exp(), D(1), D(0)
            def polynomial(n):
                return (x*x/n+2*x/n**2+2/n**3) if p == 2 else (x**3/n+3*x*x/n**2+6*x/n**3+6/n**4)
            for index in range(1, policy['oracle']['seriesMaximumTerms']+1):
                n = D(index); power *= r; total += power*polynomial(n)
                tail = power*r*polynomial(n+1)/(1-r)
                if tail <= tolerance:
                    work.append({'power':p, 'lowerDimensionless':str(x), 'terms':index, 'geometricRemainderEstimate':str(tail)})
                    moments[key] = total
                    return total
            raise ValueError('SQ_SERIES_BOUND')

        photon_scale = lambda t: q*2*pi*(k*t)**3/(h**3*c*c)
        power_scale = factor*2*pi*(k*ts)**4/(h**3*c*c)
        i3full = pi**4/15
        ideal_pin = power_scale*i3full
        ideal_jsc = factor*photon_scale(ts)*moment(2,gap*q/(k*ts))
        ideal_j0 = photon_scale(tc)*moment(2,gap*q/(k*tc))

        def diode(jsc,j0,pin):
            voc_x=(1+jsc/j0).ln(); x=voc_x/2
            for iteration in range(policy['oracle']['newtonMaximumIterations']):
                delta=(x+(1+x).ln()-voc_x)/(1+1/(1+x)); x-=delta
                if abs(delta)<D(policy['oracle']['newtonChangeTolerance']): break
            else: raise ValueError('SQ_NEWTON_BOUND')
            vmp=k*tc*x/q; jmp=jsc-j0*(x.exp()-1); pmp=vmp*jmp; voc=k*tc*voc_x/q
            return {name:str(value) for name,value in {'pin':pin,'jsc':jsc,'j0':j0,'voc':voc,'vmp':vmp,'jmp':jmp,'pmp':pmp,'efficiency':pmp/pin,'fillFactor':pmp/(voc*jsc)}.items()}

        solar_low=power_scale*(i3full-moment(3,lo*q/(k*ts)))
        solar_high=power_scale*moment(3,hi*q/(k*ts))
        solar_photon_high=factor*photon_scale(ts)*moment(2,hi*q/(k*ts))
        thermal_high=photon_scale(tc)*moment(2,thermal_hi*q/(k*tc))
        finite_jsc, finite_j0 = ideal_jsc-solar_photon_high, ideal_j0-thermal_high
        finite_pin = ideal_pin-solar_low-solar_high
        ideal=diode(ideal_jsc,ideal_j0,ideal_pin)
        finite=diode(finite_jsc,finite_j0,finite_pin)
        projected=diode(2*ideal_jsc,2*ideal_j0,2*ideal_pin)
        wrong=diode(2*ideal_jsc,ideal_j0,2*ideal_pin)

        def irradiance(e):
            energy=e*q
            return factor*2*pi*energy**3*q/(h**3*c*c*((energy/(k*ts)).exp()-1))

        def interpolated(count,step):
            points=[lo+D(i)*step for i in range(count)]
            if points[-1]!=hi or gap not in points: raise ValueError('SQ_GRID')
            values=[irradiance(e) for e in points]
            pin, jsc=D(0),D(0)
            for a,b,ya,yb in zip(points,points[1:],values,values[1:]):
                pin+=(b-a)*(ya+yb)/2
                if b<=gap: continue
                slope=(yb-ya)/(b-a); intercept=ya-slope*a; lower=max(a,gap)
                # q cancels because photon E_J=q*E_eV: integral I(E)/E dE.
                jsc+=intercept*(b/lower).ln()+slope*(b-lower)
            return diode(jsc,finite_j0,pin)

        coarse=interpolated(policy['source']['coarseSamples'],D(policy['source']['coarseStepEV']))
        refined=interpolated(policy['source']['refinedSamples'],D(policy['source']['refinedStepEV']))
        normalization_tolerance=D(policy['oracle']['normalizationRelativeTolerance'])
        for field in ('voc','vmp','fillFactor','efficiency'):
            if abs(D(projected[field])-D(ideal[field]))>normalization_tolerance*abs(D(ideal[field])): raise ValueError('SQ_AREA_INVARIANCE')
        if abs(D(wrong['efficiency'])-D(ideal['efficiency']))/D(ideal['efficiency'])<=D(policy['criteria']['nativeRelativeDifferenceFromIndependentIdealMaximum']): raise ValueError('SQ_NEGATIVE_NORMALIZATION')
        opacity=(-2*D(policy['case']['absorptionInverseM'])*D(policy['case']['thicknessM'])).exp()
        if not 0<opacity<D('1e-800') or not solar_low>0 or not solar_high>0 or not thermal_high>0: raise ValueError('SQ_TAIL_ACCOUNTING')
        subgap_power=power_scale*(moment(3,lo*q/(k*ts))-moment(3,gap*q/(k*ts)))
        return {'schema':1,'policySHA256':EXPECTED_POLICY,'precision':80,'method':'independent Decimal exponential-series Planck I2/I3, analytic linear-source photon integral and Newton diode root',
                'idealInfinite':ideal,'finiteContinuous':finite,'coarseLinearSource':coarse,'refinedLinearSource':refined,'originalProjectedArea':projected,'wrongSolarOnlyNormalization':wrong,
                'omissions':{'solarBelowBandWPerM2':str(solar_low),'solarAboveBandWPerM2':str(solar_high),'solarIncidentFraction':str((solar_low+solar_high)/ideal_pin),'retainedBelowGapPowerWPerM2':str(subgap_power),
                  'solarAboveBandCurrentAPerM2':str(solar_photon_high),'solarAboveBandCurrentFraction':str(solar_photon_high/ideal_jsc),
                  'thermalAboveBandAPerM2':str(thermal_high),'thermalAboveBandCurrentFraction':str(thermal_high/ideal_j0),'opacityUnabsorbedFraction':str(opacity),
                  'belowGapAbsorptivity':'exactly zero by declared ideal step cutoff','meaning':'Separate numerical estimates, not a certified combined efficiency interval'},
                'seriesWork':work,'scientificAdmission':False,'globalMaximumProved':False,'experimentalUncertainty':None}


if __name__ == '__main__':
    try:
        result=calculate();destination=Path(__file__).with_suffix('.json')
        encoded=json.dumps(result,indent=2,allow_nan=False)+'\n'
        if sys.argv[1:]==['--write']:
            destination.write_bytes(encoded.encode('utf-8'))
        elif sys.argv[1:]==['--check']:
            if json.loads(destination.read_bytes())!=result: raise ValueError('SQ_ORACLE_STALE')
        else: raise ValueError('SQ_ARGUMENTS')
        print(json.dumps({'state':'passed','oracleSHA256':hashlib.sha256(encoded.encode()).hexdigest(),'seriesCalls':len(result['seriesWork']),'maximumSeriesTerms':max(v['terms'] for v in result['seriesWork'])}))
    except Exception:
        print(json.dumps({'state':'failed','code':'SQ_ORACLE_CHECK_FAILED'}));sys.exit(1)
