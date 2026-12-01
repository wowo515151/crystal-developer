"""First-party transfer-boundary tests; fixtures are synthetic metadata, not scientific evidence."""
import copy, hashlib, io, json, pathlib, subprocess, sys, unittest, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
NAMES = ['release-evidence/report.json','vertical-evidence/report.json','contracts-evidence/report.json',
 'compiler-policy-evidence/report.json','runtime-evidence/core.json','bridge-evidence/core.json',
 'scheduler-evidence/report.json','artifact-evidence/report.json','workflow-negative-evidence/report.json',
 'runtime-boundary-evidence/report.json','dist/release.json','dist/release-inputs.json','dist/sbom.json',
 'dist/asset-inventory.json','dist/third-party/notices.json']
def encoded(value): return json.dumps(value, separators=(',',':')).encode()
def sha(value): return hashlib.sha256(value).hexdigest()
def fixture(r1=False):
    source={'repository':'synthetic/metadata-fixture','commit':'a'*40,'ref':'refs/heads/main','workflowRunId':'123','workflowRunAttempt':'1'}
    release={'releaseId':('r1' if r1 else 'r0')+'-synthetic-transfer-fixture','source':source,'inputs':{'lockSHA256':'b'*64}}
    if r1: release.update(capabilityScope={'nativeBuild':{'r1Enabled':True}},moduleInventory={'path':'module-inventory.json','sha256':'c'*64})
    release_bytes=encoded(release)
    inventory={'releaseId':release['releaseId'],'files':[{'path':'release.json','sha256':sha(release_bytes)}]}
    inventory_bytes=encoded(inventory)
    report={'state':'verified-existing-artifact','sourceCommit':source['commit'],'sourceRepository':source['repository'],
            'sourceRef':source['ref'],'workflowRunId':'123','workflowRunAttempt':'1',
            'releaseSHA256':sha(release_bytes),'inventorySHA256':sha(inventory_bytes)}
    values={name:encoded({}) for name in NAMES}
    if r1:
        binding={'releaseId':release['releaseId'],'releaseSHA256':sha(release_bytes),'inventorySHA256':sha(inventory_bytes),
                 'moduleInventorySHA256':'c'*64,'builds':1,'r1Enabled':True,'allowLoopbackTestOrigin':False}
        report['r1ProductionEvidence']=copy.deepcopy(binding)
        values['headless-evidence/report.json']=encoded({'state':'succeeded','mode':'existing-artifact','artifactMode':'existing-dist-without-rebuild',
          'productionBinding':binding,'sourceRepository':source['repository'],'sourceCommit':source['commit'],'sourceRef':source['ref'],'workflowRunId':'123','workflowRunAttempt':'1'})
    values.update({'release-evidence/report.json':encoded(report),'dist/release.json':release_bytes,'dist/asset-inventory.json':inventory_bytes})
    return values
def run(values):
    memory=io.BytesIO()
    with zipfile.ZipFile(memory,'w') as bundle:
        for name,value in values.items(): bundle.writestr(name,value)
    return subprocess.run([sys.executable,str(ROOT/'scripts/extract-publication-metadata.py')],input=memory.getvalue(),stdout=subprocess.PIPE,stderr=subprocess.PIPE)
class MetadataBoundary(unittest.TestCase):
    def test_legacy_r0_exact_allowlist(self):
        result=run(fixture()); self.assertEqual(result.returncode,0); self.assertEqual(json.loads(result.stdout)['archiveEntries'],15)
    def test_r1_requires_bound_production_evidence(self):
        result=run(fixture(True)); self.assertEqual(result.returncode,0); self.assertTrue(json.loads(result.stdout)['r1Enabled'])
    def test_r1_missing_headless_rejected(self):
        values=fixture(True);del values['headless-evidence/report.json'];self.assertNotEqual(run(values).returncode,0)
    def test_wrong_run_or_fixture_or_loopback_flag_rejected(self):
        for field,value in [('workflowRunAttempt','2'),('mode','fixture')]:
            values=fixture(True);headless=json.loads(values['headless-evidence/report.json']);headless[field]=value
            values['headless-evidence/report.json']=encoded(headless);self.assertNotEqual(run(values).returncode,0)
        values=fixture(True);headless=json.loads(values['headless-evidence/report.json']);headless['productionBinding']['allowLoopbackTestOrigin']=True
        values['headless-evidence/report.json']=encoded(headless);self.assertNotEqual(run(values).returncode,0)
    def test_r1_release_must_include_final_verifier_binding(self):
        values=fixture(True);report=json.loads(values['release-evidence/report.json']);del report['r1ProductionEvidence']
        values['release-evidence/report.json']=encoded(report);self.assertNotEqual(run(values).returncode,0)
    def test_extraneous_executable_entry_and_changed_digest_rejected(self):
        values=fixture();values['unexpected.js']=b'not executed';self.assertNotEqual(run(values).returncode,0)
        values=fixture();report=json.loads(values['release-evidence/report.json']);report['releaseSHA256']='f'*64
        values['release-evidence/report.json']=encoded(report);self.assertNotEqual(run(values).returncode,0)
if __name__=='__main__':unittest.main()
