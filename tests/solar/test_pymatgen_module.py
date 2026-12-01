"""Only first-party synthetic bytes/syntax and network mocks; no upstream fetch."""
from contextlib import contextmanager
from email.message import Message
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import ssl
import unittest
from unittest.mock import patch
import urllib.error

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_pymatgen_inert_tests', ROOT / 'solar-pipeline/inspect-pymatgen-module.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)


@contextmanager
def fake_deadline():
    yield float('inf')


class Response:
    def __init__(self, raw, *, status=200, url=None, declared=None, media='text/plain', encoding='identity'):
        self.status, self.raw, self.stream, self.reads, self.closed = status, raw, io.BytesIO(raw), 0, False
        self.url = url or M.BASE + M.PINS['module']['path']
        self.headers = Message()
        self.headers['Content-Type'] = media
        self.headers['Content-Length'] = str(len(raw)) if declared is None else declared
        self.headers['Content-Encoding'] = encoding

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        self.closed = True

    def geturl(self):
        return self.url

    def read(self, count):
        self.reads += 1
        return self.stream.read(count)


def synthetic_fetch(response, raw=None):
    body = response.raw if raw is None else raw
    pins = {'module': {'path': M.PINS['module']['path'], 'bytes': len(body), 'gitBlobSHA1': M.git_blob(body)}}
    with patch.object(M, 'host_guard'), patch.object(M, 'deadline', fake_deadline), patch.object(M, 'PINS', pins), patch.object(M, 'opener') as opener:
        opener.return_value.open.return_value = response
        result = M.fetch('module')
        request = opener.return_value.open.call_args.args[0]
        assert request.full_url == M.BASE + pins['module']['path']
        assert opener.return_value.open.call_args.kwargs == {'timeout': 30}
        return result


class PymatgenInspectionTests(unittest.TestCase):
    def test_exact_two_official_pins_no_spectrum_wheel_or_archive(self):
        self.assertEqual(set(M.PINS), {'module', 'license'})
        self.assertEqual(M.COMMIT, 'e3fdb6d4bb2a3bc1622f4c133e088d660f0c3c26')
        self.assertEqual(M.PINS['module'], {'path': 'src/pymatgen/analysis/solar/slme.py', 'bytes': 9792, 'gitBlobSHA1': '6b1be149831acb17603afd6dc8d7378e9470c649'})
        self.assertEqual(M.PINS['license'], {'path': 'LICENSE', 'bytes': 1167, 'gitBlobSHA1': '5533d21a204942bc370fab54a4472e121820dc37'})
        self.assertEqual(M.LIMITS['bytes'], 32768)

    def test_git_blob_header_hash_and_independent_sha256(self):
        raw = b'first-party fixture\n'
        expected = hashlib.sha1(b'blob 20\x00' + raw).hexdigest()
        result = M.verify_payload(raw, 20, expected)
        self.assertEqual(result['firstObservedSHA256'], hashlib.sha256(raw).hexdigest())
        for data, size, blob in ((raw + b'x', 20, expected), (raw, 20, '0' * 40), (b'', 0, '0' * 40), (b'x' * 32769, 32769, '0' * 40)):
            with self.assertRaises(M.InspectionError):
                M.verify_payload(data, size, blob)

    def test_inspection_never_executes_top_level_or_function_body(self):
        source = b'raise RuntimeError("PRIVATE_SECRET")\nexec("PRIVATE_CODE")\ndef slme():\n    return __import__("PRIVATE_IMPORT")\n'
        with patch('builtins.exec', side_effect=AssertionError('source execution')):
            result = M.inspect_module(source)
        self.assertEqual(result['dynamicCallCount'], 2)
        self.assertFalse(result['sourceExecuted'])
        self.assertFalse(result['algorithmExecuted'])
        self.assertNotIn('PRIVATE_', json.dumps(result))

    def test_code_shaped_secret_identifiers_docstrings_and_strings_are_withheld(self):
        raw = b'''"""SECRET_DOCSTRING"""
import SECRET_MODULE as SECRET_ALIAS
def SECRET_FUNCTION(SECRET_ARGUMENT="SECRET_DEFAULT"):
    SECRET_ALIAS.SECRET_CALL("SECRET_STRING")
'''
        result = M.inspect_module(raw)
        text = json.dumps(result)
        self.assertNotIn('SECRET_', text)
        self.assertFalse(result['allDirectImportModulesRecognized'])
        self.assertEqual(result['functions'][0]['name']['kind'], 'unlisted-identifier')

    def test_import_aliases_and_conditional_direct_closure_are_explicit(self):
        raw = b'from __future__ import annotations\nimport numpy as np\nfrom scipy.integrate import quad\nif TYPE_CHECKING:\n    from typing import Any\ndef slme(energy: Any):\n    return np.exp(energy)\n'
        result = M.inspect_module(raw)
        self.assertEqual(result['callCounts']['numpy.exp'], 1)
        self.assertTrue(result['allDirectImportModulesRecognized'])
        self.assertTrue(result['imports'][-1]['conditional'])
        self.assertIn('transitive-and-control-flow-unresolved', result['closureScope'])

    def test_illumination_reader_traces_assigned_path_and_only_allowed_basename(self):
        raw = b'import numpy as np\nfrom pathlib import Path\nmodule_dir = Path(__file__).parent\ndef slme():\n    solar_file = module_dir / "SECRET_DIRECTORY" / "am1.5G.dat"\n    return np.loadtxt(solar_file, skiprows=2)\n'
        result = M.inspect_module(raw)
        self.assertEqual(len(result['dataReadCalls']), 1)
        read = result['dataReadCalls'][0]
        self.assertEqual(read['reader'], 'numpy.loadtxt')
        self.assertEqual(read['phase'], 'deferred-function-body')
        self.assertIn('am1.5G.dat', json.dumps(read))
        self.assertNotIn('SECRET_DIRECTORY', json.dumps(result))
        self.assertEqual(read['arguments'][0]['kind'], 'assigned-expression')

    def test_unrelated_filename_prose_is_not_reported_as_a_loader_boundary(self):
        result = M.inspect_module(b'"am1.5G.dat is mentioned in prose"\nfilename="am1.5G.dat"\n')
        self.assertEqual(result['dataReadCalls'], [])
        self.assertNotIn('am1.5G.dat', json.dumps(result))

    def test_unresolved_path_method_read_is_visible_without_claiming_a_receiver(self):
        result = M.inspect_module(b'def slme(path):\n    return path.read_text()\n')
        self.assertEqual(result['dataReadCalls'][0]['reader'], 'unresolved-receiver.read_text')
        self.assertEqual(result['dataReadCalls'][0]['receiverResolution'], 'unresolved')

    def test_module_defaults_decorators_annotations_and_body_calls_have_phases(self):
        raw = b'import numpy as np\n@np.exp(1)\ndef slme(temperature=open("SECRET_DEFAULT")) -> np.exp(2):\n    return np.exp(3)\n'
        result = M.inspect_module(raw)
        self.assertEqual(result['callPhases']['module-time'], 3)
        self.assertEqual(result['callPhases']['deferred-function-body'], 1)
        self.assertEqual(result['dataReadCalls'][0]['phase'], 'module-time')
        self.assertNotIn('SECRET_DEFAULT', json.dumps(result))
        deferred = M.inspect_module(b'from __future__ import annotations\nimport numpy as np\nenergy: np.exp(1)\ndef slme(energy: np.exp(2)): pass\n')
        self.assertEqual(deferred['callPhases']['deferred-annotation'], 2)

    def test_safe_defaults_are_numeric_boolean_none_or_fixed_units_only(self):
        result = M.inspect_module(b'def slme(temperature=300, thickness=-0.5, plot=False, data=None, units="eV", args="SECRET_DEFAULT"): pass\n')
        args = result['functions'][0]['arguments']
        self.assertEqual(args[0]['default'], {'kind': 'number', 'value': 300})
        self.assertEqual(args[1]['default'], {'kind': 'number', 'value': -0.5})
        self.assertEqual(args[2]['default']['value'], False)
        self.assertEqual(args[3]['default']['value'], None)
        self.assertEqual(args[4]['default']['unitToken'], 'eV')
        self.assertNotIn('SECRET_DEFAULT', json.dumps(result))

    def test_lambda_and_generator_bodies_remain_deferred(self):
        result = M.inspect_module(b'import numpy as np\nf=lambda data=open("SECRET"): np.exp(1)\ng=(np.exp(x) for x in range(2))\n')
        self.assertEqual(result['callPhases']['module-time'], 2)
        self.assertEqual(result['callPhases']['deferred-lambda-body'], 1)
        self.assertEqual(result['callPhases']['deferred-generator-body'], 1)
        self.assertNotIn('SECRET', json.dumps(result))

    def test_function_local_shadowing_never_masquerades_as_numpy_loader(self):
        result = M.inspect_module(b'import numpy as np\ndef slme():\n    np.loadtxt("am1.5G.dat")\n    np = 7\n')
        self.assertNotIn('numpy.loadtxt', result['callCounts'])
        self.assertEqual(result['dataReadCalls'][0]['receiverResolution'], 'unresolved')

    def test_local_import_function_class_and_deletion_bind_before_their_statement(self):
        for later in ['import math as np', 'from math import pi as np', 'def np(): pass', 'class np: pass', 'del np']:
            source = ('import numpy as np\ndef slme():\n    np.loadtxt("am1.5G.dat")\n    ' + later + '\n').encode()
            result = M.inspect_module(source)
            self.assertNotIn('numpy.loadtxt', result['callCounts'])
            self.assertEqual(result['dataReadCalls'][0]['receiverResolution'], 'unresolved')

    def test_actual_local_import_before_use_and_unshadowed_global_remain_resolvable(self):
        for source in [b'def slme():\n    import numpy as np\n    return np.loadtxt("am1.5G.dat")\n',
                       b'import numpy as np\ndef slme():\n    return np.loadtxt("am1.5G.dat")\n']:
            result = M.inspect_module(source)
            self.assertEqual(result['callCounts']['numpy.loadtxt'], 1)
            self.assertEqual(result['dataReadCalls'][0]['receiverResolution'], 'syntactic-binding-only')

    def test_nested_body_and_comprehension_bindings_do_not_poison_enclosing_function(self):
        source = b'''import numpy as np
def slme():
    def nested():
        np = 7
    class Material:
        np = 8
    f = lambda np: np
    values = [np for np in range(2)]
    return np.loadtxt("am1.5G.dat")
'''
        result = M.inspect_module(source)
        self.assertEqual(result['callCounts']['numpy.loadtxt'], 1)
        self.assertEqual(result['dataReadCalls'][0]['scope'], {'token': 'slme'})

    def test_global_nonlocal_remain_unresolved_but_nested_new_local_can_resolve(self):
        sources = [b'import numpy as np\ndef slme():\n    global np\n    import numpy as np\n    return np.loadtxt("am1.5G.dat")\n',
                   b'def main():\n    import numpy as np\n    def slme():\n        nonlocal np\n        return np.loadtxt("am1.5G.dat")\n']
        for source in sources:
            result = M.inspect_module(source)
            self.assertNotIn('numpy.loadtxt', result['callCounts'])
            self.assertEqual(result['dataReadCalls'][0]['receiverResolution'], 'unresolved')
            self.assertEqual(result['functions'][-1]['unresolvedExternalBindingCount'], 1)
        source = b'import numpy as np\ndef main():\n    global np\n    def slme():\n        import numpy as np\n        return np.loadtxt("am1.5G.dat")\n'
        self.assertEqual(M.inspect_module(source)['callCounts']['numpy.loadtxt'], 1)

    def test_conditional_scope_merge_preserves_nested_locals_and_invalidates_local_imports(self):
        source = b'import numpy as np\ndef slme():\n    if True:\n        def nested():\n            np = 7\n    return np.loadtxt("am1.5G.dat")\n'
        self.assertEqual(M.inspect_module(source)['callCounts']['numpy.loadtxt'], 1)
        source = b'import numpy as np\nif True:\n    import math as np\nnp.loadtxt("am1.5G.dat")\n'
        result = M.inspect_module(source)
        self.assertNotIn('numpy.loadtxt', result['callCounts'])
        self.assertEqual(result['dataReadCalls'][0]['receiverResolution'], 'unresolved')

    def test_delete_and_destructuring_invalidate_alias_until_actual_reimport(self):
        for target in ['del np', 'np, filename = data', '[np, *args] = data']:
            source = ('def slme(data):\n    import numpy as np\n    ' + target + '\n    np.loadtxt("am1.5G.dat")\n    import numpy as np\n    np.loadtxt("am1.5G.dat")\n').encode()
            result = M.inspect_module(source)
            self.assertEqual(result['callCounts']['numpy.loadtxt'], 1)
            self.assertEqual([row['receiverResolution'] for row in result['dataReadCalls']], ['unresolved', 'syntactic-binding-only'])

    def test_mutation_augmented_and_named_assignment_cannot_preserve_stale_alias(self):
        for mutation in ['np.loadtxt = data', 'np[0] = data', 'np += data', '(np := data)']:
            source = ('import numpy as np\n' + mutation + '\nnp.loadtxt("am1.5G.dat")\n').encode()
            result = M.inspect_module(source)
            self.assertNotIn('numpy.loadtxt', result['callCounts'])
            self.assertEqual(result['dataReadCalls'][-1]['receiverResolution'], 'unresolved')

    def test_list_set_dict_comprehension_targets_are_isolated_and_outer_alias_is_restored(self):
        for expression in ['[np.loadtxt("am1.5G.dat") for np in data]', '{np.loadtxt("am1.5G.dat") for np in data}',
                           '{np: np.loadtxt("am1.5G.dat") for np in data}']:
            source = ('import numpy as np\nvalues = ' + expression + '\nnp.loadtxt("am1.5G.dat")\n').encode()
            result = M.inspect_module(source)
            self.assertEqual(result['callCounts']['numpy.loadtxt'], 1)
            self.assertEqual([row['receiverResolution'] for row in result['dataReadCalls']], ['unresolved', 'syntactic-binding-only'])

    def test_generator_outer_iterable_uses_outer_alias_but_body_target_stays_unresolved(self):
        source = b'import numpy as np\nvalues = (np.loadtxt("am1.5G.dat") for np in np.loadtxt("am1.5G.dat"))\nnp.loadtxt("am1.5G.dat")\n'
        result = M.inspect_module(source)
        self.assertEqual(result['callCounts']['numpy.loadtxt'], 2)
        self.assertEqual([row['receiverResolution'] for row in result['dataReadCalls']], ['syntactic-binding-only', 'unresolved', 'syntactic-binding-only'])
        self.assertEqual(result['dataReadCalls'][1]['phase'], 'deferred-generator-body')
        source = b'import numpy as np\nvalues = [(np := data) for value in data]\nnp.loadtxt("am1.5G.dat")\n'
        self.assertNotIn('numpy.loadtxt', M.inspect_module(source)['callCounts'])

    def test_exception_string_binder_is_local_before_handler_and_cleared_afterward(self):
        source = b'import numpy as np\ndef slme():\n    np.loadtxt("am1.5G.dat")\n    try:\n        pass\n    except Exception as np:\n        np.loadtxt("am1.5G.dat")\n    np.loadtxt("am1.5G.dat")\n'
        result = M.inspect_module(source)
        self.assertNotIn('numpy.loadtxt', result['callCounts'])
        self.assertEqual([row['receiverResolution'] for row in result['dataReadCalls']], ['unresolved'] * 3)
        source = b'def slme():\n    import numpy as np\n    try: pass\n    except Exception as np: pass\n    np.loadtxt("am1.5G.dat")\n'
        self.assertNotIn('numpy.loadtxt', M.inspect_module(source)['callCounts'])

    def test_match_string_captures_are_local_and_unresolved_without_leaking_nested_names(self):
        for pattern in ['np', '[*np]', '{"x": np}', '{**np}']:
            source = ('import numpy as np\ndef slme(data):\n    np.loadtxt("am1.5G.dat")\n    match data:\n        case ' + pattern + ':\n            np.loadtxt("am1.5G.dat")\n    np.loadtxt("am1.5G.dat")\n').encode()
            result = M.inspect_module(source)
            self.assertNotIn('numpy.loadtxt', result['callCounts'])
            self.assertEqual([row['receiverResolution'] for row in result['dataReadCalls']], ['unresolved'] * 3)
        source = b'import numpy as np\ndef slme(data):\n    def nested():\n        match data:\n            case np: pass\n    return np.loadtxt("am1.5G.dat")\n'
        self.assertEqual(M.inspect_module(source)['callCounts']['numpy.loadtxt'], 1)

    def test_dynamic_nested_call_and_builtin_aliases_are_counted(self):
        result = M.inspect_module(b'loader = eval\nloader("SECRET")\ngetattr(object(), "SECRET")()\n')
        self.assertEqual(result['callCounts']['eval'], 1)
        self.assertEqual(result['dynamicCallCount'], 2)
        self.assertNotIn('SECRET', json.dumps(result))

    def test_ast_bytes_depth_node_and_signature_resource_bounds(self):
        for raw in (b'', b'x' * 32769, b'\xff', b'def broken(:\n'):
            with self.assertRaises(M.InspectionError):
                M.inspect_module(raw)
        with self.assertRaises(M.InspectionError):
            M.inspect_module(('x=' + '[' * 70 + '1' + ']' * 70).encode())
        with self.assertRaises(M.InspectionError):
            M.inspect_module(('def slme(' + ','.join('a' + str(i) for i in range(65)) + '): pass').encode())

    def test_expression_assignment_cycles_and_branching_shapes_are_bounded(self):
        source = b'import numpy as np\na=b\nb=a\nnp.loadtxt(a)\n'
        result = M.inspect_module(source)
        self.assertLess(len(json.dumps(result)), 10000)
        source = b'import numpy as np\na="am1.5G.dat"\n' + b'\n'.join(('v'+str(i)+'=(' + ','.join(('a' if i == 0 else 'v'+str(i-1)) for _ in range(8)) + ')').encode() for i in range(12)) + b'\nnp.loadtxt(v11)'
        self.assertLess(len(json.dumps(M.inspect_module(source))), 20000)

    def test_mit_fixed_tokens_and_notice_hash_without_notice_body(self):
        raw = ('SECRET_COPYRIGHT\n' + '\n'.join(M.MIT_TOKENS.values())).encode()
        result = M.inspect_license(raw)
        self.assertTrue(result['standardMITGrantAndDisclaimerRecognized'])
        self.assertEqual(result['noticeSHA256'], hashlib.sha256(raw).hexdigest())
        self.assertNotIn('SECRET_COPYRIGHT', json.dumps(result))
        self.assertNotIn('Permission is hereby granted', json.dumps(result))
        self.assertFalse(M.inspect_license(b'not a MIT notice')['standardMITGrantAndDisclaimerRecognized'])

    def test_default_tls_proxy_disable_and_redirect_refusal(self):
        with patch.object(M.urllib.request, 'build_opener') as build:
            M.opener()
        handlers = build.call_args.args
        self.assertEqual(handlers[0].proxies, {})
        self.assertIsNone(handlers[1].redirect_request(None, None, 302, None, None, 'https://other.example/'))
        context = handlers[2]._context
        self.assertTrue(context.check_hostname)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)

    def test_fetch_is_host_guarded_and_unreviewed_file_has_no_network(self):
        with patch.object(M, 'opener') as opener, patch.object(M, 'host_guard', side_effect=M.InspectionError('HOST_BLOCKED')):
            with self.assertRaises(M.InspectionError):
                M.fetch('module')
            with self.assertRaises(M.InspectionError):
                M.fetch('am1.5G.dat')
        opener.assert_not_called()

    def test_mocked_fetch_exact_bytes_hash_timeout_and_response_cleanup(self):
        raw = b'# own synthetic fixture\n'
        response = Response(raw)
        self.assertEqual(synthetic_fetch(response), raw)
        self.assertTrue(response.closed)
        bad = Response(raw + b'x', declared=str(len(raw)))
        with self.assertRaises(M.InspectionError):
            synthetic_fetch(bad, raw)
        self.assertTrue(bad.closed)

    def test_http_identity_media_encoding_duplicate_and_declared_size_guards(self):
        raw = b'x'
        for response in (Response(raw, status=302), Response(raw, url='https://elsewhere.example/'), Response(raw, media='text/html'), Response(raw, encoding='gzip'), Response(raw, declared='99')):
            with self.assertRaises(M.InspectionError):
                synthetic_fetch(response)
            self.assertTrue(response.closed)
        duplicate = Response(raw)
        duplicate.headers['Content-Length'] = '1'
        with self.assertRaises(M.InspectionError):
            synthetic_fetch(duplicate)

    def test_missing_malformed_unknown_and_control_media_refuse_before_body_read(self):
        for media in [None, '', 'not-a-media-type', 'text', 'text/plain; charset=', 'text/plain; charset=utf-16',
                      'text/plain; charset=utf-8; charset=utf-8', 'text/plain; filename=PRIVATE',
                      'text/plain\x00', 'text/plain\nPRIVATE', 'text/plain; charset="utf-8', 'text/plain' + ' ' * 256]:
            response = Response(b'x')
            del response.headers['Content-Type']
            if media is not None:
                response.headers['Content-Type'] = media
            with self.assertRaises(M.InspectionError) as found:
                synthetic_fetch(response)
            self.assertEqual(found.exception.code, 'HTTP_MEDIA')
            self.assertEqual(response.reads, 0)
            self.assertTrue(response.closed)

    def test_explicit_plain_media_allows_only_closed_valid_charset_forms(self):
        for media in ['text/plain', 'TEXT/PLAIN; charset=UTF-8', 'text/plain; charset="utf-8"',
                      ' text/plain ; charset=us-ascii ', 'text/plain\t;\tcharset = "US-ASCII"']:
            response = Response(b'x', media=media)
            self.assertEqual(synthetic_fetch(response), b'x')
            self.assertTrue(response.closed)

    def test_stream_byte_bound_and_monotonic_total_deadline(self):
        raw = b'x' * 32769
        response = Response(raw)
        del response.headers['Content-Length']
        with self.assertRaises(M.InspectionError) as found:
            synthetic_fetch(response)
        self.assertEqual(found.exception.code, 'HTTP_BYTE_BOUND')
        self.assertTrue(response.closed)
        @contextmanager
        def expired():
            yield -1
        with patch.object(M, 'host_guard'), patch.object(M, 'deadline', expired), patch.object(M, 'opener') as opener:
            opener.return_value.open.return_value = Response(b'x', declared='9792')
            with self.assertRaises(M.InspectionError) as found:
                M.fetch('module')
        self.assertEqual(found.exception.code, 'HTTP_TOTAL_TIMEOUT')

    def test_http_error_response_is_closed_without_retaining_location_or_body(self):
        error = urllib.error.HTTPError(M.BASE, 302, 'SECRET_MESSAGE', Message(), io.BytesIO(b'SECRET_BODY'))
        with patch.object(M, 'host_guard'), patch.object(M, 'deadline', fake_deadline), patch.object(M, 'opener') as opener:
            opener.return_value.open.side_effect = error
            with self.assertRaises(M.InspectionError) as found:
                M.fetch('module')
        self.assertEqual(found.exception.code, 'HTTP_STATUS_OR_REDIRECT_REJECTED')
        self.assertNotIn('SECRET', str(found.exception))

    def test_hard_timer_restores_handler_and_cancels_alarm_on_success_and_failure(self):
        class Timer:
            SIGALRM, ITIMER_REAL = 14, 0
            def __init__(self):
                self.calls, self.handler, self.active = [], 'previous-handler', (0.0, 0.0)
            def getsignal(self, _which):
                return self.handler
            def getitimer(self, _which):
                return self.active
            def signal(self, _which, handler):
                self.handler = handler
            def setitimer(self, _which, seconds):
                self.calls.append(seconds)
        timer = Timer()
        with patch.object(M, 'signal', timer):
            with M.deadline():
                self.assertTrue(callable(timer.handler))
            self.assertEqual(timer.calls, [30, 0])
            self.assertEqual(timer.handler, 'previous-handler')
            with self.assertRaises(M.InspectionError) as found:
                with M.deadline():
                    timer.handler(14, None)
            self.assertEqual(found.exception.code, 'HTTP_TOTAL_TIMEOUT')
            self.assertEqual(timer.handler, 'previous-handler')
            timer.active = (1.0, 0.0)
            with self.assertRaises(M.InspectionError) as found:
                with M.deadline():
                    pass
            self.assertEqual(found.exception.code, 'NESTED_TIMER_UNSUPPORTED')


if __name__ == '__main__':
    unittest.main()
