import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "src" / "renderer" / "src" / "App.vue").read_text(encoding="utf-8")
NOTES = (ROOT / "src" / "renderer" / "src" / "components" / "ReleaseNotes.vue").read_text(encoding="utf-8")
STYLE = (ROOT / "src" / "renderer" / "src" / "style.css").read_text(encoding="utf-8")


class WhatsNewTest(unittest.TestCase):
    def test_latest_news_matches_package_version(self):
        version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
        lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
        self.assertEqual(version, lock["version"])
        self.assertEqual(version, lock["packages"][""]["version"])
        current = NOTES.split('class="news-section whats-new"', 1)[1].split('</section>', 1)[0]
        self.assertIn(f"v{version} · ", current)
        history = NOTES.split('const releaseHistory = [', 1)[1].split('] as const', 1)[0]
        self.assertNotIn(f"version: 'v{version}'", history)
        self.assertEqual(history.count("version: 'v0.7.6'"), 1)
        self.assertEqual(history.count("version: 'v0.7.5'"), 1)
        self.assertEqual(history.count("version: 'v0.7.4'"), 1)
        self.assertEqual(history.count("version: 'v0.7.3'"), 1)
        self.assertEqual(history.count("version: 'v0.7.2'"), 1)
        self.assertEqual(history.count("version: 'v0.7.1'"), 1)
        self.assertEqual(history.count("version: 'v0.7.0'"), 1)
        self.assertEqual(history.count("version: 'v0.6.0'"), 1)
        self.assertEqual(history.count("version: 'v0.5.0'"), 1)
        self.assertEqual(history.count("version: 'v0.4.0'"), 1)

    def test_release_history_avoids_retired_installer_terms(self):
        history = NOTES.split('const releaseHistory = [', 1)[1].split('] as const', 1)[0]
        self.assertIn("v0.2.0", history)
        self.assertNotIn("流程", history)

    def test_workspace_menu_keeps_release_changes_in_news(self):
        menu = APP.split('id="workspace-menu"', 1)[1].split('</aside>', 1)[0]
        self.assertIn('openNewsModal', menu)
        self.assertIn('<span>News</span>', menu)
        self.assertIn('openSettingsModal', menu)
        self.assertIn('v-else-if="modal === \'settings\'"', APP)

        news_modal = APP.split('v-else-if="modal === \'news\'"', 1)[1].split('</template>', 1)[0]
        self.assertIn("更新动态", news_modal)
        self.assertIn("https://github.com/Vyenkor/WorkPack", news_modal)
        self.assertIn("https://github.com/Vyenkor/WorkPack/releases/latest", news_modal)
        self.assertIn("<ReleaseNotes />", news_modal)
        self.assertIn("本次更新", NOTES)
        whats_new = NOTES.split('class="news-section whats-new"', 1)[1].split('</section>', 1)[0]
        self.assertEqual(whats_new.count("<li>"), 3)
        self.assertIn("历史版本", NOTES)
        self.assertIn("news-release", NOTES)
        self.assertIn("releaseHistory", NOTES)

    def test_popup_uses_existing_floating_surface_tokens(self):
        self.assertIn(".workspace-popover", STYLE)
        self.assertIn("box-shadow: var(--floating-shadow)", STYLE)
        self.assertIn("background: var(--color-surface)", STYLE)
        self.assertIn(".whats-new", STYLE)


if __name__ == "__main__":
    unittest.main()
