import hashlib
import json
import os
from pathlib import Path
import subprocess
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
        script = Path(vibe.__file__).read_bytes().replace(b"\r\n", b"\n")
        blob = hashlib.sha1(f"blob {len(script)}\0".encode() + script, usedforsecurity=False).hexdigest()
        self.assertIn(f"REVIEW_BLOB: {blob}", workflow)
        self.assertIn("git/blobs/$REVIEW_BLOB", workflow)
        self.assertNotIn("statuses: write", workflow)
        self.assertIn("name: vibe review\n    runs-on:", workflow)
        self.assertIn('vibe_review.py" verify', workflow)
        self.assertIn("github.event.pull_request.head.repo.full_name == github.repository", workflow)
        for step in workflow.split("      - name:"):
            self.assertFalse("GH_TOKEN:" in step and "MISTRAL_API_KEY:" in step)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        env = patch.dict(os.environ, PR_NUMBER="193", PR_HEAD="abc", JOB_STATUS="success",
                         GITHUB_REPOSITORY="Vyenkor/WorkPack", MISTRAL_API_KEY="test")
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
        with self.assertRaisesRegex(vibe.ReviewError, "长行"):
            vibe.batches([{"filename": "long.ts", "patch": "x" * vibe.BATCH}])

    def test_invalid_reports_never_count_as_clean(self):
        for text in ("", "looks good", "{}", "null", '{"findings":{}}', '{"findings":[{}]}',
                     json.dumps({"findings": [finding("high")]})):
            with self.subTest(text=text), self.assertRaises(vibe.ReviewError):
                vibe.parse_findings(text)
        self.assertEqual(vibe.parse_findings('```json\n{"findings":[]}\n```'), [])

    def test_single_report_with_prose_preserves_blocking_findings(self):
        row = dict(finding("P1"), problem='引用 } 和 "{"')
        payload = json.dumps({"findings": [row]}, ensure_ascii=False)
        for report in (payload, f"```JSON\n{payload}\n```"):
            findings = vibe.parse_findings(f"审查结果如下\n{report}\n请核对以上结果。")
            self.assertEqual(findings, [row])
            self.assertEqual(vibe.summary(findings, 1, 0)[0], "failure")
        clean = '{"findings":[]}'
        self.assertEqual(vibe.parse_findings(f"本次结果\n{clean}\n审查结束。"), [])
        for ambiguous in (clean + payload, f"[{clean}]", f"```json\n{clean}", f'{{"wrapper":{clean}}}',
                          '{"findings":[{}],"findings":[]}', payload.replace('"P1"', '"P1","level":"P3"')):
            with self.subTest(ambiguous=ambiguous), self.assertRaises(vibe.ReviewError):
                vibe.parse_findings(ambiguous)

    def test_api_failures_explain_the_cause_without_leaking_raw_output(self):
        for cause, expected in (
            (subprocess.TimeoutExpired("gh", 90), "90 秒"),
            (subprocess.CalledProcessError(1, "gh", stderr=b"rate limit secret"), "限流"),
            (subprocess.CalledProcessError(1, "gh", stderr=b"connection reset secret"), "连接"),
            (subprocess.CalledProcessError(1, "gh", stderr=b"secret"), "退出码 1"),
            (FileNotFoundError("secret"), "GitHub CLI"),
        ):
            with self.subTest(cause=cause), patch.object(vibe.subprocess, "run", side_effect=cause):
                with self.assertRaisesRegex(vibe.ReviewError, expected) as caught:
                    vibe.api("pulls/193")
                self.assertNotIn("secret", str(caught.exception))
        with patch.object(vibe.subprocess, "run", return_value=Mock(stdout=b"invalid response")):
            with self.assertRaisesRegex(vibe.ReviewError, "JSON"):
                vibe.api("pulls/193")

    def test_timeout_in_second_batch_reaches_failure_comment(self):
        (self.folder / "revision.json").write_text('["abc","base"]')
        (self.folder / "groups.json").write_text('[["a","b"],0]')
        with patch.object(vibe.subprocess, "run", side_effect=[
            Mock(returncode=0, stdout=b'{"findings":[]}'), subprocess.TimeoutExpired("uvx", 240)
        ]), self.assertRaises(SystemExit):
            vibe.main("review", self.folder)
        reason = (self.folder / "error.txt").read_text(encoding="utf-8")
        self.assertIn("第 2 批", reason)
        self.assertIn("240 秒", reason)
        with patch.dict(os.environ, JOB_STATUS="failure"), patch.object(vibe, "current", return_value={
            "base": {"sha": "base"}
        }), patch.object(vibe, "comment") as comment, self.assertRaises(SystemExit):
            vibe.main("publish", self.folder)
        comment.assert_called_once_with("193", "abc", "⚠️ 审查未完成", reason, None)

    def test_initial_timeout_rechecks_head_before_posting(self):
        with patch.object(vibe.subprocess, "run", side_effect=subprocess.TimeoutExpired("gh", 90)), self.assertRaises(SystemExit):
            vibe.main("prepare", self.folder)
        reason = (self.folder / "error.txt").read_text(encoding="utf-8")
        self.assertIn("90 秒", reason)
        with patch.object(vibe, "current") as current, patch.object(vibe, "comment") as comment, self.assertRaises(SystemExit):
            vibe.main("publish", self.folder)
        current.assert_called_once_with("193", "abc")
        comment.assert_called_once_with("193", "abc", "⚠️ 审查未完成", reason)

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
        with patch.object(vibe, "comment") as comment, self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        self.assertIn("审查未完成", comment.call_args.args[2])
        self.assertIsNone(comment.call_args.args[-1])

    @patch.object(vibe, "api")
    def test_blocking_comment_is_updated_without_a_second_check(self, api):
        pr = {"state": "open", "head": {"sha": "abc"}, "base": {"sha": "base"}, "changed_files": 1}
        fake = {"id": 1, "user": {"login": "author"}, "body": vibe.MARKER}
        bot = {"id": 2, "user": {"login": "github-actions[bot]"}, "body": vibe.MARKER}
        api.side_effect = [pr, [{"filename": "file", "patch": "+ hello"}], pr, [fake, bot], {}]
        vibe.run("prepare", self.folder)
        with patch.object(vibe, "review", return_value=[finding("P2"), finding("P1")]):
            vibe.run("review", self.folder)
        with self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        calls = api.call_args_list
        self.assertFalse(any(c.args[0].startswith("statuses/") for c in calls))
        self.assertEqual(calls[-1].args, ("issues/comments/2",))
        self.assertEqual(calls[-1].kwargs["method"], "PATCH")
        self.assertIn("阻止合并", calls[-1].kwargs["body"])
        self.assertNotIn("<!-- passed", calls[-1].kwargs["body"])

    @patch.object(vibe, "api")
    def test_incomplete_files_and_base_change_fail_closed(self, api):
        pr = {"state": "open", "head": {"sha": "abc"}, "base": {"sha": "base"}, "changed_files": 2}
        api.side_effect = [pr, [], dict(pr, base={"sha": "updated"})]
        with self.assertRaisesRegex(vibe.ReviewError, "文件数"):
            vibe.run("prepare", self.folder)
        (self.folder / "report.json").write_text(json.dumps(vibe.summary([], 1, 0)))
        with patch.object(vibe, "comment") as comment, self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        self.assertIn("目标分支已更新", comment.call_args.args[3])

    @patch.object(vibe, "api")
    def test_manual_fork_review_only_approves_exact_head_and_base(self, api):
        pr = {"state": "open", "head": {"sha": "abc", "repo": {"full_name": "other/WorkPack"}},
              "base": {"sha": "base"}, "changed_files": 1}
        api.side_effect = [pr, [{"filename": "file", "patch": "+ hi"}], pr, [], {}]
        with patch.dict(os.environ, PR_HEAD=""), patch.object(vibe, "review", return_value=[]):
            for phase in ("prepare", "review", "publish"):
                vibe.run(phase, self.folder)
        body = api.call_args.kwargs["body"]
        self.assertEqual(api.call_args.args, ("issues/193/comments",))
        bot = {"user": {"login": "github-actions[bot]"}, "body": body}
        api.side_effect = [pr, [bot]]
        vibe.run("verify", self.folder)
        for invalid in (dict(bot, user={"login": "author"}), dict(bot, body=body.replace("abc", "old")),
                        dict(bot, body=body.replace("base", "old"))):
            api.side_effect = [pr, [invalid]]
            with self.assertRaises(vibe.ReviewError):
                vibe.run("verify", self.folder)
