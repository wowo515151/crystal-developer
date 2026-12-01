"""Read-only hosted interpreter/PyPI metadata probe; never installs or downloads wheels."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import sys
import urllib.request

REPORT = Path("python-environment-evidence/report.json")
PYPI_URL = "https://pypi.org/pypi/gemmi/0.7.5/json"


def utc():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def assert_hosted():
    required = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_REF": "refs/heads/main", "GITHUB_EVENT_NAME": "workflow_dispatch",
    }
    for key, value in required.items():
        if os.environ.get(key) != value:
            raise ValueError("Hosted probe guard failed: " + key)
    if not re.fullmatch(r"[0-9a-f]{40}", os.environ.get("GITHUB_SHA", "")):
        raise ValueError("Invalid source commit")
    for key in ("GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT"):
        if not re.fullmatch(r"[1-9][0-9]*", os.environ.get(key, "")):
            raise ValueError("Invalid run identity: " + key)
    if platform.system() != "Linux" or platform.machine() != "x86_64":
        raise ValueError("Unsupported platform")
    expected = Path("/usr/bin/python3").resolve(strict=True)
    if Path(sys.executable).resolve(strict=True) != expected:
        raise ValueError("Probe must use preinstalled /usr/bin/python3")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("PyPI metadata redirects forbidden")


def pypi_metadata():
    # Disable proxy inheritance: only the explicit public JSON endpoint is contacted.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request(PYPI_URL, headers={"Accept": "application/json", "User-Agent": "CrystalDeveloper-CD038-metadata/1"})
    with opener.open(request, timeout=30) as response:
        if response.status != 200 or response.geturl() != PYPI_URL:
            raise ValueError("Unexpected PyPI publisher response")
        if response.headers.get_content_type() != "application/json":
            raise ValueError("PyPI response must be JSON")
        raw = response.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError("PyPI metadata bound exceeded")
    data = json.loads(raw)
    info = data["info"]
    if info["name"].lower() != "gemmi" or info["version"] != "0.7.5":
        raise ValueError("PyPI package identity mismatch")
    cp = "cp%d%d" % sys.version_info[:2]
    wheels = []
    for item in data["urls"]:
        name = item["filename"]
        if (item["packagetype"] == "bdist_wheel" and ("-" + cp + "-" + cp + "-") in name
                and name.endswith("x86_64.whl") and "manylinux" in name):
            url = item["url"]
            digest = item["digests"]["sha256"]
            if not url.startswith("https://files.pythonhosted.org/packages/") or not re.fullmatch(r"[0-9a-f]{64}", digest):
                raise ValueError("Unexpected wheel publisher or digest")
            wheels.append({"filename": name, "url": url, "bytes": item["size"], "sha256": digest,
                           "yanked": item["yanked"], "uploadedAt": item["upload_time_iso_8601"]})
    return {"url": PYPI_URL, "responseSHA256": hashlib.sha256(raw).hexdigest(),
            "name": info["name"], "version": info["version"], "license": info.get("license"),
            "licenseExpression": info.get("license_expression"), "requiresPython": info["requires_python"],
            "requiresDist": info.get("requires_dist"), "matchingInterpreterWheels": wheels,
            "acquisition": "JSON metadata only; no wheel/source/data payload requested"}


def probe():
    assert_hosted()
    binary = Path(sys.executable).resolve(strict=True)
    with binary.open("rb") as handle:
        binary_hash = hashlib.file_digest(handle, "sha256").hexdigest()
    os_release = {}
    for line in Path("/etc/os-release").read_text(encoding="utf-8").splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            if key in ("ID", "VERSION_ID", "PRETTY_NAME"):
                os_release[key] = value.strip('"')
    return {"python": {"requestedExecutable": "/usr/bin/python3", "resolvedExecutable": str(binary),
                       "binarySHA256": binary_hash, "version": platform.python_version(),
                       "fullVersion": sys.version, "implementation": sys.implementation.name,
                       "cacheTag": sys.implementation.cache_tag, "isolated": bool(sys.flags.isolated),
                       "dontWriteBytecode": bool(sys.flags.dont_write_bytecode)},
            "runner": {"os": platform.system(), "architecture": platform.machine(), "osRelease": os_release,
                       "imageOS": os.environ.get("ImageOS"), "imageVersion": os.environ.get("ImageVersion")},
            "gemmi": pypi_metadata(),
            "scope": {"packagesInstalled": False, "wheelDownloaded": False, "datasetDownloaded": False,
                      "toolLicense": "MPL-2.0; tooling only; notices must be retained at acquisition"}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["probe"])
    parser.parse_args()
    report = {"schema": 1, "task": "CD-038-environment-probe", "startedAt": utc(),
              "sourceRepository": os.environ.get("GITHUB_REPOSITORY"), "sourceCommit": os.environ.get("GITHUB_SHA"),
              "sourceRef": os.environ.get("GITHUB_REF"), "workflow": os.environ.get("GITHUB_WORKFLOW"),
              "workflowRunId": os.environ.get("GITHUB_RUN_ID"), "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT")}
    try:
        report.update(probe())
        if not report["python"]["isolated"] or not report["python"]["dontWriteBytecode"]:
            raise ValueError("Invoke interpreter with -I -B")
        report["state"] = "metadata-observed-pending-pin-review"
        result = 0
    except Exception as error:
        report.update({"state": "failed", "error": {"type": type(error).__name__, "message": str(error)[:512]}})
        result = 1
    report["finishedAt"] = utc()
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    return result


if __name__ == "__main__":
    sys.exit(main())
