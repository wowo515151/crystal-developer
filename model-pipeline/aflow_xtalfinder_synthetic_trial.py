"""Bounded synthetic CLI trial for a pinned AFLOW-XtalFinder .deb.

This driver deliberately knows only about hand-authored synthetic POSCARs.
It makes exactly two-file CLI calls, checks both argument orders and emits a
small JSON summary. It does not read cohort structures, fit models, or infer
all-pairs results from grouped output.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import signal
import subprocess
import sys
import tempfile
import time
try:
    import resource
except ImportError:  # Importable for first-party parser tests on Windows.
    resource = None


DEB_SHA256 = "fdfb87dffbc46aa49eccf81b700acf0ee1266fe7236cdf5f4c3ec94512aca04e"
DEB_BYTES_EXPECTED = 22_151_102
DEB_BYTES_UPPER_BOUND = 25_000_000
MAX_OUTPUT_BYTES = 2_000_000
MAX_REPORT_BYTES = 16_000
MAX_TRIAL_SECONDS = 600
PER_CALL_SECONDS = 35
NORMALIZATION_PROTOCOL = "species-block-order-v1"
RELATIONS = ("same-species-material", "anonymous-structure")
ROOT = Path(__file__).resolve().parents[1]
REPORT_PATH = Path("aflow-xtalfinder-synthetic-evidence/report.json")
SOURCE_FILES = (
    "model-pipeline/aflow_xtalfinder_synthetic_trial.py",
    "model-pipeline/aflow-xtalfinder-synthetic-trial-policy.json",
    ".github/workflows/aflow-xtalfinder-v4.1-synthetic-pair-trial.yml",
    "policy/action-pins.json",
    "tests/model-training/test_aflow_xtalfinder_synthetic_trial.py",
)


def _poscar(title: str, lattice: tuple[tuple[int, int, int], ...],
            species: tuple[str, ...], counts: tuple[int, ...],
            positions: tuple[tuple[float, float, float], ...]) -> str:
    if sum(counts) != len(positions) or len(species) != len(counts):
        raise ValueError("fixture-shape")
    lines = [title, "1.0"]
    lines.extend("  ".join(str(value) for value in row) for row in lattice)
    lines.extend(("  ".join(species), "  ".join(str(value) for value in counts), "Direct"))
    lines.extend("  ".join(f"{value:.12f}" for value in row) for row in positions)
    return "\n".join(lines) + "\n"


def _fixtures(root: Path) -> dict[str, Path]:
    orthorhombic = ((3, 0, 0), (0, 4, 0), (0, 0, 5))
    base = _poscar("synthetic base", orthorhombic, ("Na", "Cl"), (1, 1),
                   ((0, 0, 0), (0.25, 0.5, 0.75)))
    # A generic fractional origin translation, wrapped into the unit cell.
    translated = _poscar("synthetic translated", orthorhombic, ("Na", "Cl"), (1, 1),
                         ((1 / 7, 2 / 9, 3 / 11),
                          ((0.25 + 1 / 7) % 1, (0.5 + 2 / 9) % 1, (0.75 + 3 / 11) % 1)))
    # Same Cartesian motif, with POSCAR species blocks listed in the other order.
    reordered = _poscar("synthetic species-order permutation", orthorhombic, ("Cl", "Na"), (1, 1),
                        ((0.25, 0.5, 0.75), (0, 0, 0)))
    site_order_base = _poscar("synthetic four-site base", orthorhombic, ("Na", "Cl"), (2, 2),
                              ((0, 0, 0), (0.5, 0.5, 0), (0.25, 0.5, 0.75), (0.75, 0, 0.25)))
    site_order_swapped = _poscar("synthetic four-site coordinate order", orthorhombic, ("Na", "Cl"), (2, 2),
                                 ((0.5, 0.5, 0), (0, 0, 0), (0.75, 0, 0.25), (0.25, 0.5, 0.75)))
    # Exact 2x1x1 supercell of base.
    supercell = _poscar("synthetic 2x1x1 supercell", ((6, 0, 0), (0, 4, 0), (0, 0, 5)),
                        ("Na", "Cl"), (2, 2),
                        ((0, 0, 0), (0.5, 0, 0), (0.125, 0.5, 0.75), (0.625, 0.5, 0.75)))
    # Unimodular row-basis shear U=[[1,1,0],[0,1,0],[0,0,1]];
    # the second site's fractional coordinate is transformed by U^-1.
    sheared = _poscar("synthetic unimodular basis shear", ((3, 4, 0), (0, 4, 0), (0, 0, 5)),
                      ("Na", "Cl"), (1, 1), ((0, 0, 0), (0.25, 0.25, 0.75)))
    renamed = _poscar("synthetic anonymous species change", orthorhombic, ("K", "F"), (1, 1),
                      ((0, 0, 0), (0.25, 0.5, 0.75)))
    changed_geometry = _poscar("synthetic same-formula coordinate mismatch", orthorhombic, ("Na", "Cl"), (1, 1),
                               ((0, 0, 0), (0.11, 0.17, 0.29)))
    changed_lattice = _poscar("synthetic same-formula lattice mismatch", ((3, 0, 0), (0, 4, 0), (0, 0, 15)),
                              ("Na", "Cl"), (1, 1), ((0, 0, 0), (0.25, 0.5, 0.75)))
    changed_ratio = _poscar("synthetic reduced-ratio mismatch", orthorhombic, ("Na", "Cl"), (1, 2),
                            ((0, 0, 0), (0.25, 0.5, 0.75), (0.75, 0.5, 0.25)))
    contents = {
        "base": base,
        "identity-copy": base.replace("synthetic base", "synthetic identity copy", 1),
        "translated": translated,
        "reordered": reordered,
        "site-order-base": site_order_base,
        "site-order-swapped": site_order_swapped,
        "supercell": supercell,
        "sheared": sheared,
        "renamed": renamed,
        "changed-ratio": changed_ratio,
        "same-formula-coordinate-mismatch": changed_geometry,
        "same-formula-lattice-mismatch": changed_lattice,
    }
    result = {}
    for key, content in contents.items():
        path = root / f"synthetic-{key}.poscar"
        path.write_text(content, encoding="ascii", newline="\n")
        result[key] = path
    return result


CASES = (
    ("identity", "base", "identity-copy", True, True),
    ("origin-translation", "base", "translated", True, True),
    ("species-block-order", "base", "reordered", True, True),
    ("site-coordinate-order", "site-order-base", "site-order-swapped", True, True),
    ("primitive-supercell", "base", "supercell", True, True),
    ("unimodular-cell-basis", "base", "sheared", True, True),
    ("anonymous-species-change", "base", "renamed", False, True),
    ("reduced-stoichiometry-change", "base", "changed-ratio", False, False),
    ("same-formula-coordinate-mismatch", "base", "same-formula-coordinate-mismatch", False, False),
    ("same-formula-lattice-mismatch", "base", "same-formula-lattice-mismatch", False, False),
)


def _normalize_poscar_species_blocks(content: str) -> str:
    """Sort species labels with counts and intact direct-coordinate blocks."""
    lines = content.splitlines(keepends=True)
    if len(lines) < 8:
        raise ValueError("poscar-too-short")
    species = lines[5].split()
    count_tokens = lines[6].split()
    if not species or len(species) != len(count_tokens):
        raise ValueError("poscar-species-count-shape")
    try:
        counts = [int(token) for token in count_tokens]
    except ValueError as error:
        raise ValueError("poscar-count-invalid") from error
    if any(count < 0 for count in counts) or len(set(species)) != len(species):
        raise ValueError("poscar-species-or-count-invalid")
    coordinate_line = 7
    if lines[coordinate_line].strip().lower().startswith("s"):
        coordinate_line += 1
    if coordinate_line >= len(lines) or not lines[coordinate_line].strip().lower().startswith("d"):
        raise ValueError("normalization-requires-direct-coordinates")
    site_start = coordinate_line + 1
    if len(lines) != site_start + sum(counts):
        raise ValueError("poscar-site-count-mismatch")
    blocks = []
    offset = site_start
    for label, count in zip(species, counts):
        blocks.append((label, count, lines[offset:offset + count]))
        offset += count
    blocks.sort(key=lambda item: item[0])
    normalized = lines[:5]
    normalized.extend(("  ".join(block[0] for block in blocks) + "\n",
                       "  ".join(str(block[1]) for block in blocks) + "\n"))
    normalized.extend(lines[7:site_start])
    for _, _, coordinates in blocks:
        normalized.extend(coordinates)
    result = "".join(normalized)
    if [block[0] for block in blocks] != sorted(species):
        raise ValueError("normalization-order-invalid")
    return result


def _normalized_fixtures(fixtures: dict[str, Path], root: Path) -> dict[str, Path]:
    root.mkdir(parents=True, exist_ok=True)
    normalized = {}
    for key, source in fixtures.items():
        destination = root / source.name
        destination.write_text(_normalize_poscar_species_blocks(source.read_text(encoding="ascii")),
                               encoding="ascii", newline="")
        normalized[key] = destination
    return normalized


def _normalization_hashes(original: dict[str, Path], normalized: dict[str, Path]) -> dict[str, dict[str, str]]:
    return {key: {
        "originalSha256": hashlib.sha256(original[key].read_bytes()).hexdigest(),
        "normalizedSha256": hashlib.sha256(normalized[key].read_bytes()).hexdigest(),
    } for key in sorted(original)}


def _deb_metadata(deb: Path) -> tuple[dict[str, str], list[dict[str, str]], str | None]:
    if not deb.is_file() or deb.stat().st_size <= 0 or deb.stat().st_size > DEB_BYTES_UPPER_BOUND:
        return {}, [], "artifact-size-or-file-invalid"
    if deb.stat().st_size != DEB_BYTES_EXPECTED:
        return {}, [], "artifact-size-mismatch"
    digest = hashlib.sha256(deb.read_bytes()).hexdigest()
    if digest != DEB_SHA256:
        return {}, [], "artifact-sha256-mismatch"
    try:
        fields = subprocess.run(["dpkg-deb", "-f", str(deb)], check=True, capture_output=True,
                               text=True, timeout=20, env={"PATH": "/usr/bin:/bin", "LANG": "C"}).stdout
    except (OSError, subprocess.SubprocessError):
        return {}, [], "dpkg-deb-metadata-failed"
    metadata = {}
    current_key = None
    for line in fields.splitlines():
        if ": " in line:
            key, value = line.split(": ", 1)
            metadata[key] = value
            current_key = key
        elif line[:1].isspace() and current_key:
            metadata[current_key] = f"{metadata[current_key]} {line.strip()}"
    if metadata.get("Package") != "aflow" or not metadata.get("Version", "").startswith("4.1") or metadata.get("Architecture") != "amd64":
        return metadata, [], "package-identity-mismatch"

    dependencies = []
    dependency_fields = [key for key in ("Pre-Depends", "Depends") if key in metadata]
    # Debian Policy makes Depends and Pre-Depends optional control fields. Their
    # absence is not malformed metadata and says nothing about ELF/runtime closure.
    # Conversely, a present but empty field is not treated as absent.
    if not dependency_fields:
        return metadata, [], None
    if any(not metadata[key].strip() for key in dependency_fields):
        return metadata, [], "dependency-syntax-unsupported"
    depends = ", ".join(metadata[key] for key in dependency_fields)
    for clause in depends.split(","):
        options = []
        for alternative in clause.split("|"):
            match = re.fullmatch(
                r"\s*([A-Za-z0-9][A-Za-z0-9+.-]*)(?::(?:any|native|amd64))?"
                r"(?:\s*\((<<|<=|=|>=|>>)\s*([^()]*)\))?\s*",
                alternative,
            )
            if not match:
                return metadata, dependencies, "dependency-syntax-unsupported"
            package, operator, required_version = match.groups()
            try:
                installed = subprocess.run(["dpkg-query", "-W", "-f=${db:Status-Status}\t${Version}", package],
                                           check=True, capture_output=True, text=True, timeout=10,
                                           env={"PATH": "/usr/bin:/bin", "LANG": "C"}).stdout.strip()
            except (OSError, subprocess.SubprocessError):
                continue
            status, _, installed_version = installed.partition("\t")
            if status != "installed" or not installed_version:
                continue
            if operator and required_version:
                try:
                    meets = subprocess.run(["dpkg", "--compare-versions", installed_version, operator, required_version],
                                           timeout=10, env={"PATH": "/usr/bin:/bin", "LANG": "C"}).returncode == 0
                except (OSError, subprocess.SubprocessError):
                    meets = False
                if not meets:
                    continue
            options.append({"package": package, "version": installed_version})
        if not options:
            return metadata, dependencies, "dependency-not-preinstalled"
        dependencies.append(options[0])
    return metadata, dependencies, None


def _source_hashes() -> dict[str, str]:
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in SOURCE_FILES}


def _linux_security_identity() -> dict[str, str] | None:
    try:
        status = (Path("/proc/self/status").read_text(encoding="ascii"))
        fields = {}
        for line in status.splitlines():
            key, separator, value = line.partition(":")
            if separator and key in {"CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb", "NoNewPrivs"}:
                fields[key] = value.strip()
        fields["networkNamespace"] = os.readlink("/proc/self/ns/net")
        return fields
    except OSError:
        return None


def _runtime_identity(network_isolation: str) -> tuple[dict[str, object], str | None]:
    security = _linux_security_identity()
    observed = {
        "githubActions": os.environ.get("GITHUB_ACTIONS"),
        "runnerEnvironment": os.environ.get("RUNNER_ENVIRONMENT"),
        "runnerOS": os.environ.get("RUNNER_OS"),
        "runnerArchitecture": os.environ.get("RUNNER_ARCH"),
        "imageOS": os.environ.get("ImageOS"),
        "imageVersion": os.environ.get("ImageVersion"),
        "repository": os.environ.get("GITHUB_REPOSITORY"),
        "commit": os.environ.get("GITHUB_SHA"),
        "ref": os.environ.get("GITHUB_REF"),
        "expectedDefaultBranchRef": os.environ.get("AFLOW_EXPECTED_REF"),
        "event": os.environ.get("GITHUB_EVENT_NAME"),
        "runId": os.environ.get("GITHUB_RUN_ID"),
        "runAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
        "pythonVersion": platform.python_version(),
        "pythonImplementation": sys.implementation.name,
        "uid": os.getuid() if hasattr(os, "getuid") else None,
        "euid": os.geteuid() if hasattr(os, "geteuid") else None,
        "gid": os.getgid() if hasattr(os, "getgid") else None,
        "linuxSecurityState": security,
        "networkIsolationRequested": network_isolation,
    }
    repo = observed["repository"]
    valid_repo = isinstance(repo, str) and bool(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo))
    valid_sha = isinstance(observed["commit"], str) and bool(re.fullmatch(r"[a-f0-9]{40}", observed["commit"]))
    valid_id = isinstance(observed["runId"], str) and observed["runId"].isdigit()
    expected = observed["expectedDefaultBranchRef"]
    base_ok = (
        observed["githubActions"] == "true"
        and observed["runnerEnvironment"] == "github-hosted"
        and observed["runnerOS"] == "Linux"
        and observed["runnerArchitecture"] == "X64"
        and observed["event"] == "workflow_dispatch"
        and observed["runAttempt"] == "1"
        and os.environ.get("HOSTED_EXECUTION_AUTHORIZED") == "true"
        and valid_repo and valid_sha and valid_id
        and isinstance(expected, str) and expected.startswith("refs/heads/")
        and observed["ref"] == expected
        and resource is not None
        and sys.version_info >= (3, 10)
        and observed["uid"] not in (None, 0)
        and security is not None
    )
    isolated_ok = False
    if network_isolation == "netns" and security is not None:
        expected_uid = os.environ.get("AFLOW_EXPECTED_UID")
        expected_gid = os.environ.get("AFLOW_EXPECTED_GID")
        host_netns = os.environ.get("AFLOW_HOST_NETNS")
        cap_fields = ("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb")
        caps_clear = all(security.get(key) == "0" * len(security.get(key, "")) and security.get(key) for key in cap_fields)
        isolated_ok = (
            expected_uid is not None and expected_uid.isdigit()
            and expected_gid is not None and expected_gid.isdigit()
            and observed["uid"] == int(expected_uid) and observed["euid"] == int(expected_uid)
            and observed["gid"] == int(expected_gid) and observed["uid"] != 0
            and isinstance(host_netns, str) and bool(host_netns)
            and security.get("networkNamespace") != host_netns
            and security.get("NoNewPrivs") == "1" and caps_clear
        )
    elif network_isolation == "unavailable":
        isolated_ok = observed["uid"] not in (None, 0)
    guard_ok = base_ok and isolated_ok
    return observed, None if guard_ok else "hosted-runtime-identity-guard"


def _output_limit_hit(stdout_bytes: int, stderr_bytes: int) -> bool:
    return stdout_bytes >= MAX_OUTPUT_BYTES or stderr_bytes >= MAX_OUTPUT_BYTES


def _set_child_file_limit() -> None:
    if resource is None:
        raise RuntimeError("POSIX file-size limit unavailable")
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_OUTPUT_BYTES, MAX_OUTPUT_BYTES))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def _set_child_memory_limit(memory_bytes: int) -> None:
    _set_child_file_limit()
    if resource is None or type(memory_bytes) is not int or memory_bytes < 256 * 1024 * 1024:
        raise RuntimeError("address-space limit unavailable")
    resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))


def _kill_process_group(process_id: int) -> None:
    if os.name != "posix":
        return
    try:
        os.killpg(process_id, signal.SIGKILL)
    except ProcessLookupError:
        pass


def _capture_bounded(command: list[str], cwd: Path, env: dict[str, str], timeout: float,
                     memory_bytes: int | None = None) -> dict[str, object]:
    """Run one local command with file-size caps and kill its whole process group on timeout."""
    started = time.monotonic()
    with tempfile.TemporaryFile() as stdout_file, tempfile.TemporaryFile() as stderr_file:
        try:
            preexec = _set_child_file_limit if memory_bytes is None else lambda: _set_child_memory_limit(memory_bytes)
            process = subprocess.Popen(command, cwd=cwd, env=env, stdout=stdout_file, stderr=stderr_file,
                                       start_new_session=True, preexec_fn=preexec)
        except (OSError, RuntimeError, subprocess.SubprocessError):
            return {"state": "process-start-failed", "callAttempted": False}
        try:
            return_code = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            _kill_process_group(process.pid)
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                return {"state": "timeout-kill-unconfirmed", "callAttempted": True,
                        "elapsedSeconds": round(time.monotonic() - started, 4)}
            return {"state": "call-timeout", "callAttempted": True,
                    "elapsedSeconds": round(time.monotonic() - started, 4)}
        elapsed = round(time.monotonic() - started, 4)
        stdout_size, stderr_size = stdout_file.tell(), stderr_file.tell()
        _kill_process_group(process.pid)
        if _output_limit_hit(stdout_size, stderr_size):
            return {"state": "output-limit", "callAttempted": True, "elapsedSeconds": elapsed}
        stdout_file.seek(0)
        stdout = stdout_file.read(MAX_OUTPUT_BYTES).decode("utf-8", errors="replace")
        return {"state": "exited", "callAttempted": True, "elapsedSeconds": elapsed,
                "returnCode": return_code, "stdout": stdout}


def _group_outcome(stdout: str, left_name: str, right_name: str) -> bool | None:
    try:
        data = json.loads(stdout)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(data, list) or not data:
        return None
    representatives: list[str] = []
    duplicate_names: list[str] = []
    for group in data:
        if not isinstance(group, dict):
            return None
        representative = group.get("structure_representative")
        if not isinstance(representative, dict) or not isinstance(representative.get("name"), str):
            return None
        representatives.append(PurePosixPath(representative["name"].replace("\\", "/")).name)
        duplicates = group.get("structures_duplicate")
        if not isinstance(duplicates, list):
            return None
        for duplicate in duplicates:
            if not isinstance(duplicate, dict) or not isinstance(duplicate.get("name"), str):
                return None
            duplicate_names.append(PurePosixPath(duplicate["name"].replace("\\", "/")).name)
    names = representatives + duplicate_names
    expected_names = {left_name, right_name}
    if len(names) != 2 or set(names) != expected_names:
        return None
    if duplicate_names:
        return (len(representatives) == 1 and len(duplicate_names) == 1
                and set(duplicate_names).issubset(expected_names))
    if len(representatives) == 2:
        return False
    return None


def _run_pair(executable: Path, left: Path, right: Path, mode: str, deadline: float,
              home: Path, per_call_seconds: float = PER_CALL_SECONDS,
              memory_bytes: int | None = None) -> dict[str, object]:
    if (type(per_call_seconds) not in (int, float) or not 0 < per_call_seconds < float("inf")
            or (memory_bytes is not None and (type(memory_bytes) is not int or memory_bytes < 256 * 1024 * 1024))):
        return {"observed": None, "state": "invalid-resource-limits", "callAttempted": False}
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return {"observed": None, "state": "trial-deadline", "callAttempted": False}
    mode_arg = "--compare_materials" if mode == RELATIONS[0] else "--compare_structures"
    command = [str(executable), f"{mode_arg}={left},{right}", "--print=json", "--screen_only", "--quiet",
               "--np=1", "--misfit_match=0.1", "--misfit_family=0.2", "--optimize_match"]
    env = {"PATH": "/usr/bin:/bin", "HOME": str(home), "LANG": "C", "LC_ALL": "C", "TMPDIR": str(home)}
    result = _capture_bounded(command, home, env, min(per_call_seconds, remaining), memory_bytes=memory_bytes)
    if result["state"] != "exited":
        return {"observed": None, **result}
    if result["returnCode"] != 0:
        return {"observed": None, "state": "solver-nonzero-exit", "elapsedSeconds": result["elapsedSeconds"], "callAttempted": True}
    observed = _group_outcome(result["stdout"], left.name, right.name)
    if observed is None:
        return {"observed": None, "state": "unrecognized-json-or-pair-accounting", "elapsedSeconds": result["elapsedSeconds"], "callAttempted": True}
    return {"observed": observed, "state": "observed", "elapsedSeconds": result["elapsedSeconds"], "callAttempted": True}


def _initial_rows() -> list[dict[str, object]]:
    rows = []
    for case_id, _, _, expected_same, expected_anonymous in CASES:
        for relation, expected in zip(RELATIONS, (expected_same, expected_anonymous)):
            rows.append({
                "case": case_id,
                "relation": relation,
                "expected": expected,
                "forward": {"observed": None, "state": "not-run"},
                "reverse": {"observed": None, "state": "not-run"},
            })
    return rows


def _emit(report: dict[str, object], exit_code: int) -> None:
    encoded = json.dumps(report, sort_keys=True, separators=(",", ":"))
    if len(encoded.encode("utf-8")) + 1 > MAX_REPORT_BYTES:
        report = {
            "schemaVersion": 1,
            "kind": "aflow-xtalfinder-synthetic-pair-trial",
            "trialState": "report-size-limit",
            "sourceRepository": report.get("sourceRepository"),
            "sourceCommit": report.get("sourceCommit"),
            "sourceRef": report.get("sourceRef"),
            "workflowRunId": report.get("workflowRunId"),
            "workflowRunAttempt": report.get("workflowRunAttempt"),
            "runtimeIdentity": report.get("runtimeIdentity"),
            "sourceHashes": report.get("sourceHashes"),
            "noScientificAcceptance": True,
        }
        encoded = json.dumps(report, sort_keys=True, separators=(",", ":"))
        exit_code = 2
    destination = ROOT / REPORT_PATH
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(encoded + "\n", encoding="utf-8", newline="\n")
    print(encoded)
    raise SystemExit(exit_code)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--deb", required=True, type=Path)
    parser.add_argument("--metadata-only", action="store_true")
    parser.add_argument("--network-isolation", choices=("netns", "unavailable"), required=True)
    args = parser.parse_args()
    report: dict[str, object] = {
        "schemaVersion": 1,
        "kind": "aflow-xtalfinder-synthetic-pair-trial",
        "trial": "aflow-xtalfinder-v4.1-normalized-synthetic-pair-cli-v2",
        "artifact": {"versionExpected": "4.1", "sha256Expected": DEB_SHA256},
        "rights": "AFLOW GPL-3.0; authorized use is temporary hosted CI test only; no redistribution or AFLOW database fetch; not legal clearance.",
        "networkIsolation": args.network_isolation,
        "fixtureCount": 12,
        "plannedCliCalls": 40,
        "normalization": {"protocol": NORMALIZATION_PROTOCOL, "scope": "synthetic POSCAR direct-coordinate serialization; species labels, counts, and complete coordinate blocks sorted together; lattice, scale, coordinate mode, and coordinates preserved", "originalFixtureFiles": 12, "normalizedInputFiles": 12, "materializedPoscarFiles": 24},
        "pairCallContract": "Every call has exactly two species-block-normalized synthetic files; each relation is tested in both input orders. Only structures_duplicate versus representative names establishes a match; grouped output is not generalized beyond the tested pair.",
        "tolerances": {"misfitMatch": 0.1, "misfitFamily": 0.2, "explicitlyUnchangedFromDocumentedDefaults": True},
        "dependencies": [],
        "caseResults": _initial_rows(),
        "unknowns": [],
        "actualCohortRead": False,
        "actualCohortAudited": False,
        "modelFitOrPartitionChange": False,
        "scientificAcceptance": False,
    }
    identity, identity_failure = _runtime_identity(args.network_isolation)
    report["runtimeIdentity"] = identity
    report["sourceRepository"] = identity.get("repository")
    report["sourceCommit"] = identity.get("commit")
    report["sourceRef"] = identity.get("ref")
    report["workflowRunId"] = identity.get("runId")
    report["workflowRunAttempt"] = identity.get("runAttempt")
    report["runnerRuntime"] = {
        "os": identity.get("runnerOS"),
        "architecture": identity.get("runnerArchitecture"),
        "imageOS": identity.get("imageOS"),
        "imageVersion": identity.get("imageVersion"),
        "pythonVersion": identity.get("pythonVersion"),
        "pythonImplementation": identity.get("pythonImplementation"),
    }
    try:
        report["sourceHashes"] = _source_hashes()
    except OSError:
        report["sourceHashes"] = {}
        identity_failure = identity_failure or "first-party-source-hash-unavailable"
    if identity_failure:
        report["trialState"] = identity_failure
        report["unknowns"] = ["Hosted runner/source identity did not clear; the AFLOW artifact was not inspected, extracted, or executed."]
        _emit(report, 2)
    metadata, dependencies, failure = _deb_metadata(args.deb)
    declared_dependency_fields = [key for key in ("Pre-Depends", "Depends") if key in metadata]
    report["artifact"] = {
        "versionExpected": "4.1",
        "sha256Expected": DEB_SHA256,
        "sizeBytesExpected": DEB_BYTES_EXPECTED,
        "sha256Observed": hashlib.sha256(args.deb.read_bytes()).hexdigest() if args.deb.is_file() and args.deb.stat().st_size <= DEB_BYTES_UPPER_BOUND else None,
        "sizeBytes": args.deb.stat().st_size if args.deb.is_file() else None,
        "packageMetadata": {key: metadata.get(key) for key in ("Package", "Version", "Architecture", "Depends")},
    }
    report["dependencies"] = dependencies
    report["declaredDependencyMetadata"] = "declared" if declared_dependency_fields else "none-declared"
    report["declaredDependencyFields"] = declared_dependency_fields
    report["runtimeDependencyClosure"] = "unverified"
    if failure:
        report["trialState"] = failure
        report["unknowns"] = ["No comparison calls completed because artifact/dependency preflight did not clear."]
        _emit(report, 2)
    if args.metadata_only or args.network_isolation == "unavailable":
        report["trialState"] = "metadata-only-network-isolation-unavailable"
        report["unknowns"] = ["Network isolation was unavailable; solver was not extracted or executed; all synthetic outcomes remain unknown."]
        _emit(report, 0)

    with tempfile.TemporaryDirectory(prefix="aflow-xf-trial-") as temporary:
        root = Path(temporary)
        unpacked = root / "unpacked"
        work = root / "work"
        home = root / "home"
        unpacked.mkdir()
        work.mkdir()
        home.mkdir()
        extract = subprocess.run(["dpkg-deb", "-x", str(args.deb), str(unpacked)],
                                 check=False, capture_output=True, timeout=30,
                                 env={"PATH": "/usr/bin:/bin", "LANG": "C"})
        if extract.returncode != 0:
            report["trialState"] = "offline-extraction-failed"
            report["unknowns"] = ["Verified .deb could not be unpacked in temporary storage; no comparison calls completed."]
            _emit(report, 2)
        expected_paths = (unpacked / "usr/bin/aflow", unpacked / "usr/local/bin/aflow", unpacked / "usr/lib/aflow/aflow")
        executables = [path for path in expected_paths if path.is_file() and os.access(path, os.X_OK)]
        if len(executables) != 1:
            report["trialState"] = "executable-path-unknown"
            report["unknowns"] = ["Expected exactly one documented-layout AFLOW executable under the extracted package; none was run."]
            _emit(report, 2)
        executable = executables[0]
        fixture_root = work / "fixtures"
        fixture_root.mkdir()
        original_fixtures = _fixtures(fixture_root)
        fixtures = _normalized_fixtures(original_fixtures, work / "normalized")
        report["normalizationHashes"] = _normalization_hashes(original_fixtures, fixtures)
        rows = report["caseResults"]
        assert isinstance(rows, list)
        row_by_key = {(row["case"], row["relation"]): row for row in rows}
        deadline = time.monotonic() + MAX_TRIAL_SECONDS
        for case_id, left_key, right_key, _, _ in CASES:
            for relation in RELATIONS:
                row = row_by_key[(case_id, relation)]
                for direction, a_key, b_key in (("forward", left_key, right_key), ("reverse", right_key, left_key)):
                    row[direction] = _run_pair(executable, fixtures[a_key], fixtures[b_key], relation, deadline, home)
                    if time.monotonic() >= deadline:
                        break
                if time.monotonic() >= deadline:
                    break
            if time.monotonic() >= deadline:
                break
        for row in rows:
            if row["forward"]["observed"] is None or row["reverse"]["observed"] is None:
                report["unknowns"].append(f"{row['case']}:{row['relation']} lacks two known directional outcomes")
        report["cliCallsAttempted"] = sum(
            1 for row in rows for direction in ("forward", "reverse") if row[direction].get("callAttempted", False)
        )
        report["peakChildRssKiB"] = max(0, int(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss))
        report["trialState"] = "complete-synthetic-observation" if not report["unknowns"] else "incomplete-unknown"
        report["expectationsAllObserved"] = not report["unknowns"] and all(
            row[direction]["observed"] == row["expected"]
            for row in rows for direction in ("forward", "reverse")
        )
        exit_code = 0 if report["expectationsAllObserved"] else 1
        _emit(report, exit_code)


if __name__ == "__main__":
    main()
