"""Hosted-only lexical metadata; never extract, import or execute archive members."""
import base64
import hashlib
import io
import json
import os
from pathlib import PurePosixPath
import re
import tarfile
import urllib.request

URL = "https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz"
SRI = "sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw=="
TARGETS = ("lib/typescript.js", "lib/tsc.js", "lib/_tsc.js", "bin/tsc", "bin/tsserver",
           "lib/tsserver.js", "lib/_tsserver.js")
REQUIRE = re.compile(rb"""\brequire\s*\(\s*(['"])([A-Za-z0-9_@./:-]{1,96})\1\s*\)""")
IMPORT = re.compile(rb"""\b(?:from|import\s*\(|import)\s*(['"])([A-Za-z0-9_@./:-]{1,96})\1""")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("redirect refused")


def inspect():
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    assert os.environ.get("RUNNER_OS") == "Linux"
    assert os.environ.get("GITHUB_REPOSITORY") == "wowo515151/crystal-developer"
    assert os.environ.get("GITHUB_REF") == "refs/heads/main"
    assert os.environ.get("GITHUB_RUN_ATTEMPT") == "1"
    expected = os.environ.get("EXPECTED_SHA", "")
    assert re.fullmatch("[a-f0-9]{40}", expected) and expected == os.environ.get("GITHUB_SHA")
    lock = json.loads(open("package-lock.json", "rb").read())
    pin = lock["packages"]["node_modules/typescript"]
    assert pin["version"] == "5.9.3" and pin["resolved"] == URL and pin["integrity"] == SRI
    assert pin["license"] == "Apache-2.0" and not pin.get("dependencies") and not pin.get("optionalDependencies")
    opener = urllib.request.build_opener(NoRedirect())
    with opener.open(urllib.request.Request(URL, headers={"Accept": "application/octet-stream"}), timeout=30) as response:
        assert response.status == 200 and response.geturl() == URL
        size = response.headers.get("Content-Length")
        assert size is not None and 0 < int(size) <= 16 * 1024 * 1024
        archive = response.read(16 * 1024 * 1024 + 1)
        assert len(archive) == int(size)
    assert hashlib.sha512(archive).digest() == base64.b64decode(SRI.split("-", 1)[1], validate=True)
    found, seen, total, package = {}, set(), 0, None
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r|gz") as stream:
        for member in stream:
            assert len(seen) < 2000
            path = PurePosixPath(member.name)
            assert path.parts and path.parts[0] == "package" and not path.is_absolute()
            assert ".." not in path.parts and str(path) == member.name.rstrip("/") and member.name not in seen
            seen.add(member.name)
            if member.isdir():
                assert member.size == 0
                continue
            assert member.isfile() and 0 <= member.size <= 32 * 1024 * 1024
            total += member.size
            assert total <= 128 * 1024 * 1024
            name = member.name.removeprefix("package/")
            if name not in TARGETS and name != "package.json":
                continue
            reader = stream.extractfile(member)
            assert reader is not None
            data = reader.read(member.size + 1)
            assert len(data) == member.size
            if name == "package.json":
                assert len(data) <= 65536
                package = json.loads(data)
                continue
            requires = [m.group(2).decode("ascii") for m in REQUIRE.finditer(data)]
            imports = [m.group(2).decode("ascii") for m in IMPORT.finditer(data)]
            calls = len(re.findall(rb"\brequire\s*\(", data))
            specs = ",".join(sorted(set(requires + imports))) or "none"
            assert len(specs) <= 175 and calls >= len(requires)
            found[name] = (len(data), hashlib.sha256(data).hexdigest(), specs, calls - len(requires))
    assert package and package.get("name") == "typescript" and package.get("version") == "5.9.3"
    assert package.get("license") == "Apache-2.0" and "lib/typescript.js" in found
    assert not package.get("dependencies") and not package.get("optionalDependencies")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf8") as output:
        for i, name in enumerate(TARGETS):
            if name not in found:
                output.write(f"member{i}={name}:absent\nimports{i}=absent\n")
                continue
            size, digest, specs, unmatched = found[name]
            output.write(f"member{i}={name}:{size}:{digest}\n")
            output.write(f"imports{i}={specs}:unmatched-require-{unmatched}\n")


if __name__ == "__main__":
    inspect()
