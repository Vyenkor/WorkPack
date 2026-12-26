from pathlib import Path
import json
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
BASELINE = ROOT / "Agent" / "Codex" / "产品规划" / "01_MVP基线"
PLANNING = BASELINE.parent
PLAN = BASELINE / "技术方案_MVP.md"
PHASE_ONE = PLANNING / "02_第一阶段迭代" / "第一阶段迭代开发方案.md"
CURRENT_ARCHITECTURE = PLANNING / "03_当前实现" / "当前技术架构.md"
SERVICE = ROOT / "src" / "main" / "service.ts"
RESTORE = ROOT / "src" / "main" / "workspace-restore.ts"
DEVELOPMENT = ROOT / "docs" / "DEVELOPMENT.md"


class TechnicalPlanTest(unittest.TestCase):
    def test_planning_documents_have_valid_relative_links(self):
        planning = BASELINE.parent
        documents = list(planning.rglob("*.md"))
        self.assertTrue(documents)
        for document in documents:
            for link in re.findall(r"\]\(([^)#]+)\)", document.read_text(encoding="utf-8")):
                if "://" not in link:
                    with self.subTest(document=document.name, link=link):
                        self.assertTrue((document.parent / link).is_file())

    def test_plan_exists_and_covers_the_selected_local_stack(self):
        self.assertTrue(PLAN.is_file())
        content = PLAN.read_text(encoding="utf-8")

        for technology in [
            "Vue 3",
            "TypeScript",
            "Vite",
            "自有组件",
            "Electron",
            "SQLite",
            "better-sqlite3",
            "electron-builder",
        ]:
            with self.subTest(technology=technology):
                self.assertIn(technology, content)

    def test_current_documents_describe_library_tasks_instead_of_retired_workflows(self):
        product = (BASELINE / "产品设计文档_MVP.md").read_text(encoding="utf-8")
        technical = PLAN.read_text(encoding="utf-8")
        for content in (product, technical):
            self.assertIn("文件库", content)
            self.assertIn("自定义待办", content)
            self.assertIn("workpack-v3.sqlite", content)
            self.assertNotIn("选择流程", content)
            self.assertNotIn("不适用的步骤", content)

    def test_acceptance_plan_references_the_published_release_and_final_review(self):
        content = (BASELINE / "MVP实施与验收计划.md").read_text(encoding="utf-8")
        for reference in [
            "https://github.com/Vyenkor/WorkPack/releases/tag/v0.3.1",
            "https://github.com/Vyenkor/WorkPack/commit/ae7c9afd87e67d2b33b0d16aad0f177e055e9a59",
            "https://github.com/Vyenkor/WorkPack/commit/98e66b6594d90083f60d6c47c9c0e2b0094f4db1",
        ]:
            self.assertIn(reference, content)
        self.assertNotIn("709fc3c", content)
        self.assertNotIn("5b02b97", content)

    def test_plan_covers_local_data_and_file_handling_boundaries(self):
        content = PLAN.read_text(encoding="utf-8")

        for topic in [
            "每台电脑独立保存",
            "上下文隔离",
            "清单快照",
            "项目文件夹被移动",
            "备份与恢复",
            "主要验证点",
        ]:
            with self.subTest(topic=topic):
                self.assertIn(topic, content)

    def test_mvp_documents_are_explicitly_historical(self):
        product = (BASELINE / "产品设计文档_MVP.md").read_text(encoding="utf-8")
        technical = PLAN.read_text(encoding="utf-8")
        acceptance = (BASELINE / "MVP实施与验收计划.md").read_text(encoding="utf-8")
        self.assertIn("历史基线", product)
        self.assertIn("当前产品行为见", product)
        self.assertIn("当前规范使用 `DESIGN.md` 中的 Linear 浅色、Inter 字体和蓝紫色体系", product)
        self.assertIn("历史技术基线", technical)
        self.assertIn("**用途：** 追溯最初选型", technical)
        self.assertIn("历史验收计划", acceptance)

    def test_planning_status_language_is_direct(self):
        documents = [
            PLANNING / "00_规划索引.md",
            BASELINE / "产品设计文档_MVP.md",
            PLAN,
            PLANNING / "02_第一阶段迭代" / "M0_Git版本管理验证.md",
            PHASE_ONE,
            CURRENT_ARCHITECTURE,
        ]
        for document in documents:
            content = document.read_text(encoding="utf-8")
            for phrase in [
                "不要把它当作",
                "不是当前完整技术栈",
                "不能直接当作当前技术栈",
                "不再作为待实施计划",
                "不能写成已支持",
                "不应宣称已有",
            ]:
                with self.subTest(document=document.name, phrase=phrase):
                    self.assertNotIn(phrase, content)

    def test_phase_one_plan_is_an_implementation_record_with_open_items(self):
        content = PHASE_ONE.read_text(encoding="utf-8")
        self.assertIn("主体功能已实现", content)
        self.assertNotIn("状态：范围已确认，待实施", content)
        for topic in [
            "output_git_heads.head/pending",
            "SQLite 作为业务提交点",
            "只读个人 API Key",
            "OAuth 属于后续评估项",
            "客户档案尚未独立建表",
            "无系统 Git",
            "大文件产品限额",
            "Windows 开发、测试和安装包均由 `scripts/mingit.cjs` 准备固定版本的项目内 MinGit",
        ]:
            with self.subTest(topic=topic):
                self.assertIn(topic, content)

    def test_stage_feature_is_marked_retired_in_planning_documents(self):
        phase_one = PHASE_ONE.read_text(encoding="utf-8")
        architecture = CURRENT_ARCHITECTURE.read_text(encoding="utf-8")
        self.assertIn("当前版本已移除阶段编辑和筛选", phase_one)
        self.assertIn("阶段表只保留旧数据", architecture)
        self.assertIn("按项目、事项或不分组显示", phase_one)
        self.assertIn("选择「查看事项」后，可在事项清单对应版本菜单中恢复为新版本", phase_one)
        for phrase in [
            "勾选阶段",
            "按项目、客户、事项或不分组显示",
            "写入附件、产出、版本、说明、阶段、待办",
            "导出此版本、恢复为新版本",
        ]:
            with self.subTest(phrase=phrase):
                self.assertNotIn(phrase, phase_one)
        self.assertNotIn("附件/版本/说明/阶段/待办", architecture)

    def test_all_current_schema_and_backup_range_claims_match_the_app(self):
        def version(source, constant):
            match = re.search(rf"\bconst\s+{constant}\s*=\s*(\d+)\b", source.read_text(encoding="utf-8"))
            self.assertIsNotNone(match, f"{source.name} 缺少 {constant}")
            return match.group(1)

        current = version(SERVICE, "currentSchemaVersion")
        minimum = version(RESTORE, "minimumBackupSchemaVersion")
        for document in (PHASE_ONE, CURRENT_ARCHITECTURE, DEVELOPMENT):
            content = document.read_text(encoding="utf-8")
            with self.subTest(document=document.name, claim="当前版本"):
                versions = re.findall(r"schema\s*(?:版本为|已迭代到)\s*(\d+)", content)
                self.assertEqual(set(versions), {current})
            with self.subTest(document=document.name, claim="备份兼容范围"):
                ranges = re.findall(r"schema\s+(\d+)\s*至\s*(\d+)", content)
                self.assertEqual(set(ranges), {(minimum, current)})

    def test_current_architecture_documents_the_real_stack(self):
        content = CURRENT_ARCHITECTURE.read_text(encoding="utf-8")
        for topic in [
            "Node.js 26",
            "Vue 3",
            "zod 4",
            "MinGit",
            "output_git_heads",
            "safeStorage",
            "OAuth 属于后续评估项",
            "`customers` 表保存手动维护的档案",
            "连接输入框会临时读取用户填写的 API Key",
            "之后的请求认证和本机保存均由主进程负责",
        ]:
            with self.subTest(topic=topic):
                self.assertIn(topic, content)

    def test_architecture_runtime_majors_match_installed_versions(self):
        content = CURRENT_ARCHITECTURE.read_text(encoding="utf-8")
        packages = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))["packages"]
        for package, label in [("electron", "Electron"), ("better-sqlite3", "better-sqlite3")]:
            major = packages[f"node_modules/{package}"]["version"].split(".")[0]
            self.assertRegex(content, rf"{label} {major}\b")


if __name__ == "__main__":
    unittest.main()
