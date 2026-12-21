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


def revision(repo="Vyenkor/WorkPack", files=1, base="base"):
    return {"state": "open", "head": {"sha": "abc", "repo": {"full_name": repo}},
            "base": {"ref": "main", "sha": base}, "changed_files": files}


class VibeReviewTest(unittest.TestCase):
    def test_workflow_fetches_pinned_inputs_and_keeps_credentials_separate(self):
        source = Path(__file__).resolve().parents[1] / ".github/workflows/vibe-review.yml"
        workflow = source.read_text(encoding="utf-8")
        self.assertNotIn("actions/checkout", workflow)
        script = Path(vibe.__file__)
        requirements = script.with_name("vibe-requirements.txt")
        for name, path in (("REVIEW_BLOB", script), ("REQUIREMENTS_BLOB", requirements)):
            content = path.read_bytes().replace(b"\r\n", b"\n")
            blob = hashlib.sha1(f"blob {len(content)}\0".encode() + content, usedforsecurity=False).hexdigest()
            self.assertIn(f"{name}: {blob}", workflow)
            self.assertIn(f"git/blobs/${name}", workflow)
        packages = [line for line in requirements.read_text(encoding="ascii").splitlines() if not line.startswith("#")]
        self.assertTrue(any(line.startswith("mistral-vibe==3.2.7 ") for line in packages))
        for line in packages:
            self.assertRegex(line, r"^[\w.-]+==[\w.+-]+( --hash=sha256:[0-9a-f]{64})+$")
        self.assertIn("statuses: write", workflow)
        self.assertIn("  pull_request_target:\n    branches: [main]", workflow)
        self.assertNotIn("  pull_request:", workflow)
        self.assertIn("branches: [chore/vibe-pr-review]", workflow)
        self.assertIn("steps.script.outcome == 'success'", workflow)
        self.assertIn("steps.script.outcome == 'failure'", workflow)
        self.assertIn("steps.prepare.outputs.review == 'true'", workflow)
        for step in workflow.split("      - name:"):
            self.assertFalse("GH_TOKEN:" in step and "MISTRAL_API_KEY:" in step)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        env = patch.dict(os.environ, RUNNER_TEMP=str(self.folder), PR_NUMBER="193", PR_HEAD="abc",
                         PREPARE_OUTCOME="success", REVIEW_OUTCOME="success",
                         GITHUB_EVENT_NAME="pull_request_target", GITHUB_OUTPUT=str(self.folder / "output"),
                         GITHUB_SERVER_URL="https://github.com", GITHUB_RUN_ID="123", CONFIRMED_HEAD="",
                         GITHUB_REPOSITORY="Vyenkor/WorkPack", MISTRAL_API_KEY="test")
        env.start()
        self.addCleanup(env.stop)

    def test_limit_applies_after_exclusions_and_large_files_keep_all_lines(self):
        content = "+中文一行\n" * 40000
        files = [{"filename": "src/file.ts", "patch": content},
                 {"filename": "banner.png", "patch": "x" * (vibe.LIMIT + 1)},
                 {"filename": "doc/image.png"}, {"filename": "binary", "changes": 0}]
        groups, skipped, unavailable = vibe.batches(files)
        self.assertEqual(skipped, 3)
        self.assertEqual(unavailable, 0)
        self.assertGreater(len(groups), 1)
        self.assertTrue(all(len(g.encode()) <= vibe.BATCH for g in groups))
        self.assertEqual("".join(g.removeprefix('\n文件 "src/file.ts"\n') for g in groups), content)
        with self.assertRaises(vibe.ReviewError):
            vibe.batches([{"filename": "large.ts", "patch": content * 3}])
        self.assertEqual(vibe.batches([{"filename": "missing.ts", "changes": 20}]), ([], 1, 1))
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
        for report in (payload, f"```JSON\n{payload}\n```", f"``` json\n{payload}\n```", f"```typescript\n{payload}\n```"):
            findings = vibe.parse_findings(f"审查结果如下\n{report}\n请核对以上结果。")
            self.assertEqual(findings, [row])
            self.assertEqual(vibe.summary(findings, 1, 0)[0], "failure")
        clean = '{"findings":[]}'
        self.assertEqual(vibe.parse_findings(f"本次结果\n{clean}\n审查结束。"), [])
        for ambiguous in (clean + payload, f"[{clean}]", f"```json\n{clean}", f'{{"wrapper":{clean}}}',
                          '{"findings":[{}],"findings":[]}', payload.replace('"P1"', '"P1","level":"P3"')):
            with self.subTest(ambiguous=ambiguous), self.assertRaises(vibe.ReviewError):
                vibe.parse_findings(ambiguous)

    @patch.object(vibe.subprocess, "run")
    def test_api_sends_status_and_comment_fields_as_json_on_stdin(self, run):
        run.return_value.stdout = b'{"id":42}'
        for method, endpoint, fields in (
            ("POST", "statuses/abc", {"context": "vibe review", "state": "failure", "description": "阻止合并"}),
            ("POST", "issues/193/comments", {"body": "审查完成\n第一批"}),
            ("PATCH", "issues/comments/42", {"body": '更新 "vibe review" ✅'}),
        ):
            with self.subTest(method=method, endpoint=endpoint):
                self.assertEqual(vibe.api(endpoint, method=method, **fields), {"id": 42})
                self.assertEqual(run.call_args.args[0], [
                    "gh", "api", f"repos/Vyenkor/WorkPack/{endpoint}", "-X", method, "--input", "-"
                ])
                payload = run.call_args.kwargs["input"]
                self.assertIsInstance(payload, bytes)
                self.assertEqual(json.loads(payload), fields)

    @patch.object(vibe.subprocess, "run")
    def test_api_pagination_keeps_request_fields_and_flattens_pages(self, run):
        run.return_value.stdout = b'[[{"id":1}],[{"id":2}]]'
        result = vibe.api("issues/193/comments", pages=True, per_page=1)
        self.assertEqual(result, [{"id": 1}, {"id": 2}])
        self.assertEqual(run.call_args.args[0], [
            "gh", "api", "repos/Vyenkor/WorkPack/issues/193/comments", "-X", "GET",
            "--paginate", "--slurp", "--input", "-"
        ])
        self.assertEqual(json.loads(run.call_args.kwargs["input"]), {"per_page": 1})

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

    def prepare_two_batches(self):
        (self.folder / "revision.json").write_text('["abc","base"]')
        (self.folder / "groups.json").write_text(json.dumps({
            "groups": ["a", "b"], "skipped": 0, "unavailable": 0, "confirmed": False,
        }))

    @patch.object(vibe.subprocess, "run")
    def test_each_batch_has_six_turns_with_tools_disabled_and_a_time_limit(self, run):
        run.return_value = Mock(returncode=0, stdout=b'{"findings":[]}')
        self.assertEqual(vibe.review(["first", "second"]), [])
        self.assertEqual(run.call_count, 2)
        for call in run.call_args_list:
            command = call.args[0]
            self.assertEqual(Path(command[0]), self.folder / "vibe-env" / "bin" / "vibe")
            self.assertEqual(command[command.index("--max-turns") + 1], "6")
            self.assertEqual(command[command.index("--disabled-tools") + 1], "*")
            self.assertEqual(call.kwargs["timeout"], 240)

    def test_early_stop_reports_only_known_outcomes_and_rejects_partial_results(self):
        for outcome, expected in (("turn_limit", "6 轮"), ("token_limit", "令牌"),
                                  ("price_limit", "费用"), ("deadline", "时限"),
                                  ("terminated", "终止"), ("length", "长度"), ("refusal", "拒绝"),
                                  ("secret", "提前停止"), (["secret"], "提前停止")):
            def stop(command, **kwargs):
                export = Path(command[command.index("--output-dir") + 1])
                export.mkdir()
                (export / "export.json").write_text(json.dumps({"outcome": outcome, "error": "secret"}))
                return Mock(returncode=3, stdout=b'{"findings":[]}', stderr=b"secret")

            with self.subTest(outcome=outcome), patch.object(vibe.subprocess, "run", side_effect=stop), \
                    self.assertRaisesRegex(vibe.ReviewError, expected) as caught:
                vibe.review(["diff"])
            message = str(caught.exception)
            self.assertIn("第 1 批", message)
            self.assertIn("退出码 3", message)
            self.assertNotIn("secret", message)
            self.assertNotIn("密钥", message)

    def test_unavailable_or_invalid_export_does_not_hide_the_exit_code(self):
        for content in (None, b"not JSON", b"\xff", b'{"outcome":"finished"}'):
            if content is not None:
                (self.folder / "export.json").write_bytes(content)
            self.assertIn("提前停止", vibe.failure_reason(self.folder, 3))
            self.assertIn("未取得完整报告", vibe.failure_reason(self.folder, 1))

    def test_timeout_in_second_batch_reaches_failure_comment(self):
        self.prepare_two_batches()
        with patch.object(vibe.subprocess, "run", side_effect=[
            Mock(returncode=0, stdout=b'{"findings":[]}'), subprocess.TimeoutExpired("vibe", 240)
        ]), self.assertRaises(SystemExit):
            vibe.main("review", self.folder)
        reason = (self.folder / "error.txt").read_text(encoding="utf-8")
        self.assertIn("第 2 批", reason)
        self.assertIn("240 秒", reason)
        with patch.dict(os.environ, REVIEW_OUTCOME="failure"), patch.object(vibe, "current", return_value=revision()), \
                patch.object(vibe, "comment") as comment, patch.object(vibe, "status") as status, self.assertRaises(SystemExit):
            vibe.main("publish", self.folder)
        comment.assert_called_once_with("193", "abc", "⚠️ 审查未完成", reason)
        status.assert_called_once_with("abc", "error", "⚠️ 审查未完成")

    def test_initial_timeout_rechecks_head_before_posting(self):
        for event, head in (("pull_request_target", "abc"), ("workflow_dispatch", "")):
            with patch.dict(os.environ, GITHUB_EVENT_NAME=event, PR_HEAD=head), \
                    patch.object(vibe, "comment") as comment, patch.object(vibe, "status") as status:
                with patch.object(vibe.subprocess, "run", side_effect=subprocess.TimeoutExpired("gh", 90)), self.assertRaises(SystemExit):
                    vibe.main("prepare", self.folder)
                reason = (self.folder / "error.txt").read_text(encoding="utf-8")
                self.assertIn("90 秒", reason)
                with patch.object(vibe, "current", return_value=revision()) as current, self.assertRaises(SystemExit):
                    vibe.main("publish", self.folder)
                current.assert_called_once_with("193", head)
            comment.assert_called_once_with("193", "abc", "⚠️ 审查未完成", reason)
            status.assert_called_once_with("abc", "error", "审查未完成")

    def test_severity_gate_and_safe_rendering(self):
        for level in vibe.LEVELS:
            state, _, body = vibe.summary([finding(level)], 1, 0)
            self.assertEqual(state, "failure" if level in ("P0", "P1") else "success")
            self.assertIn(level + " × 1", body)
        self.assertEqual(vibe.summary([], 1, 0)[0], "success")
        row = dict(finding("P1"), problem="line\n@person")
        self.assertIn("\n    @person", vibe.summary([row], 1, 0)[2])

    @patch.dict(os.environ, GITHUB_EVENT_NAME="workflow_dispatch", PR_HEAD="")
    @patch.object(vibe, "api")
    def test_manual_review_rejects_non_main_before_reading_files_or_publishing(self, api):
        pr = revision()
        pr["base"]["ref"] = "develop"
        api.return_value = pr
        for phase in ("prepare", "publish"):
            api.reset_mock()
            with self.subTest(phase=phase), self.assertRaisesRegex(vibe.ReviewError, "只审查合入 main 的 PR"):
                vibe.run(phase, self.folder)
            api.assert_called_once_with("pulls/193")
        self.assertFalse((self.folder / "revision.json").exists())

    @patch.object(vibe, "api")
    def test_publish_only_accepts_a_model_report_after_both_steps_succeed(self, api):
        self.prepare_two_batches()
        (self.folder / "report.json").write_text(json.dumps(vibe.summary([], 2, 0)))
        for prepare, review in (("success", "success"), ("failure", "success"), ("", "success"),
                                ("failure", "skipped"), ("success", "skipped"), ("success", "cancelled"),
                                ("success", "failure"), ("success", "")):
            api.side_effect = [revision(), [], {}, {}]
            with self.subTest(prepare=prepare, review=review), patch.dict(
                    os.environ, PREPARE_OUTCOME=prepare, REVIEW_OUTCOME=review, GITHUB_EVENT_NAME="workflow_dispatch"):
                if prepare == review == "success":
                    vibe.run("publish", self.folder)
                    self.assertEqual(api.call_args.kwargs["state"], "success")
                else:
                    with self.assertRaises(SystemExit):
                        vibe.run("publish", self.folder)
                    self.assertEqual(api.call_args.kwargs["state"], "error")
                    self.assertIn("审查未完成", api.call_args_list[-2].kwargs["body"])

    @patch.object(vibe, "api")
    def test_new_revision_does_not_receive_an_old_verdict(self, api):
        (self.folder / "revision.json").write_text('["abc", "base"]')
        api.return_value = {"state": "open", "head": {"sha": "new"}}
        with self.assertRaises(vibe.ReviewError):
            vibe.run("publish", self.folder)
        api.assert_called_once_with("pulls/193")

    @patch.object(vibe, "api")
    def test_failed_batch_blocks_even_if_an_earlier_batch_passed(self, api):
        api.return_value = revision()
        self.prepare_two_batches()
        with patch.object(vibe.subprocess, "run", side_effect=[
            Mock(returncode=0, stdout=b'{"findings":[]}'), Mock(returncode=1)
        ]), self.assertRaises(vibe.ReviewError):
            vibe.run("review", self.folder)
        with patch.object(vibe, "comment") as comment, self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        self.assertIn("审查未完成", comment.call_args.args[2])
        self.assertEqual(api.call_args.kwargs["state"], "error")

    @patch.object(vibe, "api")
    def test_blocking_comment_and_status_target_reviewed_head(self, api):
        pr = revision()
        fake = {"id": 1, "user": {"login": "author"}, "body": vibe.MARKER}
        bot = {"id": 2, "user": {"login": "github-actions[bot]"}, "body": vibe.MARKER}
        api.side_effect = [pr, {}, [{"filename": "file", "patch": "+ hello"}], pr, [fake, bot], {}, {}]
        vibe.run("prepare", self.folder)
        with patch.object(vibe, "review", return_value=[finding("P2"), finding("P1")]):
            vibe.run("review", self.folder)
        with self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        calls = api.call_args_list
        self.assertEqual(calls[-2].args, ("issues/comments/2",))
        self.assertEqual(calls[-2].kwargs["method"], "PATCH")
        self.assertIn("阻止合并", calls[-2].kwargs["body"])
        self.assertEqual([(c.args[0], c.kwargs["context"], c.kwargs["state"]) for c in calls if c.args[0].startswith("statuses/")],
                         [("statuses/abc", "vibe review", "pending"), ("statuses/abc", "vibe review", "failure")])

    @patch.object(vibe, "api")
    def test_incomplete_files_and_base_change_fail_closed(self, api):
        api.side_effect = [revision(files=2), {}, [], revision(base="updated"), {}]
        with self.assertRaisesRegex(vibe.ReviewError, "文件数"):
            vibe.run("prepare", self.folder)
        (self.folder / "report.json").write_text(json.dumps(vibe.summary([], 1, 0)))
        with patch.object(vibe, "comment") as comment, self.assertRaises(SystemExit):
            vibe.run("publish", self.folder)
        self.assertIn("目标分支已更新", comment.call_args.args[3])

    @patch.object(vibe, "api")
    def test_fork_requires_manual_review_and_ignores_old_comments(self, api):
        pr = revision("other/WorkPack")
        api.side_effect = [pr, {}, pr, [], {}, {}]
        with self.assertRaisesRegex(SystemExit, "外部 PR"):
            vibe.main("prepare", self.folder)
        with self.assertRaises(SystemExit):
            vibe.main("publish", self.folder)
        self.assertFalse((self.folder / "output").exists())
        self.assertEqual(api.call_args.kwargs["state"], "error")
        api.side_effect = [pr, {}, [{"filename": "file", "patch": "+ hi"}], pr, [], {}, {}]
        with patch.dict(os.environ, PR_HEAD="", GITHUB_EVENT_NAME="workflow_dispatch", CONFIRMED_HEAD="abc"), \
                patch.object(vibe, "review", return_value=[]) as review:
            for phase in ("prepare", "review", "publish"):
                vibe.run(phase, self.folder)
        review.assert_called_once()
        self.assertIn("review=true", (self.folder / "output").read_text())
        self.assertEqual(api.call_args.args, ("statuses/abc",))
        self.assertEqual(api.call_args.kwargs["state"], "success")

    @patch.object(vibe, "api")
    def test_mixed_pr_reviews_text_and_requires_confirmation_for_missing_patches(self, api):
        files = [{"filename": "src/app.ts", "patch": "+ const count = 1"},
                 {"filename": "package-lock.json", "changes": 0}, {"filename": "missing.ts", "changes": 20}]
        pr = revision(files=len(files))
        for event, confirmation, findings, expected in (
            ("pull_request_target", "abc", [], "failure"),
            ("workflow_dispatch", "old", [], "failure"),
            ("workflow_dispatch", "abc", [finding("P1")], "failure"),
            ("workflow_dispatch", "abc", [], "success"),
        ):
            api.side_effect = [pr, {}, files, pr, [], {}, {}]
            with self.subTest(event=event, confirmation=confirmation, findings=findings), patch.dict(
                    os.environ, GITHUB_EVENT_NAME=event, PR_HEAD="" if event == "workflow_dispatch" else "abc",
                    CONFIRMED_HEAD=confirmation), patch.object(vibe, "review", return_value=findings) as review:
                vibe.run("prepare", self.folder)
                vibe.run("review", self.folder)
                review.assert_called_once_with(['\n文件 "src/app.ts"\n+ const count = 1'])
                if expected == "success":
                    vibe.run("publish", self.folder)
                else:
                    with self.assertRaises(SystemExit):
                        vibe.run("publish", self.folder)
                self.assertEqual(api.call_args.kwargs["state"], expected)
                self.assertIn("2 个变更文件", api.call_args_list[-2].kwargs["body"])

    def test_lockfile_only_patches_are_reviewed_and_count_toward_the_limit(self):
        for name in vibe.LOCKFILES:
            with self.subTest(name=name):
                self.assertEqual(vibe.batches([{"filename": name, "patch": "+ version"}]),
                                 ([f'\n文件 "{name}"\n+ version'], 0, 0))
                self.assertEqual(vibe.batches([{"filename": name, "changes": 1}]), ([], 1, 1))
        with self.assertRaisesRegex(vibe.ReviewError, "1 MiB"):
            vibe.batches([{"filename": "package-lock.json", "patch": "x" * (vibe.LIMIT + 1)}])

    @patch.object(vibe, "api")
    def test_mixed_pr_reviews_root_and_nested_lockfiles_and_blocks_p1(self, api):
        files = [{"filename": "package.json", "patch": "+ dependency"},
                 {"filename": "package-lock.json", "patch": '+ "resolved": "https://example.org"\n+ "integrity": "abc"'},
                 {"filename": "sub/package-lock.json", "patch": "+ nested-lock-content"}]
        api.side_effect = [revision(files=len(files)), {}, files]
        vibe.run("prepare", self.folder)

        def check_prompt(command, **kwargs):
            prompt = Path(command[command.index("--prompt-file") + 1]).read_text(encoding="utf-8")
            self.assertIn('文件 "package-lock.json"\n' + files[1]["patch"], prompt)
            self.assertIn('文件 "sub/package-lock.json"\n+ nested-lock-content', prompt)
            self.assertIn("+ dependency", prompt)
            issue = {**finding("P1"), "file": "package-lock.json:12"}
            return Mock(returncode=0, stdout=json.dumps({"findings": [issue]}).encode())

        with patch.object(vibe.subprocess, "run", side_effect=check_prompt) as run:
            vibe.run("review", self.folder)
        run.assert_called_once()
        self.assertEqual(json.loads((self.folder / "report.json").read_text())[0], "failure")

    @patch.object(vibe, "api")
    def test_excluded_files_need_explicit_confirmation_for_this_revision(self, api):
        files = [{"filename": "uv.lock", "changes": 2}, {"filename": "preview.png"},
                 {"filename": "report.pdf", "changes": 1}]
        pr = revision(files=len(files))
        with self.assertRaises(vibe.ReviewError):
            vibe.summary([], 0, len(files))
        for event, confirmation in (("pull_request_target", "abc"), ("workflow_dispatch", ""),
                                    ("workflow_dispatch", "old"), ("workflow_dispatch", "abc")):
            api.side_effect = [pr, {}, files, pr, [], {}, {}]
            with self.subTest(event=event, confirmation=confirmation), patch.dict(
                    os.environ, GITHUB_EVENT_NAME=event, PR_HEAD="" if event == "workflow_dispatch" else "abc",
                    CONFIRMED_HEAD=confirmation, REVIEW_OUTCOME="skipped"):
                if event == "workflow_dispatch" and confirmation == "abc":
                    vibe.main("prepare", self.folder)
                    vibe.main("publish", self.folder)
                    self.assertEqual(api.call_args.kwargs["state"], "success")
                    self.assertIn("人工核对通过", api.call_args_list[-2].kwargs["body"])
                else:
                    with self.assertRaisesRegex(SystemExit, "人工核对"):
                        vibe.main("prepare", self.folder)
                    with self.assertRaises(SystemExit):
                        vibe.main("publish", self.folder)
                    self.assertEqual(api.call_args.kwargs["state"], "error")
                self.assertFalse((self.folder / "output").exists())

    @patch.object(vibe, "api")
    def test_installation_push_runs_review_without_duplicate_status(self, api):
        pr = revision()
        api.side_effect = [pr, [{"filename": "file", "patch": "+ hi"}], pr, [], {}]
        with patch.dict(os.environ, GITHUB_EVENT_NAME="push"), patch.object(vibe, "review", return_value=[finding("P1")]) as review:
            vibe.run("prepare", self.folder)
            vibe.run("review", self.folder)
            with self.assertRaises(SystemExit):
                vibe.run("publish", self.folder)
        review.assert_called_once()
        self.assertFalse(any(c.args[0].startswith("statuses/") for c in api.call_args_list))
        self.assertIn("阻止合并", api.call_args.kwargs["body"])
