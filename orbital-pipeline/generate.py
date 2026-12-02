"""Produce original, provenance-bound quantum fields using the pinned hosted PySCF.

Scientific APIs: https://pyscf.org/user/dft.html and
https://pyscf.org/pyscf_api_docs/pyscf.tools.html (cubegen.orbital/density).
No dependency import or calculation is permitted on the workstation.
"""
import datetime
import gzip
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import platform
import sys
import urllib.parse
import urllib.request


def hosted():
    required = {'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'github-hosted','RUNNER_OS':'Linux','RUNNER_ARCH':'X64',
                'GITHUB_REPOSITORY':'wowo515151/crystal-developer','GITHUB_EVENT_NAME':'workflow_dispatch',
                'GITHUB_REF':'refs/heads/main'}
    for key,value in required.items():
        if os.environ.get(key) != value:
            raise RuntimeError('Orbital calculation requires the approved hosted runner: '+key)
    if sys.version_info[:2] != (3,12): raise RuntimeError('Pinned CPython3.12 required')


hosted()
# This boundary is deliberately above every third-party import.
import numpy as np
from pyscf import dft, gto, lib
from pyscf.data import nist
from pyscf.tools import cubegen

ROOT=Path.cwd().resolve()
OUTPUT=ROOT/'dataviewer/orbitals'
SCRATCH=ROOT/'.orbital-generation'
PINS=json.loads((ROOT/'orbital-pipeline/wheel-pins.json').read_text())
for pin in PINS['packages']:
    if importlib.metadata.version(pin['name']) != pin['version']:
        raise RuntimeError('Unpinned scientific tool version')
lib.num_threads(2)
SCRATCH.mkdir(exist_ok=True)
if SCRATCH.is_symlink() or OUTPUT.is_symlink(): raise RuntimeError('Linked output path forbidden')
OUTPUT.mkdir(parents=True,exist_ok=True)
REPORT=ROOT/'orbital-evidence/report.json'
REPORT.parent.mkdir(exist_ok=True)
sha=lambda value:hashlib.sha256(value).hexdigest()
report={'schema':1,'state':'running','sourceCommit':os.environ['GITHUB_SHA'],
        'sourceRepository':os.environ['GITHUB_REPOSITORY'],'sourceRef':os.environ['GITHUB_REF'],
        'workflowRunAttempt':os.environ.get('GITHUB_RUN_ATTEMPT','1'),
        'workflowRunId':os.environ['GITHUB_RUN_ID'],'python':platform.python_version(),
        'toolVersions':{p['name']:p['version'] for p in PINS['packages']},'datasets':[],
        'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}
def save(): REPORT.write_text(json.dumps(report,indent=2)+'\n')
def fetch_json_or_text(url,limit=2*1024*1024):
    parsed=urllib.parse.urlsplit(url)
    if parsed.scheme!='https' or parsed.netloc not in {'pubchem.ncbi.nlm.nih.gov','alexandria.icams.rub.de'} or parsed.username:
        raise RuntimeError('Unapproved scientific data origin')
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args): raise RuntimeError('Scientific data redirects forbidden')
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(urllib.request.Request(url,headers={'User-Agent':'CrystalDeveloper-Orbitals/1'}),timeout=40) as response:
        if response.status!=200 or response.geturl()!=url: raise RuntimeError('Unexpected data response')
        raw=response.read(limit+1)
    if len(raw)>limit: raise RuntimeError('Scientific data exceeds bound')
    return raw


def geometry_from_pubchem(cid,expected):
    if cid==783:
        # H2 has no PubChem3D conformer: use an explicitly original geometry.
        if expected!={'H':2}: raise RuntimeError('Unexpected idealized geometry identity')
        atoms=[('H',[0.0,0.0,-0.37]),('H',[0.0,0.0,0.37])]
        raw=json.dumps(atoms,separators=(',',':')).encode()
        return atoms,{'provider':'Original idealized geometry','cid':'783',
            'url':'https://pubchem.ncbi.nlm.nih.gov/compound/783','sha256':sha(raw),
            'coordinateUnits':'angstrom','bondLengthAngstrom':0.74,
            'note':'Original fixed H2 geometry with a 0.74 angstrom bond. Not a downloaded conformer, measured structure, or geometry optimization.'}
    url=f'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/{cid}/SDF?record_type=3d'
    raw=fetch_json_or_text(url,500000);lines=raw.decode('utf-8').splitlines()
    if len(lines)<5 or 'V2000' not in lines[3]: raise RuntimeError('Expected a bounded V2000 structure')
    count=int(lines[3][:3]); atoms=[];counts={}
    if not 1<=count<=32: raise RuntimeError('Unexpected reference molecule size')
    for line in lines[4:4+count]:
        xyz=[float(line[i:i+10]) for i in (0,10,20)];symbol=line[31:34].strip()
        if symbol not in expected or not np.isfinite(xyz).all() or max(map(abs,xyz))>100:
            raise RuntimeError('Invalid source geometry')
        atoms.append((symbol,xyz));counts[symbol]=counts.get(symbol,0)+1
    if counts!=expected: raise RuntimeError('Source composition mismatch')
    return atoms,{'provider':'PubChem','cid':str(cid),'url':url,'sha256':sha(raw),
                  'coordinateUnits':'angstrom','note':'Public PubChem3D geometry; annotations are not republished.'}


def cube_info(raw):
    lines=raw.decode('ascii').splitlines()
    natom=int(lines[2].split()[0]);origin=[float(x) for x in lines[2].split()[1:4]]
    dimensions=[];axes=[]
    for line in lines[3:6]:
        fields=line.split();dimensions.append(int(fields[0]));axes.append([float(x) for x in fields[1:4]])
    if natom<=0 or any(n<=0 for n in dimensions): raise RuntimeError('Unexpected generated CUBE convention')
    values=np.fromstring(' '.join(lines[6+natom:]),sep=' ')
    if values.size!=int(np.prod(dimensions)) or not np.isfinite(values).all(): raise RuntimeError('Invalid generated scalar grid')
    return {'size':dimensions,'originBohr':origin,'axesBohr':axes},values


def write_field(dataset,mol,identifier,label,quantity,coeff=None,dm=None,**metadata):
    temporary=SCRATCH/(dataset['id']+'-'+identifier+'.cube')
    if coeff is not None:
        cubegen.orbital(mol,str(temporary),coeff,nx=64,ny=64,nz=64,margin=4.0)
    else:
        cubegen.density(mol,str(temporary),dm,nx=64,ny=64,nz=64,margin=4.0)
    raw=temporary.read_bytes()
    if len(raw)>16*1024*1024: raise RuntimeError('Generated field exceeds text budget')
    grid,values=cube_info(raw)
    if quantity=='orbital' and not (values.min() < -1e-5 and values.max() > 1e-5):
        # A nodeless occupied orbital is valid; require nonzero values rather than invent a negative phase.
        if float(np.max(np.abs(values)))<1e-5: raise RuntimeError('Empty generated orbital')
    if quantity!='orbital' and values.min() < -1e-7: raise RuntimeError('Generated density has negative values')
    compressed=gzip.compress(raw,compresslevel=6,mtime=0)
    folder=OUTPUT/'data'/dataset['id'];folder.mkdir(parents=True,exist_ok=True)
    target=folder/(identifier+'.cube.gz');target.write_bytes(compressed)
    field={'id':identifier,'label':label,'quantity':quantity,'file':target.relative_to(OUTPUT).as_posix(),
           'compression':'gzip','bytes':len(compressed),'sha256':sha(compressed),'textBytes':len(raw),'textSHA256':sha(raw),
           'units':'bohr^(-3/2)' if quantity=='orbital' else 'electron/bohr^3',
           'defaultIsovalue':0.03 if quantity=='orbital' else (0.15 if quantity=='valence-electron-density' else 0.05),
           'grid':grid,'minimum':float(values.min()),'maximum':float(values.max()),**metadata}
    if quantity!='orbital':
        field['gridIntegralElectrons']=float(values.sum()*abs(np.linalg.det(np.array(grid['axesBohr']))))
        field['gridIntegralNote']='Finite-grid quadrature diagnostic; overlap-matrix electron count is the normalization check.'
    dataset['fields'].append(field)
    temporary.unlink()


def xyz_geometry(mol,lattice=None):
    coords=mol.atom_coords(unit='Angstrom')
    text=str(mol.natm)+'\nFixed calculation geometry in angstroms\n'+''.join(
        f'{mol.atom_symbol(i)} '+ ' '.join(f'{float(x):.12f}' for x in coords[i])+'\n' for i in range(mol.natm))
    result={'format':'xyz','data':text,'units':'angstrom','sha256':sha(text.encode())}
    if lattice is not None: result['latticeVectorsAngstrom']=lattice
    return result


def molecular_dataset(identifier,name,formula,cid,expected):
    atoms,source=geometry_from_pubchem(cid,expected)
    mol=gto.M(atom=atoms,unit='Angstrom',basis='6-31g*',charge=0,spin=0,verbose=0,max_memory=2000)
    mf=dft.RKS(mol);mf.xc='b3lyp';mf.grids.level=2;mf.conv_tol=1e-9;mf.max_cycle=80
    energy=mf.kernel()
    if not mf.converged: raise RuntimeError('Reference SCF did not converge: '+identifier)
    overlap=mol.intor_symmetric('int1e_ovlp');dm=mf.make_rdm1()
    normalization=float(np.max(np.abs(mf.mo_coeff.T@overlap@mf.mo_coeff-np.eye(mf.mo_coeff.shape[1]))))
    electrons=float(np.trace(dm@overlap))
    if normalization>1e-7 or abs(electrons-mol.nelectron)>1e-6: raise RuntimeError('Wavefunction normalization failed')
    dataset={'id':identifier+'-b3lyp-631gstar','name':name,'formula':formula,'pubchemCid':str(cid),
             'kind':'molecule','method':'RKS/B3LYP','basis':'6-31g*','charge':0,'multiplicity':1,
             'geometry':xyz_geometry(mol),'fields':[],
             'calculation':{'software':'PySCF','version':report['toolVersions']['pyscf'],'converged':True,
                'energyHartree':float(energy),'electrons':mol.nelectron,'overlapElectronCount':electrons,
                'orbitalOrthonormalityMaxError':normalization,'numericalIntegrationGridLevel':2,
                'sourceGeometry':source,'geometryOptimized':False,'energyConversionHartreeEV':float(nist.HARTREE2EV)},
             'provenance':f"Original fixed-geometry Kohn-Sham calculation. Geometry source: {source['provider']}; {source['note']} Not measured orbitals or a downloaded database wavefunction; atom coordinates and fields share this exact calculation frame.",
             'references':['https://pyscf.org/user/dft.html','https://pyscf.org/pyscf_api_docs/pyscf.tools.html',source['url']]}
    homo=int(np.flatnonzero(mf.mo_occ>0)[-1])
    for label,index in [('HOMO-1',homo-1),('HOMO',homo),('LUMO',homo+1),('LUMO+1',homo+2)]:
        if not 0<=index<len(mf.mo_energy): continue
        write_field(dataset,mol,'mo'+str(index+1),f'{label} (MO {index+1})','orbital',coeff=mf.mo_coeff[:,index],
                    orbitalIndex=index+1,energyHartree=float(mf.mo_energy[index]),energyEV=float(mf.mo_energy[index]*nist.HARTREE2EV),
                    occupation=float(mf.mo_occ[index]),spin='restricted')
    write_field(dataset,mol,'density','Total occupied electron density','electron-density',dm=dm)
    return dataset


def diamond_dataset():
    # Space-group alone is insufficient: the browser client independently verifies the
    # retrieved phase's tetrahedral four-neighbour shell before labelling search hits.
    url='https://alexandria.icams.rub.de/pbe/v1/structures/agm003844302'
    raw=fetch_json_or_text(url);record=json.loads(raw)['data'];attr=record['attributes']
    if attr.get('chemical_formula_reduced')!='C' or attr.get('_alexandria_space_group')!=227 or attr.get('nsites')!=2:
        raise RuntimeError('The source diamond reference changed identity')
    primitive=np.array(attr['lattice_vectors'],dtype=float)
    if primitive.shape!=(3,3) or not np.isfinite(primitive).all(): raise RuntimeError('Invalid diamond lattice')
    a=float(np.linalg.norm(primitive[0])*np.sqrt(2))
    if not 3.4<a<3.8: raise RuntimeError('Unexpected source diamond cell size')
    # Conventional FCC diamond coordinates, derived at the retrieved cell metric;
    # this is an explicitly disclosed conventional-cell transformation, not new data.
    fcc=np.array([[0,0,0],[0,.5,.5],[.5,0,.5],[.5,.5,0]])
    fractional=np.vstack([fcc,(fcc+.25)%1]);lattice=np.eye(3)*a
    from pyscf.pbc import gto as pgto,dft as pdft
    cell=pgto.Cell();cell.a=lattice;cell.atom=[('C',(row*a).tolist()) for row in fractional]
    cell.unit='Angstrom';cell.basis='gth-szv';cell.pseudo='gth-pade';cell.mesh=[25,25,25]
    cell.verbose=0;cell.max_memory=2000;cell.precision=1e-7;cell.build()
    mf=pdft.RKS(cell);mf.xc='lda,vwn';mf.conv_tol=1e-8;mf.max_cycle=80
    energy=mf.kernel()
    if not mf.converged: raise RuntimeError('Periodic diamond SCF did not converge')
    dm=np.real_if_close(mf.make_rdm1());overlap=mf.get_ovlp()
    electrons=float(np.trace(dm@overlap).real)
    if abs(electrons-cell.nelectron)>1e-5: raise RuntimeError('Periodic electron count failed')
    dataset={'id':'diamond-lda-gth-szv','name':'Diamond (periodic valence density)','formula':'C','kind':'crystal',
      'method':'Periodic Gamma-point RKS/LDA-VWN','basis':'GTH-SZV','charge':0,'multiplicity':1,
      'geometryLicense':'Alexandria geometry: CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Attribution: Alexandria database, Cavignac et al. (2026), https://doi.org/10.1088/2515-7639/ae6620. Conventional-cell transformation and original density calculation by CrystalDeveloper; no endorsement implied.',
      'geometry':xyz_geometry(cell,lattice.tolist()),'fields':[],
      'calculation':{'software':'PySCF','version':report['toolVersions']['pyscf'],'converged':True,'energyHartree':float(energy),
        'electrons':cell.nelectron,'overlapElectronCount':electrons,'pseudopotential':'GTH-PADE','kPoints':[[0,0,0]],
        'fftMesh':[25,25,25],'geometryOptimized':False,'sourceGeometry':{'provider':'Alexandria PBE','id':record['id'],
        'url':url,'sha256':sha(raw),'spaceGroup':227,'transformation':'Conventional cubic FCC diamond cell derived from the validated source primitive-cell metric; fixed geometry.'}},
      'provenance':'Original periodic pseudopotential calculation on a diamond cell adapted from Alexandria (Cavignac et al., 2026), CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Changes: conventional-cell transformation and new numerical calculation; no endorsement implied. Valence electron density only; carbon core electrons are excluded. Gamma-only and finite basis/grid are approximations, not an experimental charge-density map.',
      'references':['https://pyscf.org/user/pbcgto.html','https://pyscf.org/pyscf_api_docs/pyscf.tools.html',url,'https://alexandria.icams.rub.de/about.html','https://doi.org/10.1088/2515-7639/ae6620','https://creativecommons.org/licenses/by/4.0/']}
    write_field(dataset,cell,'valence-density','Periodic valence electron density','valence-electron-density',dm=dm)
    return dataset


def notices():
    parts=[];total=0
    for pin in PINS['packages']:
        distribution=importlib.metadata.distribution(pin['name'])
        parts.append('\n=== '+pin['name']+' '+pin['version']+' ===\n')
        for entry in distribution.files or []:
            name=str(entry)
            if not any(word in name.upper() for word in ['LICENSE','COPYING','NOTICE']): continue
            path=Path(distribution.locate_file(entry)).resolve()
            if not path.is_file() or path.suffix.lower() in {'.py','.so','.dll'}: continue
            raw=path.read_bytes();total+=len(raw)
            if len(raw)>2*1024*1024 or total>10*1024*1024: raise RuntimeError('License notice bound exceeded')
            parts.append(raw.decode('utf-8',errors='replace'))
    (OUTPUT/'tool-notices.txt').write_text('\n'.join(parts))


try:
    save();datasets=[]
    for args in [('water','Water','H2O',962,{'H':2,'O':1}),('methane','Methane','CH4',297,{'C':1,'H':4}),
                 ('ammonia','Ammonia','H3N',222,{'N':1,'H':3}),('carbon-dioxide','Carbon dioxide','CO2',280,{'C':1,'O':2}),
                 ('benzene','Benzene','C6H6',241,{'C':6,'H':6}),('hydrogen','Hydrogen molecule','H2',783,{'H':2})]:
        report['currentDataset']=args[0];save();print('Calculating '+args[0],flush=True)
        dataset=molecular_dataset(*args);datasets.append(dataset)
        report['datasets'].append({'id':dataset['id'],'atoms':len(dataset['geometry']['data'].splitlines())-2,
            'fields':len(dataset['fields']),'calculation':dataset['calculation']});save()
    report['currentDataset']='diamond';save();print('Calculating periodic diamond',flush=True)
    diamond=diamond_dataset();datasets.append(diamond)
    report['datasets'].append({'id':diamond['id'],'atoms':len(diamond['geometry']['data'].splitlines())-2,
        'fields':len(diamond['fields']),'calculation':diamond['calculation']});save();notices()
    manifest={'schema':1,'title':'Calculated orbital reference library',
       'dataLicense':'MIT (original project-generated numerical results); cited source geometry and tool terms remain separate.',
       'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourceCommit':os.environ['GITHUB_SHA'],
       'sourceRepository':os.environ['GITHUB_REPOSITORY'],'sourceRef':os.environ['GITHUB_REF'],
       'workflowRunAttempt':os.environ.get('GITHUB_RUN_ATTEMPT','1'),
       'workflowRunId':os.environ['GITHUB_RUN_ID'],'datasets':datasets,'toolchain':report['toolVersions'],
       'notices':'tool-notices.txt','limitations':['Kohn-Sham orbital eigenvalues are not measured excitation energies.',
       'Orbital phase is not charge. The probability of a virtual orbital is not occupied ground-state electron density.',
       'Periodic diamond fields are pseudopotential valence density, not total all-electron density.',
       'All calculations use fixed geometry and finite basis/grid; these are reference visualizations, not validated predictions for a research decision.']}
    (OUTPUT/'library.json').write_text(json.dumps(manifest,indent=2)+'\n')
    report.update(state='passed',manifestSHA256=sha((OUTPUT/'library.json').read_bytes()),
                  datasetCount=len(datasets),fieldCount=sum(len(d['fields']) for d in datasets),
                  finishedAt=datetime.datetime.now(datetime.timezone.utc).isoformat())
    save();print(json.dumps({k:report[k] for k in ['state','datasetCount','fieldCount','manifestSHA256']}))
except Exception as error:
    report.update(state='failed',error={'type':type(error).__name__,'message':str(error)[:500]});save();raise
