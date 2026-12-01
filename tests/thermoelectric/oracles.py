"""Frozen nominal examples, independent standard-library Decimal arithmetic only."""
from decimal import Decimal, localcontext
import json
from pathlib import Path
import sys

CASES=[('signed-base','-0.0002','100000','500','2'),('second','0.00015','80000','500','2'),
       ('components','0.00018','100000','500','2'),('conditional-tau','0.00018','50000','500','1.75')]
def calculate():
    with localcontext() as ctx:
        ctx.prec=80
        rows=[]
        for name,s,sigma,t,kappa in CASES:
            power=Decimal(s)**2*Decimal(sigma)
            rows.append({'id':name,'powerFactor':str(power),'zt':str(power*Decimal(t)/Decimal(kappa))})
        return {'schema':1,'scope':'synthetic-arithmetic-only','precision':80,'relativeTolerance':'1e-12','rows':rows}
if __name__=='__main__':
    try:
        result=calculate();p=Path(__file__).with_suffix('.json')
        if sys.argv[1:]==['--write']:p.write_bytes((json.dumps(result,indent=2)+'\n').encode())
        elif sys.argv[1:]==['--check']:
            if json.loads(p.read_bytes())!=result:raise ValueError()
        else:raise ValueError()
        print(json.dumps({'state':'passed','cases':len(result['rows']),'precision':80}))
    except Exception:
        print(json.dumps({'state':'failed','code':'TE_ORACLE_FAILED'}));sys.exit(1)
