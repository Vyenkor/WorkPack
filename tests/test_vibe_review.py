import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from scripts import vibe_review as vibe


def finding(level):
    return {"level": level, "file": "src/test.ts:42", "problem": "触发条件与后果", "fix": "修复建议"}


class VibeReviewTest(unittest.TestCase):
    def test_workflow_fetches_only_the_script_and_keeps_credentials_separate(self):
        source = Path(__file__).resolve().parents[1] / ".github/workflows/vibe-review.yml"
        workflow = source.read_text(encoding="utf-8")
        self.assertNotIn("actions/checkout", workflow)
        self.assertIn("contents/scripts/vibe_review.py?ref=${PR_HEAD:-$GITHUB_SHA}", workflow)
        self.assertIn("github.event.pull_request.head.repo.full_name == github.repository", workflow)
        for step in workflow.split("      - name:"):
            self.assertFalse("GH_TOKEN:" in step and "MISTRAL_API_KEY:" in step)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        env = patch.dict(os.environ, PR_NUMBER="193", PR_HEAD="abc", JOB_STATUS="success",
                         GITHUB_REPOSITORY="Vyenkor/WorkPack", GITHUB_SERVER_URL="https://github.com",
                         GITHUB_RUN_ID="1", MISTRAL_API_KEY="test")
        env.start()
        self.addCleanup(env.stop)

    def test_limit_applies_after_exclusions_and_large_files_keep_all_lines(self):
        content = "+中文一行\n" * 40000
        files = [{"filename": "src/file.ts", "patch": content},
                 {"filename": "package-lock.json", "patch": "x" * (vibe.LIMIT + 1)},
                 {"filename": "doc/image.png"}, {"filename": "binary", "changes": 0}]
        groups, skipped = vibe.batches(files)
        self.assertEqual(skipped, 3)
        self.assertGreater(len(groups), 1)
        self.assertTrue(all(len(g.encode()) <= vibe.BATCH for g in groups))
        self.assertEqual("".join(g.removeprefix('\n文件 "src/file.ts"\n') for g in groups), content)
        with self.assertRaises(vibe.ReviewError):
            vibe.batches([{"filename": "large.ts", "patch": content * 3}])
        with self.assertRaises(vibe.ReviewError):
            vibe.batches([{"filename": "missing.ts", "changes": 20}])

    def test_invalid_reports_never_count_as_clean(self):
        for text in ("", "looks good", "{}", "null", '{"findings":{}}', '{"findings":[{}]}',
                     json.dumps({"findings": [finding("high")]})):
            with self.subTest(text=text), self.assertRaises(vibe.ReviewError):
                vibe.parse_findings(text)
        self.assertEqual(vibe.parse_findings('```json\n{"findings":[]}\n```'), [])

    def test_severity_gate_and_safe_rendering(self):
        for level in vibe.LEVELS:
            state, _, body = vibe.summary([finding(level)], 1, 0)
            self.assertEqual(state, "failure" if level in ("P0", "P1") else "success")
            self.assertIn(level + " × 1", body)
        self.assertEqual(vibe.summary([], 1, 0)[0], "success")
        row = dict(finding("P1"), problem="line\n@person")
        self.assertIn("\n    @person", vibe.summary([row], 1, 0)[2])

    @patch.object(vibe, "api")
    def test_new_revision_does_not_receive_an_old_verdict(self, api):
        (self.folder / "revision.json").write_text('["abc", "base"]')
        api.return_value = {"state": "open", "head": {"sha": "new"}}
        with self.assertRaises(vibe.ReviewError):
            vibe.run("publish", self.folder)
        api.assert_called_once_with("pulls/193")

    @patch.object(vibe, "api")
    def test_failed_batch_blocks_even_if_an_earlier_batch_passed(self, api):
        api.return_value = {"state": "open", "head": {"sha": "abc"}, "base": {"sha": "base"}}
        (self.folder / "revision.json").write_text('["abc", "base"]')
        (self.folder / "groups.json").write_text('[["a","b"],0]')
        with patch.object(vibe.subprocess, "run", side_effect=[
            Mock(returncode=0, stdout=b'{"findings":[]}'), Mock(returncode=1)
        ]), self.assertRaises(vibe.ReviewError):
            vibe.run("review", self.folder)
        with patch.object(vibe, "comment"), self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        self.assertEqual(api.call_args.kwargs["state"], "error")

    @patch.object(vibe, "api")
    def test_running_comment_is_updated_and_status_is_bound_to_head(self, api):
        pr = {"state": "open", "head": {"sha": "abc"}, "base": {"sha": "base"}, "changed_files": 1}
        fake = {"id": 1, "user": {"login": "author"}, "body": vibe.MARKER}
        bot = {"id": 2, "user": {"login": "github-actions[bot]"}, "body": vibe.MARKER}
        api.side_effect = [pr, {}, [fake], {}, [{"filename": "file", "patch": "+ hello"}],
                           pr, [fake, bot], {}, {}]
        vibe.run("prepare", self.folder)
        with patch.object(vibe, "review", return_value=[finding("P2"), finding("P1")]):
            vibe.run("review", self.folder)
        with self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        calls = api.call_args_list
        self.assertEqual(calls[1].kwargs["state"], "pending")
        self.assertEqual(calls[3].args, ("issues/193/comments",))
        self.assertEqual(calls[-2].args, ("issues/comments/2",))
        self.assertEqual(calls[-2].kwargs["method"], "PATCH")
        self.assertIn("阻止合并", calls[-2].kwargs["body"])
        self.assertEqual(calls[-1].args, ("statuses/abc",))
        self.assertEqual(calls[-1].kwargs["context"], "Vibe review")
        self.assertEqual(calls[-1].kwargs["state"], "failure")
