from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "src" / "renderer" / "src" / "App.vue").read_text(encoding="utf-8")
CHECKLIST = (ROOT / "src" / "renderer" / "src" / "components" / "ItemChecklist.vue").read_text(encoding="utf-8")


class RendererCopyTest(unittest.TestCase):
    def test_library_and_event_selection_are_explicit(self):
        labels = (ROOT / "src" / "renderer" / "src" / "sidebar-order.ts").read_text(encoding="utf-8")
        self.assertIn("templates: '文件库'", labels)
        self.assertIn("return sidebarLabels[view.value]", APP)
        self.assertIn('<h1>文件库</h1>', APP)
        self.assertIn('添加文件模板', APP)
        self.assertIn('新建分类', APP)
        self.assertIn('eventForm.templateIds', APP)
        self.assertIn('createLibraryEvent', APP)
        self.assertNotIn('适用流程', APP)

    def test_pending_page_filters_cover_relevant_dimensions(self):
        for label in ("全部项目", "全部客户", "全部经办人", "资料截止", "待办状态", "没有符合条件的待处理事项"):
            self.assertIn(label, APP)
        self.assertNotIn('aria-label="流程"', APP)
        self.assertNotIn('流程已删除', APP)
        self.assertNotIn('v-model="pendingFilter.gap"', APP)
        self.assertIn("const filter = visibleFilter.value", APP)
        self.assertIn("matchesPendingFilters(row, filter, today.value)", APP)
        self.assertIn("createPendingSearchIndex(pendingCandidates.value)", APP)
        self.assertIn("const keyword = visibleFilter.value.keyword", APP)
        self.assertIn("keyword.trim() ? pendingSearch.value(keyword) : pendingCandidates.value", APP)
        self.assertIn("clearPendingFilters", APP)
        self.assertIn("pending-filters", APP)

    def test_drawer_close_uses_the_shared_icon_and_keyboard_hint(self):
        self.assertIn('title="关闭（Esc）" aria-label="返回事项" @click="requestCloseDrawer"><UiIcon name="close" />', APP)
        self.assertNotIn('>← 项目</button>', APP)
        self.assertNotIn('>← 返回事项</button>', APP)

    def test_saved_project_is_opened_by_id(self):
        self.assertIn("projects.find(item => item.id === saved)", APP)
        self.assertNotIn("projects.find(item => item.name === name)", APP)

    def test_checklist_uses_custom_checkboxes(self):
        self.assertIn('class="document-task"', CHECKLIST)
        self.assertIn('type="checkbox"', CHECKLIST)
        self.assertIn('添加待办', CHECKLIST)
        self.assertIn('item.attachments.some(file => file.exists)', CHECKLIST)
        self.assertNotIn('status-more', CHECKLIST)

    def test_error_toast_clears_on_the_next_action(self):
        self.assertIn("function clearToast()", APP)
        leave = APP.split("function leavePage(", 1)[1].split("function go(", 1)[0]
        self.assertLess(leave.index("confirmDiscardUnsaved"), leave.index("clearToast()"))
        self.assertIn("if (!await leavePage()) return false", APP.split("function go(next: MainView", 1)[1].split("function openProject(", 1)[0])
        self.assertIn("if (!await leavePage(project.id)) return", APP)

    def test_renderer_avoids_blocking_confirmation_dialogs(self):
        renderer = ROOT / "src" / "renderer" / "src"
        for source in renderer.rglob("*"):
            if source.suffix in {".vue", ".ts"}:
                self.assertNotIn("window.confirm(", source.read_text(encoding="utf-8"), str(source))

    def test_unsaved_guards_use_the_nonblocking_native_confirm(self):
        self.assertIn("return confirmUnsaved(details,", APP)
        self.assertNotIn("有未保存修改，关闭？", APP)
        drawer = APP.split("async function showEventDrawer(", 1)[1].split("async function openPendingFile(", 1)[0]
        self.assertIn("drawerUnsavedDetails({ projectId: project.id, eventId: event.id })", drawer)
        self.assertIn("confirmDiscardUnsaved(details)", APP.split("async function openEvent(", 1)[1].split("function selectGlobalSearch(", 1)[0])
        remove = APP.split("async function removeEntry(", 1)[1].split("async function removeOutput(", 1)[0]
        self.assertIn("entry.id === drawerProjectId.value", remove)
        self.assertIn("if (visibleFilter.value.projectId) ids.add(visibleFilter.value.projectId)", APP)
        self.assertIn('@click="requestCloseModal"', APP)
        self.assertNotIn('@click="modal = null"', APP)
        self.assertIn('aria-label="关闭错误提示" @click="dismissError"', APP)
        self.assertIn("function dismissError() {\n  clearToast()", APP)

    def test_removes_redundant_page_and_card_copy(self):
        redundant = [
            "按项目查看事项与文件状态。",
            "项目、待办与文件，都在这里。",
            "将客户、文件与待办集中管理",
            "新的待办会显示在这里",
            "创建项目后，可以在这里快速访问",
            "可以随时关联到项目",
            "把项目拆分为具体事项",
            "开始整理项目工作",
            "项目相关文件集中保存在这里",
            "集中查看各项目中需要跟进的事项",
            "项目中的待办会汇总在这里",
            "统一管理可复用模板，在事项中按需选用",
            "管理工作空间的存储位置",
            "保存项目文件夹及相关资料",
            "保存文件库中的模板文件",
            "保存工作空间的数据文件",
            'class="eyebrow"',
            "暂无说明",
            "进入事项可编辑清单、状态及附件。",
            "用于发货环节的资料归集和完成跟踪。",
            "创建一次发货、收货或培训事项，开始生成文件清单。",
        ]
        for phrase in redundant:
            self.assertNotIn(phrase, APP)

    def test_workspace_move_explains_the_kept_database(self):
        notice = APP.split('class="migration-notice"', 1)[1].split('</p>', 1)[0]
        self.assertIn("工作空间数据迁移", notice)
        self.assertIn("保留原数据", notice)
        self.assertIn("备份并移走", notice)
        for database_file in ("workpack-v3.sqlite", "-wal", "-shm"):
            self.assertIn(database_file, notice)

    def test_keeps_operational_copy_and_short_actions(self):
        self.assertNotIn('每份文件都有独立的待办清单。', APP)
        self.assertNotIn('新文件默认包含“准备文件”待办。', APP)
        self.assertIn('编辑</button>', CHECKLIST)
        self.assertIn("retainedItemIds.has(item.id) ? '移除文件项' : '删除文件项'", CHECKLIST)
        self.assertIn("移除产出</button>", CHECKLIST)
        self.assertIn("retained-item-ids=\"retainedOwners.item\"", APP)
        self.assertIn("retainedOwners.event.has(activeEvent.id) ? '移除事项' : '删除事项'", APP)
        self.assertIn("可在左侧「已移除」中恢复", APP)

    def test_output_deletion_discloses_retained_git_history(self):
        prompt = APP.split('async function deleteOutputVersion', 1)[1].split('async function deleteOutputFromLibrary', 1)[0]
        self.assertIn('Git 历史会保留', prompt)
        self.assertIn('删除不等于安全擦除', prompt)
        usage = (ROOT / "docs" / "USAGE.md").read_text(encoding="utf-8")
        self.assertIn('.workpack/outputs-repo', usage)
        self.assertIn('不会重写或清空', usage)


if __name__ == "__main__":
    unittest.main()
