from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
LICENSE_TEXT = (ROOT / "LICENSE").read_text(encoding="utf-8")
NOTICE_TEXT = (ROOT / "NOTICE").read_text(encoding="utf-8")
APP = (ROOT / "src" / "renderer" / "src" / "App.vue").read_text(encoding="utf-8")
DETAILS = (ROOT / "src" / "renderer" / "src" / "components" / "LicenseDetails.vue").read_text(encoding="utf-8")
LICENSE_TS = (ROOT / "src" / "renderer" / "src" / "license.ts").read_text(encoding="utf-8")


class LicenseModalTest(unittest.TestCase):
    def test_root_license_and_notice_files_exist(self):
        self.assertTrue((ROOT / "LICENSE").is_file())
        self.assertTrue((ROOT / "NOTICE").is_file())
        self.assertIn("PolyForm Noncommercial License 1.0.0", LICENSE_TEXT)
        self.assertIn("Required Notice:", NOTICE_TEXT)

    def test_workspace_menu_exposes_license_modal(self):
        menu = APP.split('id="workspace-menu"', 1)[1].split("</aside>", 1)[0]
        self.assertIn("openLicenseModal", menu)
        self.assertIn("<span>许可说明</span>", menu)

    def test_license_module_uses_root_assets_and_complete_sections(self):
        self.assertIn("../../../LICENSE?raw", LICENSE_TS)
        self.assertIn("../../../NOTICE?raw", LICENSE_TS)
        english_headings = re.findall(r"(?m)^## .+$", LICENSE_TEXT)
        zh_block = LICENSE_TS.split("const zhDocument: LicenseVersionDocument = {", 1)[1].split("export const LICENSE_INFO", 1)[0]
        zh_headings = re.findall(r"heading:\s*'[^']+'", zh_block)
        self.assertEqual(len(zh_headings), len(english_headings))
        self.assertEqual(len(zh_headings), 15)

    def test_license_copy_omits_explicit_language_labels(self):
        license_modal = APP.split('v-else-if="modal === \'license\'"', 1)[1].split('<div ref="modalFeedback"', 1)[0]
        for label in ("英文版", "中文版", "英文原文", "中文译文"):
            with self.subTest(label=label):
                self.assertNotIn(label, LICENSE_TS)
                self.assertNotIn(label, license_modal)
                self.assertNotIn(label, DETAILS)

    def test_license_modal_renders_polyform_brand_logo(self):
        self.assertTrue((ROOT / "src" / "renderer" / "src" / "assets" / "polyform-logo.png").is_file())
        self.assertIn("<LicenseDetails ", APP)
        self.assertIn("polyform-logo.png", DETAILS)
        self.assertIn('class="license-brand-logo"', DETAILS)


if __name__ == "__main__":
    unittest.main()
