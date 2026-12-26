import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"
README = (ROOT / "README.md").read_text(encoding="utf-8")
DEVELOPMENT = (ROOT / "docs/DEVELOPMENT.md").read_text(encoding="utf-8")
LOCKFILE_NAMES = {
    "package-lock.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
}


class CiWorkflowTest(unittest.TestCase):
    def test_pull_requests_and_main_run_install_lint_typecheck_and_tests(self):
        self.assertTrue(WORKFLOW.is_file())
        text = WORKFLOW.read_text(encoding="utf-8")

        self.assertIn("pull_request:", text)
        self.assertNotIn("pull_request_target:", text)
        self.assertIn("name: typecheck and test", text)
        self.assertIn("contents: read", text)
        self.assertIn("push:", text)
        self.assertIn("- main", text)
        self.assertIn("runs-on: ubuntu-latest", text)
        self.assertIn("node-version: 26", text)
        for package in ["build-essential", "python3", "libatomic1"]:
            with self.subTest(package=package):
                self.assertIn(package, text)

        check = text[text.index("  check:"):text.index("  windows:")]
        steps = ["npm ci", "npm run lint", "npm run typecheck", "npm test"]
        positions = [check.index("run: " + step) for step in steps]
        self.assertEqual(positions, sorted(positions))
        self.assertNotIn("continue-on-error: true", check)
        self.assertNotIn("pnpm", text)

    def test_only_the_npm_lockfile_remains(self):
        present = sorted(path.name for path in ROOT.iterdir() if path.name in LOCKFILE_NAMES)
        self.assertEqual(present, ["package-lock.json"])
        self.assertNotIn("pnpm-lock.yaml", README)
        self.assertNotIn("pnpm-workspace.yaml", README)
        self.assertIn("package-lock.json", README)

    def test_windows_job_tests_builds_and_smoke_tests_the_installer(self):
        text = WORKFLOW.read_text(encoding="utf-8")
        windows = text[text.index("runs-on: windows-latest"):]
        steps = ["npm ci", "npm run typecheck", "npm test", "npm run test:e2e", "npm run dist", "scripts/installer-smoke.ps1", "name: WorkPack-Setup"]
        positions = [windows.index(step) for step in steps]
        self.assertEqual(positions, sorted(positions))
        self.assertIn("name: WorkPack-UI-evidence", windows)
        self.assertLess(windows.index("name: Upload UI evidence"), windows.index("npm run dist"))
        self.assertIn("node-version: 26", windows)
        self.assertIn("release/WorkPack-*-Setup.exe", windows)

    def test_release_publishes_the_smoke_tested_installer_on_version_tags(self):
        text = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        self.assertIn("tags:", text)
        self.assertIn("- 'v*'", text)
        self.assertIn("contents: write", text)
        self.assertIn("runs-on: windows-latest", text)
        steps = ["package.json", "npm ci", "npm test", "npm run dist", "scripts/installer-smoke.ps1",
                 "secrets.WORKPACK_UPDATE_SIGN_KEY", "sign-update-manifest", "--verify", "gh release create", "gh release edit"]
        positions = [text.index(step) for step in steps]
        self.assertEqual(positions, sorted(positions))
        self.assertIn("--verify-tag", text)
        self.assertEqual(text.count("secrets.WORKPACK_UPDATE_SIGN_KEY"), 1)
        self.assertIn("$installer.FullName $blockmap.FullName $env:UPDATE_MANIFEST", text)
        self.assertIn("--prerelease", text)

    def test_readme_documents_the_ci_gate_and_leaves_e2e_local(self):
        self.assertIn("docs/DEVELOPMENT.md", README)
        self.assertIn(".github/workflows/ci.yml", DEVELOPMENT)
        self.assertIn("npm ci", README)
        self.assertIn("npm run lint", README)
        self.assertIn("npm run typecheck", README)
        self.assertIn("npm test", README)
        self.assertIn("npm run test:e2e", README)
        self.assertIn("Node.js 26", README)
        self.assertIn("scripts/installer-smoke.ps1", DEVELOPMENT)
        self.assertIn(".github/workflows/release.yml", DEVELOPMENT)
        self.assertIn("git tag v", DEVELOPMENT)

    def test_node_major_matches_local_install_ci_and_release(self):
        major = (ROOT / ".nvmrc").read_text(encoding="utf-8").strip()
        self.assertTrue(major.isdigit())
        manifest = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["engines"]["node"], f"{major}.x")
        for workflow in [WORKFLOW, WORKFLOW.with_name("release.yml")]:
            with self.subTest(workflow=workflow.name):
                versions = [line.split(":", 1)[1].strip() for line in workflow.read_text(encoding="utf-8").splitlines()
                            if line.strip().startswith("node-version:")]
                self.assertTrue(versions)
                self.assertEqual(set(versions), {major})

if __name__ == "__main__":
    unittest.main()
