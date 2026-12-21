"""Inspect only known hosted system TypeScript metadata. Never import or execute it."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys


def bounded(path, limit):
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError("outside metadata bound")
    return path.read_bytes()


def main():
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    assert os.environ.get("RUNNER_OS") == "Linux"
    assert os.environ.get("ImageVersion") == "20261129.29.1"
    assert os.environ.get("GITHUB_REPOSITORY") == "wowo515151/crystal-developer"
    assert os.environ.get("GITHUB_REF") == "refs/heads/main"
    assert os.environ.get("GITHUB_RUN_ATTEMPT") == "1"
    commit = os.environ.get("EXPECTED_SHA", "")
    assert re.fullmatch("[a-f0-9]{40}", commit) and commit == os.environ.get("GITHUB_SHA")
    roots = [
        Path("/usr/local/lib/node_modules/typescript"),
        Path("/usr/lib/node_modules/typescript"),
        Path("/opt/hostedtoolcache/node/24.22.3/x64/lib/node_modules/typescript"),
    ]
    results = []
    for index, root in enumerate(roots):
        if not root.is_dir():
            results.append(f"r{index}-absent")
            continue
        if root.resolve() != root:
            results.append(f"r{index}-unresolved")
            continue
        try:
            package = json.loads(bounded(root / "package.json", 65536))
            version = package.get("version", "")
            if package.get("name") != "typescript" or not re.fullmatch(r"[0-9A-Za-z.+-]{1,32}", version):
                raise ValueError("invalid package identity")
            hashes = []
            for name in ("package.json", "lib/tsc.js", "lib/_tsc.js", "lib/typescript.js", "LICENSE.txt", "ThirdPartyNoticeText.txt"):
                path = root / name
                if not path.exists():
                    hashes.append(name + ":absent")
                    continue
                if not path.resolve().is_relative_to(root):
                    raise ValueError("outside system root")
                hashes.append(name + ":" + hashlib.sha256(bounded(path, 32 * 1024 * 1024)).hexdigest())
            libraries = sorted((root / "lib").glob("lib.*.d.ts"))
            if len(libraries) > 256:
                raise ValueError("library count outside bound")
            for path in libraries:
                if not path.resolve().is_relative_to(root):
                    raise ValueError("outside system root")
                hashes.append(path.name + ":" + hashlib.sha256(bounded(path, 1024 * 1024)).hexdigest())
            digest = hashlib.sha256("\n".join(hashes).encode()).hexdigest()
            results.append(f"r{index}-v{version}-lib{len(libraries)}-{digest}")
        except (ValueError, UnicodeError, OSError, TypeError):
            results.append(f"r{index}-unresolved")
    output = "-".join(results)
    assert re.fullmatch(r"[A-Za-z0-9.+-]{1,300}", output)
    # The step name exposes only these bounded codes, never source or raw metadata.
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf8") as out:
        out.write("codes=" + output + "\n")


if __name__ == "__main__":
    main()
