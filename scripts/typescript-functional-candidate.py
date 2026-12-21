"""INACTIVE candidate. Future GitHub-hosted, separately authorized execution only."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import urllib.request

URL = "https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz"
SRI = "sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw=="
ENTRY_SHA = "3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675"
LIB = re.compile(r"lib\.(?:es(?:5|6|20(?:15|16|17|18|19|20|21|22))(?:\.[a-z0-9]+)*|decorators(?:\.legacy)?)\.d\.ts$")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("redirect refused")


phase = "context"


def main():
    global phase
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    assert os.environ.get("RUNNER_OS") == "Linux"
    assert os.environ.get("GITHUB_REPOSITORY") == "wowo515151/crystal-developer"
    assert os.environ.get("GITHUB_REF") == "refs/heads/main"
    assert os.environ.get("GITHUB_RUN_ATTEMPT") == "1"
    expected = os.environ.get("EXPECTED_SHA", "")
    assert re.fullmatch("[a-f0-9]{40}", expected) and expected == os.environ.get("GITHUB_SHA")
    lock = json.loads(Path("package-lock.json").read_bytes())["packages"]["node_modules/typescript"]
    assert lock["version"] == "5.9.3" and lock["resolved"] == URL and lock["integrity"] == SRI
    assert lock["license"] == "Apache-2.0" and not lock.get("dependencies") and not lock.get("optionalDependencies")
    phase = "fetch"
    opener = urllib.request.build_opener(NoRedirect())
    with opener.open(urllib.request.Request(URL, headers={"Accept": "application/octet-stream"}), timeout=30) as response:
        assert response.status == 200 and response.geturl() == URL
        size = response.headers.get("Content-Length")
        assert size is not None and 0 < int(size) <= 16 * 1024 * 1024
        archive = response.read(16 * 1024 * 1024 + 1)
        assert len(archive) == int(size)
    phase = "integrity"
    assert hashlib.sha512(archive).digest() == base64.b64decode(SRI.split("-", 1)[1], validate=True)
    phase = "archive"
    entry, libs, seen, total, lib_bytes = None, {}, set(), 0, 0
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r|gz") as stream:
        for member in stream:
            path = PurePosixPath(member.name)
            assert len(seen) < 2000 and path.parts and path.parts[0] == "package" and not path.is_absolute()
            assert ".." not in path.parts and str(path) == member.name.rstrip("/") and member.name not in seen
            seen.add(member.name)
            if member.isdir():
                assert member.size == 0
                continue
            assert member.isfile() and 0 <= member.size <= 32 * 1024 * 1024
            total += member.size
            assert total <= 128 * 1024 * 1024
            name = member.name.removeprefix("package/lib/")
            if member.name == "package/lib/typescript.js" or (member.name.startswith("package/lib/") and LIB.fullmatch(name) and ".full." not in name):
                reader = stream.extractfile(member)
                assert reader is not None
                data = reader.read(member.size + 1)
                assert len(data) == member.size
                if member.name == "package/lib/typescript.js":
                    assert hashlib.sha256(data).hexdigest() == ENTRY_SHA
                    entry = base64.b64encode(data).decode("ascii")
                else:
                    lib_bytes += len(data)
                    assert len(libs) < 150 and lib_bytes <= 8 * 1024 * 1024
                    libs[name] = data.decode("utf-8", errors="strict")
    assert entry and "lib.es2022.d.ts" in libs
    payload = json.dumps({"entry": entry, "libraries": libs}, separators=(",", ":")).encode("utf8")
    assert len(payload) <= 24 * 1024 * 1024
    phase = "node-bootstrap"
    root = Path(os.environ["RUNNER_TOOL_CACHE"]).resolve(strict=True)
    node = (root / "node/24.22.3/x64/bin/node").resolve(strict=True)
    assert node.is_relative_to(root) and node.is_file()
    # The child receives only a fixed first-party harness and bounded memory input.
    # No shell, inherited credentials, npm, CLI, guest execution or output bodies.
    result = subprocess.run(
        [str(node), "--experimental-strip-types", "scripts/typescript-functional-candidate.mjs"],
        input=payload, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        env={"NODE_DISABLE_COMPILE_CACHE": "1"}, timeout=60, check=False,
    )
    phase = {0: "passed", 20: "compiler-init", 21: "libraries", 22: "positive", 23: "type-error"}.get(
        result.returncode, "node-bootstrap")
    return result.returncode == 0


if __name__ == "__main__":
    success = False
    try:
        success = main()
    except Exception:
        pass
    finally:
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf8") as output:
            output.write("phase=" + phase + "\n")
    raise SystemExit(0 if success else 1)
