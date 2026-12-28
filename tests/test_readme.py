from pathlib import Path
import json
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
README = (ROOT / "README.md").read_text(encoding="utf-8")
GUIDE = (ROOT / "docs/DEVELOPMENT.md").read_text(encoding="utf-8")
USAGE = (ROOT / "docs/USAGE.md").read_text(encoding="utf-8")
SCRIPTS = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["scripts"]


class ReadmeTest(unittest.TestCase):
    def test_documented_npm_scripts_exist(self):
        documented = set(re.findall(r"npm run ([\w:-]+)", README + GUIDE))
        self.assertTrue(documented)
        for script in documented | {"test", "start"}:
            with self.subTest(script=script):
                self.assertIn(script, SCRIPTS)

    def test_linked_files_exist(self):
        for document in (ROOT / "README.md", ROOT / "docs/USAGE.md", ROOT / "docs/DEVELOPMENT.md"):
            content = document.read_text(encoding="utf-8")
            targets = re.findall(r"\]\(([^)]+)\)", content)
            targets += re.findall(r'(?:href|src|srcset)="([^"]+)"', content)
            links = [url.split("#")[0] for url in targets if "://" not in url and not url.startswith("#")]
            for link in links:
                with self.subTest(document=document.name, link=link):
                    self.assertTrue((document.parent / link).is_file())
        self.assertIn("docs/USAGE.md", README)
        self.assertIn("docs/DEVELOPMENT.md", README)

    def test_ui_evidence_uses_ci_artifacts_without_broken_local_image_links(self):
        ignore = (ROOT / "Agent/Codex/.gitignore").read_text(encoding="utf-8")
        self.assertIn("/evidence/**/*.png", ignore)
        self.assertIn("docs/assets/workbench.png", README)
        report = ROOT / "Agent/Codex/UI改版验收记录.md"
        content = report.read_text(encoding="utf-8")
        self.assertIn("WorkPack-UI-evidence", content)
        for link in re.findall(r"\]\(([^)#]+)\)", content):
            if "://" not in link:
                self.assertTrue((report.parent / link).is_file(), link)

    def test_npm_test_runs_python_checks(self):
        runner = (ROOT / "scripts" / "test.cjs").read_text(encoding="utf-8")
        self.assertIn("'unittest', 'discover'", runner)
        self.assertIn("npm test", GUIDE)
        self.assertIn("Vitest", GUIDE)
        self.assertIn("unittest", GUIDE)

    def test_covers_library_tasks_and_storage(self):
        for topic in ["文件库", "准备文件", "设置 → 存储", "数据保存在本机"]:
            with self.subTest(topic=topic):
                self.assertIn(topic, README)
        for topic in ["workpack-v3.sqlite", ".workpack-project.json", "删除事项（尚无产出）", "备份前退出", "系统临时目录", "另存件不会自动加入项目"]:
            self.assertIn(topic, USAGE)
        for topic in ["WORKPACK_TEST_DATA", "python3 -m unittest"]:
            self.assertIn(topic, GUIDE)

    def test_template_guide_explains_single_and_combined_filter_reset(self):
        templates = USAGE.split("- **文件库**", 1)[1].split("「产出文件」", 1)[0]
        self.assertRegex(templates, r"搜索框[^。]*×[^。]*关键词")
        self.assertRegex(templates, r"表头[^。]*×")
        self.assertRegex(templates, r"两个及以上条件[^。]*「清除筛选」")
        self.assertNotIn("列表空白处", templates)

    def test_centered_preview_logo_and_guides_precede_introduction(self):
        header, intro = README.split("在 Windows 上管理项目资料、文件待办和文档版本。", 1)
        blocks = re.findall(r'<p align="center">(.*?)</p>', header, re.S)
        self.assertEqual(len(blocks), 4)
        self.assertIn("docs/assets/social-preview.png", blocks[0])
        self.assertIn("src/renderer/src/assets/workpack-logo.png", blocks[1])
        self.assertNotIn("codeac", blocks[2].lower())
        self.assertEqual(len(re.findall(r"<img ", blocks[2])), 3)
        self.assertEqual(re.findall(r'<a href="([^"]+)">', blocks[2]), [
            "https://github.com/Vyenkor/WorkPack/actions/workflows/ci.yml",
            "https://github.com/Vyenkor/WorkPack/releases/latest",
            "LICENSE",
        ])
        for badge in ("ci.yml/badge.svg?branch=main", "github/v/release/Vyenkor/WorkPack", "PolyForm%20Noncommercial%201.0.0"):
            self.assertIn(badge, blocks[2])
        self.assertEqual(re.findall(r'<a href="([^"]+)">', blocks[3]), [
            "https://github.com/Vyenkor/WorkPack/releases/latest",
            "https://github.com/Vyenkor/WorkPack/releases",
            "docs/USAGE.md", "docs/DEVELOPMENT.md",
        ])
        visible = re.sub(r"<details>.*?</details>", "", intro, flags=re.S)
        for image in ("calendar.png", "calendar-week.png"):
            self.assertIn(f"](docs/assets/{image})", visible)

    def test_landing_visuals_are_linked(self):
        self.assertIn("src/renderer/src/assets/workpack-logo.png", README)
        self.assertTrue((ROOT / "src/renderer/src/assets/workpack-logo.png").is_file())
        self.assertIn("prefers-color-scheme: dark", README)
        self.assertIn("docs/assets/workpack-logo-on-light.png", README)
        self.assertTrue((ROOT / "docs" / "assets" / "workpack-logo-on-light.png").is_file())
        for name in ("workbench.png", "projects.png", "pending.png", "project-drawer.png", "library.png",
                     "output-versions.png", "output-library.png", "calendar.png", "calendar-week.png",
                     "draft-inbox.png", "global-search.png", "linear.png", "removed.png"):
            with self.subTest(name=name):
                self.assertIn(f"docs/assets/{name}", README)
                png = (ROOT / "docs/assets" / name).read_bytes()
                self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
                self.assertEqual(int.from_bytes(png[16:20], "big"), 1440)
                self.assertEqual(int.from_bytes(png[20:24], "big"), 900)
        self.assertIn("实际运行截图", README)
        self.assertIn("已清理演示数据", README)
        self.assertIn("social-preview.png", GUIDE)
        preview = (ROOT / "docs/assets/social-preview.png").read_bytes()
        self.assertEqual(int.from_bytes(preview[16:20], "big"), 1280)
        self.assertEqual(int.from_bytes(preview[20:24], "big"), 640)
        for name in ("logo.png", "logo-dark.png", "logo.svg", "logo-dark.svg"):
            with self.subTest(removed=name):
                self.assertNotIn(f"docs/assets/{name}", README)
                self.assertFalse((ROOT / "docs" / "assets" / name).exists())

    def test_readme_screenshots_can_be_recreated(self):
        capture = (ROOT / "scripts/capture-readme.cjs").read_text(encoding="utf-8")
        linked = set(re.findall(r"\]\(docs/assets/([\w-]+\.png)\)", README))
        self.assertIn("backup.png", linked)
        linked.update(re.findall(r"\]\(assets/([\w-]+\.png)\)", USAGE))
        self.assertEqual(linked, set(re.findall(r"await shot\('([^']+)'", capture)))
        self.assertIn("sync-brand-assets.cjs", capture)
        self.assertIn("--preview-only", capture)
        self.assertIn("模拟数据", README)
        for feature in ("批量导出", "最终版", "草稿箱", "日历", "Linear", "已移除", "从备份恢复"):
            self.assertIn(feature, README)

    def test_capture_fixture_is_isolated_and_cleaned(self):
        capture = (ROOT / "scripts/capture-readme.cjs").read_text(encoding="utf-8")
        for required in ("WORKPACK_TEST_DATA", "readme-fixtures-", "fs.realpathSync", "relative.startsWith('..')", "finally", "await application.close()", "fs.rmSync(resolved"):
            self.assertIn(required, capture)
        artifacts = ROOT / "Agent/Codex/artifacts"
        self.assertEqual(list(artifacts.glob("readme-fixtures-*")), [])


if __name__ == "__main__":
    unittest.main()
