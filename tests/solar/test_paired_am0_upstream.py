import hashlib
import json
import struct
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROFILE = ROOT / 'solar-pipeline/paired-am0-profile.json'
PINS = ROOT / 'solar-pipeline/paired-am0-pins.json'
BUNDLE = ROOT / 'solar-reference/lasp-am0-v2.bundle.json'


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate key')
        result[key] = value
    return result


def pair_arrays(profile, bundle):
    absorption = [(index / 200, 1_000_000.0) for index in range(1, 4001)]
    source = bundle['active']['samples']
    digest = hashlib.sha256(b'CD058-PAIRED-ARRAYS-v1\0')
    digest.update(str(len(absorption)).encode()); digest.update(b'\0')
    for x, y in absorption:
        digest.update(struct.pack('>d', x)); digest.update(struct.pack('>d', y))
    digest.update(str(len(source)).encode()); digest.update(b'\0')
    for row in source:
        digest.update(struct.pack('>d', row['x'])); digest.update(struct.pack('>d', row['y']))
    return absorption, source, digest.hexdigest()


class PairedAm0ProfileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pins_raw = PINS.read_bytes()
        cls.profile_raw = PROFILE.read_bytes()
        cls.bundle_raw = BUNDLE.read_bytes()
        cls.pins = json.loads(cls.pins_raw, object_pairs_hook=unique)
        cls.profile = json.loads(cls.profile_raw, object_pairs_hook=unique)
        cls.bundle = json.loads(cls.bundle_raw, object_pairs_hook=unique)

    def test_exact_artifact_and_source_hashes_are_pinned(self):
        self.assertEqual(len(self.profile_raw), self.pins['profile']['bytes'])
        self.assertEqual(hashlib.sha256(self.profile_raw).hexdigest(), self.pins['profile']['sha256'])
        self.assertEqual(len(self.bundle_raw), self.pins['bundle']['bytes'])
        self.assertEqual(hashlib.sha256(self.bundle_raw).hexdigest(), self.pins['bundle']['sha256'])
        self.assertEqual(self.bundle['source']['sha256'], self.pins['bundle']['sourceSha256'])
        self.assertEqual(self.bundle['scope'], 'source-reference')
        self.assertEqual(self.bundle['scientificAdmission'], False)

    def test_native_and_pymatgen_profile_uses_same_input_shapes_and_units(self):
        profile = self.profile['sharedInputs']
        absorption, source, digest = pair_arrays(self.profile, self.bundle)
        self.assertEqual(len(absorption), 4000)
        self.assertEqual((absorption[0][0], absorption[-1][0]), (0.005, 20.0))
        self.assertTrue(all(y == 1e6 for _, y in absorption))
        self.assertEqual(profile['absorption']['unit'], '1/m')
        self.assertEqual(len(source), 2366)
        self.assertEqual(profile['illumination']['xUnit'], 'vacuum nm')
        self.assertEqual(profile['illumination']['yUnit'], 'W/m2/nm')
        self.assertEqual(len(digest), 64)

    def test_native_receipt_binds_same_raw_inputs_and_binary_arrays(self):
        native_path = ROOT / 'paired-am0-evidence/native.json'
        native = json.loads(native_path.read_bytes(), object_pairs_hook=unique)
        expected_input = hashlib.sha256(b'CD058-PAIRED-INPUT-v1\0' + self.profile_raw + self.bundle_raw).hexdigest()
        _, _, arrays_digest = pair_arrays(self.profile, self.bundle)
        self.assertEqual(native['inputSHA256'], expected_input)
        self.assertEqual(native['sharedArraysSHA256'], arrays_digest)
        self.assertEqual(native['sourceSHA256'], self.bundle['source']['sha256'])
        self.assertEqual(native['nativeCaseCount'], 4)
        self.assertIn(native['status'], ('native-cases-complete-awaiting-pinned-upstream-pair', 'native-cases-produced-with-abstentions'))
        for row in native['results']:
            if row['nativeStatus'] == 'unknown':
                self.assertTrue(row['reason'] and row['component'])
                self.assertIn('workLimits', row)
                self.assertIn('coverage', row)
        self.assertEqual([row['caseId'] for row in native['results']], [f'paired-case-{i}-{j}' for i in range(2) for j in range(2)])

    def test_comparison_threshold_is_frozen_and_not_acceptance(self):
        check = self.profile['predeclaredComparison']['passDiagnosticOnly']
        self.assertEqual(check['maximumAbsoluteFractionDifference'], 0.002)
        self.assertEqual(check['maximumRelativeDifference'], 0.01)
        self.assertIn('not a certified numerical error bound', check['reason'])
        self.assertEqual(self.profile['referenceSource']['sourceSHA256'], self.bundle['source']['sha256'])

    def test_only_finite_active_support_and_nonqualification_are_declared(self):
        scope = self.profile['referenceSource']['usage']
        self.assertIn('finite active-band', scope)
        for claim in ('no published-material validation', 'no achieved-cell-efficiency claim', 'no scientific admission'):
            self.assertIn(claim, self.profile['predeclaredComparison']['scopeRestrictions'])


if __name__ == '__main__':
    unittest.main()
