"""Independent Decimal90 fixed synthetic hybrid oracle; Python standard library only."""
from decimal import Decimal, localcontext
import json

def fixture():
    model = {'schemaVersion':1,'format':'linear-rbf-f64-v1',
             'input':{'dimensions':2,'means':[1,-2],'scales':[2,4],'supportBounds':[[-3,5],[-6,2]]},
             'kernel':{'centres':[[0,0],[1,-1]],'width':1,'selection':'train-only-target-blind-farthest-point-v1','widthRule':'median-positive-training-pair-distance-v1'},
             'affine':{'weights':[2,-3,0.5,-0.25],'intercept':-1},'output':{'unit':'eV/atom','minimum':-50,'maximum':50}}
    rows=[]
    with localcontext() as ctx:
        ctx.prec=90
        for x in [-3,1,5]:
            for y in [-6,-2,2]:
                z=[(Decimal(x)-1)/2,(Decimal(y)+2)/4]
                result=Decimal(-1)+2*z[0]-3*z[1]
                for centre, weight in zip([[0,0],[1,-1]],['0.5','-0.25']):
                    squared=sum((a-Decimal(b))**2 for a,b in zip(z,centre))
                    result+=Decimal(weight)*(-squared/2).exp()
                rows.append({'vector':[x,y],'expected':str(result)})
    return {'schemaVersion':1,'model':model,'cases':rows}

if __name__=='__main__':
    print(json.dumps(fixture(),allow_nan=False,separators=(',',':')))
