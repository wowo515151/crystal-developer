"""Download and stage only the fixed wheels for the private synthetic pilot."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import ssl
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPSHandler, HTTPRedirectHandler, ProxyHandler, Request, build_opener

MAX_WHEEL_BYTES = 40_000_000
MAX_TOTAL_BYTES = 80_000_000
MAX_WHEELS = 12
EXPECTED_NAMES = {"numpy", "scipy", "scikit-learn", "joblib", "threadpoolctl", "skl2onnx", "onnx", "ml-dtypes", "protobuf", "typing-extensions"}
ROOT = Path(__file__).resolve().parents[1]
PINS = ROOT / "model-pipeline" / "onnx-wasm-pilot-python-pins.json"


def load_pins(path: Path = PINS) -> dict:
    pins = json.loads(path.read_text(encoding="utf-8"))
    wheels = pins.get("wheels")
    if pins.get("schema") != 1 or not isinstance(wheels, list) or not 0 < len(wheels) <= MAX_WHEELS:
        raise ValueError("pins-schema")
    if {entry.get("name") for entry in wheels} != EXPECTED_NAMES:
        raise ValueError("pins-package-closure")
    names, total = set(), 0
    for entry in wheels:
        name, version, filename = entry.get("name"), entry.get("version"), entry.get("filename")
        size, digest, url = entry.get("bytes"), entry.get("sha256"), entry.get("url")
        if name in names or not re.fullmatch(r"[A-Za-z0-9_.-]+", name or ""):
            raise ValueError("pins-duplicate-or-name")
        names.add(name)
        if not re.fullmatch(r"\d+\.\d+\.\d+", version or "") or Path(filename or "").name != filename:
            raise ValueError("pins-identity")
        if not filename.endswith(".whl") or not isinstance(size, int) or not 0 < size <= MAX_WHEEL_BYTES:
            raise ValueError("pins-wheel-bounds")
        if not re.fullmatch(r"[a-f0-9]{64}", digest or ""):
            raise ValueError("pins-hash")
        parsed = urlparse(url or "")
        if parsed.scheme != "https" or parsed.netloc != "files.pythonhosted.org" or parsed.path.rsplit("/", 1)[-1] != filename:
            raise ValueError("pins-url")
        if not entry.get("metadata", "").startswith("https://pypi.org/pypi/") or not entry.get("license"):
            raise ValueError("pins-rights-metadata")
        total += size
    if total != pins.get("totalBytes") or total > min(MAX_TOTAL_BYTES, pins.get("maxTotalBytes", 0)):
        raise ValueError("pins-total-size")
    by_name = {entry["name"]: entry for entry in wheels}
    # Fixed, manual release compatibility checks. This is not a package resolver.
    if tuple(map(int, by_name["joblib"]["version"].split("."))) < (1, 2, 0):
        raise ValueError("scikit-learn-joblib-bound")
    if tuple(map(int, by_name["numpy"]["version"].split("."))) < (1, 22, 0):
        raise ValueError("scikit-learn-numpy-bound")
    if tuple(map(int, by_name["scipy"]["version"].split("."))) < (1, 8, 0):
        raise ValueError("scikit-learn-scipy-bound")
    if tuple(map(int, by_name["onnx"]["version"].split("."))) < (1, 2, 1):
        raise ValueError("skl2onnx-onnx-bound")
    if tuple(map(int, by_name["scikit-learn"]["version"].split("."))) < (1, 1, 0):
        raise ValueError("skl2onnx-sklearn-bound")
    if tuple(map(int, by_name["protobuf"]["version"].split("."))) < (6, 31, 1):
        raise ValueError("onnx-protobuf-bound")
    if tuple(map(int, by_name["ml-dtypes"]["version"].split("."))) < (0, 5, 4):
        raise ValueError("onnx-ml-dtypes-bound")
    if tuple(map(int, by_name["typing-extensions"]["version"].split("."))) < (4, 7, 1):
        raise ValueError("onnx-typing-extensions-bound")
    prior_profile = json.loads((ROOT / "solar-pipeline" / "controlled-am0-execution-pins.json").read_text(encoding="utf-8"))
    prior = {entry["name"]: entry for entry in prior_profile["wheels"]}
    for name in ("numpy", "scipy"):
        if any(by_name[name][key] != prior[name][key] for key in ("version", "filename", "bytes", "sha256", "url")):
            raise ValueError("reused-approved-wheel-changed")
    return pins


def _safe_temp_root(directory: Path) -> Path:
    temp = Path(os.environ.get("RUNNER_TEMP", "")).resolve(strict=True)
    directory = Path(os.path.abspath(directory))
    if directory.parent != temp or directory.name != "crystal-onnx-wasm-run":
        raise ValueError("temporary-path-out-of-scope")
    if directory.is_symlink() or not directory.is_dir() or directory.resolve(strict=True) != directory:
        raise ValueError("temporary-directory-invalid")
    return directory


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise HTTPError(req.full_url, code, "redirect-refused", headers, fp)


def acquire(directory: Path, pins_path: Path = PINS) -> dict:
    expected = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer", "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/onnx-wasm-synthetic-pilot.yml@refs/heads/main",
        "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1",
    }
    for key, value in expected.items():
        if os.environ.get(key) != value:
            raise ValueError("hosted-identity-refused")
    if not re.fullmatch(r"[a-f0-9]{40}", os.environ.get("GITHUB_SHA", "")):
        raise ValueError("hosted-identity-refused")
    if os.environ.get("RUNNER_ARCH") != "X64" or os.geteuid() == 0:
        raise ValueError("hosted-runner-refused")
    pins = load_pins(pins_path)
    directory = _safe_temp_root(directory)
    wheelhouse = directory / "wheelhouse"
    wheelhouse.mkdir(mode=0o700)
    opener = build_opener(ProxyHandler({}), _NoRedirect(), HTTPSHandler(context=ssl.create_default_context()))
    acquired = []
    for entry in pins["wheels"]:
        target = wheelhouse / entry["filename"]
        request = Request(entry["url"], headers={"User-Agent": "CrystalDeveloper-synthetic-pilot/1"})
        with opener.open(request, timeout=30) as response:
            if response.status != 200 or response.geturl() != entry["url"]:
                raise ValueError("wheel-http-identity")
            declared = response.headers.get("Content-Length")
            if declared is not None and declared != str(entry["bytes"]):
                raise ValueError("wheel-content-length")
            digest = hashlib.sha256()
            size = 0
            with target.open("xb") as stream:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > entry["bytes"]:
                        raise ValueError("wheel-stream-limit")
                    digest.update(chunk)
                    stream.write(chunk)
                stream.flush()
                os.fsync(stream.fileno())
        if size != entry["bytes"] or digest.hexdigest() != entry["sha256"]:
            raise ValueError("wheel-digest-or-size")
        acquired.append({"name": entry["name"], "version": entry["version"], "bytes": size,
                         "sha256": digest.hexdigest()})
    requirements = wheelhouse / "requirements.txt"
    requirements.write_text("".join(f"{entry['name']}=={entry['version']} --hash=sha256:{entry['sha256']}\n"
                                    for entry in pins["wheels"]), encoding="ascii")
    receipt = {"schema": 1, "state": "verified-fixed-wheelhouse", "pinsSHA256": hashlib.sha256(pins_path.read_bytes()).hexdigest(),
               "wheels": sorted(acquired, key=lambda item: item["name"]), "count": len(acquired), "bytes": sum(item["bytes"] for item in acquired)}
    raw_receipt = (json.dumps(receipt, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
    if len(raw_receipt) > 16384:
        raise ValueError("receipt-limit")
    (directory / "wheel-acquisition.json").write_bytes(raw_receipt)
    return receipt


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", required=True)
    args = parser.parse_args()
    try:
        report = acquire(Path(args.directory))
        print(json.dumps({"state": "verified-fixed-wheelhouse", **report}, separators=(",", ":")))
        return 0
    except Exception as exc:
        safe = str(exc) if re.fullmatch(r"[a-z0-9-]{1,64}", str(exc)) else "acquisition-failed"
        print(json.dumps({"state": "failed", "code": safe}, separators=(",", ":")), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
