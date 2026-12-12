#!/usr/bin/env python3
"""Hosted-only official Molstar subset staging for the DataViewer release."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import runpy
import stat
import sys
import time

REPOSITORY = 'wowo515151/crystal-developer'
WORKFLOW = '.github/workflows/dataviewer-pages.yml'
PACKAGE_URL = 'https://registry.npmjs.org/molstar/-/molstar-5.13.0.tgz'
PACKAGE_SRI = 'sha512-pMXXhPGkbjYeZwPbHSTvQmUJ+wXpLVphDF0n90piy1OtYrUCCr6Z3MFqWjV6Kjcd44hU0U2myQMnPulb4MC1FQ=='
PACKAGE_SHA256 = 'fa33b843306f3c0619b6bc6e165a2e9be95afbe32d63e9534c049a94fb44981e'
PIN_BYTES = 3131
PIN_SHA256 = '10fcf34a06dcd77d2a8c7dbc24924b5d88310d21c83682c1aee13e5d9d3068ed'
INSPECTOR_BYTES = 42176
INSPECTOR_SHA256 = '7e3c4dda972ebc425c5e7443b31a1e088e5ea391e515a151ba5c7d3d7ea77c3b'
LICENSE_BYTES = 1088
LICENSE_SHA256 = 'aa42900c6ea7bfcf22d25a4c369025e01a526c66501fd9193f9a8aecee7a0753'
ENGINE_DIR = 'assets/solvers/molstar-5.13.0'
MAX_MODULE_BYTES = 4 * 1024 * 1024


class StageError(Exception):
    pass


def require(condition: bool, code: str) -> None:
    if not condition:
        raise StageError(code)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def regular_file(path: Path, limit: int) -> bytes:
    info = path.lstat()
    reparse = bool(getattr(info, 'st_file_attributes', 0) & getattr(stat, 'FILE_ATTRIBUTE_REPARSE_POINT', 0x400))
    require(stat.S_ISREG(info.st_mode) and not stat.S_ISLNK(info.st_mode) and not reparse and info.st_nlink == 1, 'file_type_rejected')
    require(0 < info.st_size <= limit, 'file_size_rejected')
    data = path.read_bytes()
    require(len(data) == info.st_size and len(data) <= limit, 'file_changed_while_reading')
    return data


def identity(root: Path) -> dict[str, str]:
    env = os.environ
    require(env.get('GITHUB_ACTIONS') == 'true', 'github_actions_required')
    require(env.get('RUNNER_ENVIRONMENT') == 'github-hosted' and env.get('RUNNER_OS') == 'Linux', 'standard_github_runner_required')
    require(env.get('GITHUB_REPOSITORY') == REPOSITORY, 'repository_identity_rejected')
    require(env.get('GITHUB_EVENT_NAME') == 'workflow_dispatch', 'manual_release_event_required')
    require(env.get('GITHUB_REF') == 'refs/heads/main', 'default_branch_required')
    require(env.get('GITHUB_WORKFLOW_REF') == f'{REPOSITORY}/{WORKFLOW}@refs/heads/main', 'public_release_workflow_required')
    require(env.get('HOSTED_EXECUTION_AUTHORIZED') == 'true', 'hosted_execution_authorization_required')
    commit = env.get('GITHUB_SHA', '').lower()
    require(re.fullmatch(r'[a-f0-9]{40}', commit) is not None and env.get('EXPECTED_SOURCE_COMMIT', '').lower() == commit, 'source_commit_identity_rejected')
    workspace = Path(env.get('GITHUB_WORKSPACE', '')).resolve()
    require(workspace == root.resolve(), 'workspace_identity_rejected')
    run_id, attempt = env.get('GITHUB_RUN_ID', ''), env.get('GITHUB_RUN_ATTEMPT', '')
    require(run_id.isdecimal() and attempt.isdecimal(), 'run_identity_rejected')
    return {'repository': REPOSITORY, 'branch': 'main', 'commit': commit, 'runId': run_id, 'attempt': attempt}


def load_pin_manifest(root: Path) -> tuple[dict, bytes]:
    raw = regular_file(root / 'scripts/molstar-tmalign-module-pins.json', 32 * 1024)
    require(len(raw) == PIN_BYTES and digest(raw) == PIN_SHA256, 'delivered_git_lf_pin_manifest_mismatch')
    manifest = json.loads(raw.decode('utf-8'))
    require(manifest.get('schema') == 'molstar-tmalign-hosted-probe-pins/v1', 'pin_manifest_schema')
    package = manifest.get('package', {})
    require(package.get('name') == 'molstar' and package.get('version') == '5.13.0', 'package_identity_pin')
    require(package.get('tarballURL') == PACKAGE_URL and package.get('expectedSRI') == PACKAGE_SRI, 'package_url_or_sri_pin')
    require(package.get('archiveBytes') == 17781957 and package.get('archiveSha256') == PACKAGE_SHA256, 'package_archive_pin')
    modules = manifest.get('modules')
    require(isinstance(modules, list) and len(modules) == 12 and manifest.get('requiredModuleCount') == 12, 'module_inventory_count')
    paths = []
    for item in modules:
        require(isinstance(item, dict) and set(item) == {'path', 'bytes', 'sha256'}, 'module_pin_shape')
        name = item.get('path', '')
        require(name.startswith('lib/') and '\\' not in name and all(part not in ('', '.', '..') for part in name.split('/')), 'module_path_rejected')
        require(PurePosixPath(name).suffix == '.js' and isinstance(item.get('bytes'), int) and 0 < item['bytes'] <= MAX_MODULE_BYTES, 'module_size_or_extension')
        require(re.fullmatch(r'[a-f0-9]{64}', item.get('sha256', '')) is not None, 'module_hash_shape')
        paths.append(name)
    require(len(set(paths)) == 12 and manifest.get('entryPath') in paths, 'module_path_duplicate_or_entry_missing')
    license_pin = manifest.get('license', {})
    require(license_pin.get('path') == 'LICENSE' and license_pin.get('bytes') == LICENSE_BYTES and license_pin.get('sha256') == LICENSE_SHA256, 'license_pin_mismatch')
    require(manifest.get('closureProof') is False and manifest.get('licenseApplicabilityClosed') is False, 'scope_claim_rejected')
    return manifest, raw


def load_inspector(root: Path) -> dict:
    path = root / 'scripts/molstar-static-inspection.py'
    raw = regular_file(path, 2 * 1024 * 1024)
    require(len(raw) == INSPECTOR_BYTES and digest(raw) == INSPECTOR_SHA256, 'owned_inspector_pin_mismatch')
    definitions = runpy.run_path(str(path), run_name='molstar_static_inspector_definitions_only')
    required = ('fetch_pinned_archive', 'sri_matches', 'bounded_gzip_expand', 'index_tar_members', 'read_member_bytes', 'legal_metadata')
    require(all(callable(definitions.get(name)) for name in required), 'owned_inspector_api_missing')
    require(definitions.get('PACKAGE_URL') == PACKAGE_URL and definitions.get('PACKAGE_SRI') == PACKAGE_SRI, 'owned_inspector_package_pin_mismatch')
    return definitions


def safe_package_path(value: str) -> Path:
    path = PurePosixPath(value)
    require(not path.is_absolute() and '\\' not in value and all(part not in ('', '.', '..') for part in path.parts), 'unsafe_package_path')
    return Path(*path.parts)


def write_new(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with path.open('xb') as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    path.chmod(0o644)


def stage(root: Path, stage_root: Path) -> dict:
    identity_record = identity(root)
    temp = Path(os.environ['RUNNER_TEMP']).resolve()
    stage_root = stage_root.resolve()
    require(stage_root.parent == temp and stage_root.name == f"public-solver-runtimes-{identity_record['runId']}-{identity_record['attempt']}", 'stage_root_outside_current_runner')
    require(stage_root.is_dir() and not stage_root.is_symlink(), 'stage_root_missing_or_linked')
    destination = stage_root / ENGINE_DIR
    require(not destination.exists(), 'molstar_destination_already_exists')
    manifest, pin_bytes = load_pin_manifest(root)
    inspector = load_inspector(root)
    deadline = time.monotonic() + 180
    archive_bytes = inspector['fetch_pinned_archive'](deadline)
    require(len(archive_bytes) == 17781957 and inspector['sri_matches'](archive_bytes, PACKAGE_SRI)
            and digest(archive_bytes) == PACKAGE_SHA256, 'official_archive_integrity_mismatch')
    expanded = inspector['bounded_gzip_expand'](archive_bytes)
    archive, members, inventory = inspector['index_tar_members'](expanded)
    selected: list[tuple[str, bytes]] = []
    try:
        require(inventory.get('fileCount') == 6508 and inventory.get('unpackedBytes') == 84399386, 'archive_inventory_mismatch')
        package_bytes = inspector['read_member_bytes'](archive, members, 'package.json', 64 * 1024)
        package = json.loads(package_bytes.decode('utf-8'))
        require(package.get('name') == 'molstar' and package.get('version') == '5.13.0' and package.get('license') == 'MIT', 'declared_package_metadata_mismatch')
        for pin in list(manifest['modules']) + [manifest['license']]:
            data = inspector['read_member_bytes'](archive, members, pin['path'], MAX_MODULE_BYTES)
            require(len(data) == pin['bytes'] and digest(data) == pin['sha256'], 'selected_member_hash_mismatch')
            selected.append((pin['path'], data))
        license_data = next(data for name, data in selected if name == 'LICENSE')
        legal = inspector['legal_metadata']('LICENSE', license_data)
        require(legal.get('utf8Text') is True and legal.get('mitPermissionMarkerPresent') is True
                and legal.get('copyrightMarkerPresent') is True and legal.get('sha256') == LICENSE_SHA256, 'original_license_check_failed')
    finally:
        archive.close()
    for name, data in selected:
        write_new(destination / safe_package_path(name), data)
    source_files = [{'path': name, 'bytes': len(data), 'sha256': digest(data),
                     'role': 'original-upstream-license' if name == 'LICENSE' else 'unchanged-upstream-module'}
                    for name, data in selected]
    runtime_manifest = {
        'schema': 'crystaldeveloper.molstar-tmalign-public-runtime.v1',
        'source': identity_record,
        'upstream': {'name': 'molstar', 'version': '5.13.0', 'tarballURL': PACKAGE_URL,
                     'archiveBytes': len(archive_bytes), 'archiveSha256': PACKAGE_SHA256,
                     'archiveSRI': PACKAGE_SRI, 'declaredLicense': 'MIT'},
        'runtime': {'entry': 'lib/mol-math/linear-algebra/3d/tm-align.js', 'api': 'TMAlign.compute({a,b})',
                    'transform': 'upstream Vec3.transformMat4; moving B to reference A',
                    'moduleCount': 12, 'moduleBytes': sum(item['bytes'] for item in manifest['modules'])},
        'license': {'path': 'LICENSE', 'bytes': LICENSE_BYTES, 'sha256': LICENSE_SHA256,
                    'fullOriginalTextIncluded': True, 'packageWideLicenseClosureClaimed': False},
        'sourcePinManifest': {'path': 'scripts/molstar-tmalign-module-pins.json', 'bytes': len(pin_bytes), 'sha256': digest(pin_bytes)},
        'files': source_files,
        'scope': 'Official exact-SRI npm archive inspected only on authorized standard GitHub hosted release runner; only the 12 exact pinned ES modules and complete original LICENSE are copied. No npm installation, lifecycle scripts, package build, or local foreign-code execution.',
    }
    manifest_bytes = (json.dumps(runtime_manifest, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n').encode('utf-8')
    write_new(destination / 'runtime-manifest.json', manifest_bytes)
    stage_files = source_files + [{'path': 'runtime-manifest.json', 'bytes': len(manifest_bytes), 'sha256': digest(manifest_bytes)}]
    published_files = [{'path': f'{ENGINE_DIR}/{item["path"]}', 'bytes': item['bytes'], 'sha256': item['sha256']} for item in stage_files]
    return {'directory': ENGINE_DIR, 'files': published_files, 'runtimeManifestSha256': digest(manifest_bytes),
            'upstreamVersion': '5.13.0', 'moduleCount': 12, 'licenseIncluded': True}


def main() -> int:
    try:
        root = Path(__file__).resolve().parents[1]
        require(len(sys.argv) == 2, 'stage_root_argument_required')
        result = stage(root, Path(sys.argv[1]))
        print(json.dumps(result, sort_keys=True, separators=(',', ':')))
        return 0
    except Exception as error:
        code = error.args[0] if isinstance(error, StageError) and error.args else 'molstar_stage_failed'
        print(json.dumps({'state': 'failed', 'code': str(code)[:80]}, separators=(',', ':')), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
