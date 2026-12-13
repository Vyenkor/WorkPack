import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "mingit.cjs"


@unittest.skipUnless(os.name == "nt", "MinGit runs on Windows")
class MinGitRuntimeTest(unittest.TestCase):
    def test_reuses_only_a_matching_runtime_with_git_executable(self):
        with tempfile.TemporaryDirectory() as work:
            runtime = Path(work) / ".workpack-test" / "runtime" / "mingit"
            exe = runtime / "cmd" / "git.exe"
            exe.parent.mkdir(parents=True)
            exe.write_bytes(b"existing")
            stamp = runtime / ".workpack-mingit.json"
            metadata = subprocess.check_output([
                "node", "-e", "const {version, expected} = require(process.argv[1]); "
                "process.stdout.write(JSON.stringify({version, sha256: expected}))", str(SCRIPT)
            ], cwd=work)
            archive = Path(work) / "invalid.zip"
            archive.write_bytes(b"invalid")

            def run():
                return subprocess.run(["node", str(SCRIPT)], cwd=work, capture_output=True,
                                      env={**os.environ, "WORKPACK_MINGIT_ARCHIVE": str(archive)})

            stamp.write_bytes(metadata)
            self.assertEqual(run().returncode, 0)
            self.assertEqual(exe.read_bytes(), b"existing")
            stamp.write_bytes(b"{}")
            self.assertIn(b"SHA-256 mismatch", run().stderr)
            stamp.write_bytes(metadata)
            exe.unlink()
            self.assertIn(b"SHA-256 mismatch", run().stderr)
