import io
import json
import runpy
import unittest
import zipfile
from pathlib import Path

MODULE = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/capture-hosted-run.py'))
normalize = MODULE['normalize']
RUN, SOURCE, PROBE, PREFIX = '123', 'a' * 40, '12345678-1234-1234-1234-123456789abc', 'OWNED_TEST'


def metadata():
    return json.dumps({'databaseId': 123, 'headSha': SOURCE, 'status': 'completed', 'attempt': 1,
                       'conclusion': 'success', 'url': f'https://github.com/wowo515151/crystal-developer/actions/runs/{RUN}'}).encode()


def archive(conflict=False, repeat=False):
    result = {'sourceCommit': SOURCE, 'runId': RUN, 'probe': PROBE}
    cleanup = {'tempRemoved': True}
    def lines(value):
        return ('2026-12-20T00:00:00Z OWNED_TEST_RESULT=' + json.dumps(value) + '\n' +
                '2026-12-20T00:00:01Z OWNED_TEST_CLEANUP=' + json.dumps(cleanup) + '\n')
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as z:
        z.writestr('aggregate.txt', lines(result) * (2 if repeat else 1))
        z.writestr('step.txt', lines({**result, 'changed': True} if conflict else result))
    return out.getvalue()


class HostedRunEvidenceTests(unittest.TestCase):
    def test_equal_cross_entry_markers(self):
        receipt, result, cleanup = normalize(metadata(), archive(), RUN, SOURCE, PROBE, PREFIX)
        self.assertEqual(len(receipt['markers']), 4)
        self.assertEqual(result['sourceCommit'], SOURCE)
        self.assertTrue(cleanup['tempRemoved'])

    def test_conflicting_and_same_entry_repeats_rejected(self):
        for data in (archive(conflict=True), archive(repeat=True)):
            with self.assertRaises(ValueError):
                normalize(metadata(), data, RUN, SOURCE, PROBE, PREFIX)

    def test_wrong_identity_rejected(self):
        with self.assertRaises(ValueError):
            normalize(metadata(), archive(), RUN, 'b' * 40, PROBE, PREFIX)
        with self.assertRaises(ValueError):
            normalize(metadata(), archive(), RUN, SOURCE, '00000000-0000-0000-0000-000000000000', PREFIX)


if __name__ == '__main__':
    unittest.main()
