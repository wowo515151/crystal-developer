"""Hosted-only metadata inspection. Never execute or import the located compiler."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import sys


def sha(data):
    return hashlib.sha256(data).hexdigest()


def bounded(path, limit):
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError("metadata file outside bound")
    return path.read_bytes()


def main():
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    assert os.environ.get("RUNNER_OS") == "Linux"
    assert os.environ.get("GITHUB_REPOSITORY") == "wowo515151/crystal-developer"
    assert os.environ.get("GITHUB_RUN_ATTEMPT") == "1"
    commit = os.environ.get("EXPECTED_SHA", "")
    assert re.fullmatch("[a-f0-9]{40}", commit) and commit == os.environ.get("GITHUB_SHA")
    report = {"schema": 1, "sourceCommit": commit, "runId": os.environ.get("GITHUB_RUN_ID"),
              "imageOS": os.environ.get("ImageOS"), "imageVersion": os.environ.get("ImageVersion"),
              "platform": {"system": sys.platform, "machine": platform.machine()}, "python": platform.python_version(),
              "scope": "PATH metadata only; compiler not executed", "compiler": None}
    found = shutil.which("tsc")
    report["pathEntry"] = found
    if not found:
        report["status"] = "not-on-path"
    else:
        entry = Path(found).resolve()
        report["resolvedEntry"] = str(entry)
        root = None
        for candidate in list(entry.parents)[:5]:
            package = candidate / "package.json"
            if package.is_file():
                try:
                    metadata = json.loads(bounded(package, 65536))
                except (ValueError, UnicodeError):
                    continue
                if metadata.get("name") == "typescript":
                    root = candidate
                    break
        if root is None:
            report["status"] = "package-identity-unresolved"
        else:
            package_bytes = bounded(root / "package.json", 65536)
            package = json.loads(package_bytes)
            version = package.get("version", "")
            license_name = package.get("license", "")
            if not re.fullmatch(r"[0-9A-Za-z.+-]{1,64}", version):
                raise ValueError("invalid version metadata")
            if not re.fullmatch(r"[A-Za-z0-9 .()+-]{1,100}", license_name):
                license_name = "unresolved"
            selected = [entry.relative_to(root).as_posix(), "package.json", "lib/tsc.js",
                        "lib/_tsc.js", "lib/typescript.js", "LICENSE.txt", "ThirdPartyNoticeText.txt"]
            libraries = sorted(p.relative_to(root).as_posix() for p in (root / "lib").glob("lib.*.d.ts"))
            if len(libraries) > 256:
                raise ValueError("library count outside bound")
            identities, imports, total = {}, {}, 0
            for name in sorted(set(selected + libraries)):
                path = root / name
                if not path.is_file():
                    identities[name] = None
                    continue
                if path.resolve().is_relative_to(root) is False:
                    raise ValueError("file outside package")
                data = bounded(path, 32 * 1024 * 1024)
                total += len(data)
                if total > 64 * 1024 * 1024:
                    raise ValueError("package read outside bound")
                identities[name] = {"sha256": sha(data), "bytes": len(data)}
                if name.endswith((".js", "/tsc", "bin/tsc")):
                    specs = re.findall(rb"""(?:require\s*\(\s*|\bfrom\s*)['"]([A-Za-z0-9_@./:-]{1,100})['"]""", data)
                    imports[name] = sorted(set(x.decode("ascii") for x in specs))[:100]
            deps = package.get("dependencies", {})
            report["compiler"] = {"root": str(root), "version": version, "declaredLicense": license_name,
                                  "files": identities, "staticLiteralImports": imports,
                                  "declaredDependencies": sorted(deps)[:100],
                                  "libraryCount": len(libraries), "packageProvenance": "unattested",
                                  "licenseScope": "package declaration and notice hashes only",
                                  "execution": "not-run"}
            report["status"] = "metadata-observed"
    print("PROVISIONED_COMPILER_METADATA " + json.dumps(report, separators=(",", ":"), sort_keys=True))


if __name__ == "__main__":
    main()
