from pathlib import Path
import re
import unittest

from test_design_md import TOKENS


SRC = Path(__file__).resolve().parents[1] / "src"
RENDERER = SRC / "renderer" / "src"
MOTION = (RENDERER / "motion.css").read_text(encoding="utf-8")
STYLE = (RENDERER / "style.css").read_text(encoding="utf-8")
APP = (RENDERER / "App.vue").read_text(encoding="utf-8")
ACTION_MENU = (RENDERER / "components" / "ActionMenu.vue").read_text(encoding="utf-8")
ROOT = MOTION.split("}\n", 1)[0]


class MotionTokensTest(unittest.TestCase):
    def test_css_tokens_match_design_md(self):
        for name, value in TOKENS["motion"].items():
            with self.subTest(token=name):
                self.assertIn(f"--motion-{name}: {value};", ROOT)

    def test_motion_css_loads_after_base_style(self):
        main = (RENDERER / "main.ts").read_text(encoding="utf-8")
        self.assertLess(main.index("./style.css"), main.index("./motion.css"))

    def test_style_uses_tokens_instead_of_literal_timings(self):
        self.assertNotRegex(STYLE, r"transition:[^;]*\d+m?s\b(?![^;]*var\()")
        self.assertNotRegex(STYLE, r"transition:[^;]*\.\d+s ease")

    def test_ui_never_eases_in_on_entrances(self):
        self.assertNotRegex(MOTION, r"enter-active[^}]*ease-in\b")
        self.assertNotRegex(MOTION + STYLE, r"\bease-in\b(?!-out)")


class ReducedMotionTest(unittest.TestCase):
    def reduce_block(self):
        return MOTION.split(':root[data-motion="reduce"] {', 1)[1].split("}", 1)[0]

    def test_reduced_motion_removes_movement_and_caps_duration(self):
        block = self.reduce_block()
        for name in ("shift-sm", "shift-md", "shift-lg"):
            with self.subTest(token=name):
                self.assertIn(f"--motion-{name}: 0px;", block)
        for name in ("scale-press", "scale-pop", "scale-leave"):
            with self.subTest(token=name):
                self.assertIn(f"--motion-{name}: 1;", block)
        for value in re.findall(r"--motion-[\w-]+: (\d+)ms;", block):
            self.assertLessEqual(int(value), 120)

    def test_system_preference_applies_the_same_reduction(self):
        media = MOTION.split("@media (prefers-reduced-motion: reduce) {", 1)[1].split("\n}\n", 1)[0]
        self.assertEqual(sorted(re.findall(r"--motion-[\w-]+: [^;]+;", media)), sorted(re.findall(r"--motion-[\w-]+: [^;]+;", self.reduce_block())))

    def test_page_and_button_share_spinner_speed(self):
        for css in (STYLE, MOTION):
            self.assertIn("spin var(--motion-duration-spin) linear infinite", css)

    def test_reduced_motion_turns_every_spinner_into_a_pulse(self):
        pulse = "{ animation: wp-pulse 1.6s ease-in-out infinite; }"
        for prefix in (":root:not([data-motion])", ':root[data-motion="reduce"]'):
            with self.subTest(prefix=prefix):
                self.assertIn(f"{prefix} .spinner,", MOTION)
                self.assertIn(f"{prefix} .button.is-busy::before {pulse}", MOTION)
        self.assertNotIn(":is(.spinner, .button.is-busy::before)", MOTION)

    def test_off_mode_settles_everything_immediately(self):
        self.assertRegex(MOTION, r':root\[data-motion="off"\] \*[^{]*\{[^}]*transition-duration: 0s !important;[^}]*animation-duration: 0s !important;')

    def test_end_to_end_runs_disable_motion_unless_requested(self):
        main = (SRC / "main" / "index.ts").read_text(encoding="utf-8")
        preload = (SRC / "preload" / "index.ts").read_text(encoding="utf-8")
        self.assertIn("process.env.WORKPACK_TEST_MOTION !== 'on'", main)
        self.assertIn("additionalArguments: testMotionOff ? ['--workpack-motion=off'] : []", main)
        self.assertIn("motion: 'off'", preload)
        self.assertIn("motionLock: ''", preload)


class OverlayMotionTest(unittest.TestCase):
    def test_overlays_use_shared_transitions_and_become_inert_when_leaving(self):
        for name, marker in (("wp-popover", 'id="workspace-menu"'), ("wp-scrim", 'class="drawer-scrim"'), ("wp-drawer", 'class="event-drawer"'), ("wp-modal", 'class="modal-backdrop"'), ("wp-toast", 'class="toast"')):
            with self.subTest(transition=name):
                self.assertRegex(APP, rf'<Transition name="{name}" :css="motionEnabled" @before-leave="inertOnLeave"><div v-if="[^"]+"[^>]*{re.escape(marker)}')
        self.assertIn('<Transition name="wp-popover" :css="motionEnabled" @before-leave="inertOnLeave">', ACTION_MENU)

    def test_off_mode_removes_leaving_overlays_synchronously(self):
        module = (RENDERER / "motion.ts").read_text(encoding="utf-8")
        self.assertIn("const mode = document.documentElement.dataset.motion", module)
        self.assertIn("enabled.value = mode !== 'off'", module)
        self.assertIn("attributeFilter: ['data-motion']", module)
        self.assertIn("watchMotionPreference()", (RENDERER / "main.ts").read_text(encoding="utf-8"))

    def test_every_transition_has_enter_and_leave_rules(self):
        for name in ("wp-popover", "wp-modal", "wp-scrim", "wp-drawer", "wp-toast"):
            for phase in ("enter-active", "leave-active", "enter-from", "leave-to"):
                with self.subTest(transition=name, phase=phase):
                    self.assertIn(f".{name}-{phase}", MOTION)

    def test_exits_are_faster_than_entrances(self):
        root = {name: value for name, value in re.findall(r"--motion-([\w-]+): (\d+)ms;", ROOT)}
        self.assertLess(int(root["exit-popover"]), int(root["duration-moderate-1"]))
        self.assertLess(int(root["exit-modal"]), int(root["duration-moderate-2"]))
        self.assertLess(int(root["exit-drawer"]), int(root["duration-slow"]))

    def test_toast_centering_does_not_fight_its_animation(self):
        self.assertRegex(STYLE, r"\.toast \{[^}]*translate: -50% 0;")
        self.assertNotRegex(STYLE, r"\.toast \{[^}]*transform:")

    def test_select_picker_animates_open_with_starting_style(self):
        self.assertIn("@starting-style", MOTION)
        self.assertIn("select:open::picker(select)", MOTION)
        self.assertIn("display var(--motion-exit-popover) allow-discrete", MOTION)

    def test_busy_submit_buttons_show_spinner(self):
        submits = re.findall(r'<button type="submit"[^>]*>.*?</button>', APP, re.S)
        self.assertGreaterEqual(len(submits), 10)
        for button in submits:
            self.assertIn("is-busy", button)
            self.assertIn("button-label", button)
        self.assertIn(".button.is-busy::before", MOTION)

    def test_press_keeps_the_button_hit_area(self):
        self.assertIn(":active:not(:disabled) > :is(svg, span)", MOTION)
        self.assertNotRegex(MOTION, r":active:not\(:disabled\)\s*\{[^}]*scale")


class NavIconMotionTest(unittest.TestCase):
    NAV_ICON = (RENDERER / "components" / "NavIcon.vue").read_text(encoding="utf-8")

    def test_every_main_nav_entry_uses_a_two_state_icon(self):
        nav = (RENDERER / "components" / "SidebarNav.vue").read_text(encoding="utf-8")
        self.assertIn("<SidebarNav ", APP)
        self.assertIn('v-for="(page, index) in order" :key="page"', nav)
        self.assertIn('''<NavIcon class="nav-icon" :name="page === 'templates' ? 'library' : page" />''', nav)
        # Drafts keep their icon for the library empty state.
        names = ("home", "projects", "pending", "calendar", "library", "customers", "removed", "drafts")
        for name in names:
            with self.subTest(icon=name):
                self.assertIn(f"'{name}'", self.NAV_ICON)
        self.assertNotIn("<UiIcon", nav.split("</nav>", 1)[0])
        self.assertEqual(self.NAV_ICON.count('class="nav-fill"'), len(names))

    def test_open_state_is_keyed_on_current_page(self):
        for part in ("nav-fill", "nav-inbox-letter", "nav-cube-flap-left", "nav-cube-flap-right", "nav-clock-minute", "nav-calendar-check", "nav-library-line", "nav-library-pen"):
            with self.subTest(part=part):
                self.assertIn(f'class="{part}"', self.NAV_ICON)
                self.assertRegex(MOTION, rf'\.nav button\[aria-current="page"\][^{{]*\.{part}')

    def test_cube_flaps_morph_between_paths_with_matching_commands(self):
        for side in ("left", "right"):
            paths = re.findall(rf'\.nav-cube-flap-{side} \{{ d: path\("([^"]+)"\); \}}', MOTION)
            self.assertEqual(len(paths), 2, side)
            self.assertEqual(re.findall(r"[A-Za-z]", paths[0]), re.findall(r"[A-Za-z]", paths[1]))

    def test_opening_is_slower_than_closing_and_clock_never_rewinds(self):
        self.assertRegex(MOTION, r'\.nav button\[aria-current="page"\] \.nav-icon :is\([^)]*\) \{\s*transition-duration: var\(--motion-duration-moderate-2\);\s*transition-timing-function: var\(--motion-ease-enter\);')
        idle = MOTION.split(".nav-icon :is(", 1)[1].split(")", 1)[0]
        self.assertNotIn("nav-clock-minute", idle)
        self.assertIn("animation: wp-clock-sweep var(--motion-duration-slow) var(--motion-ease-standard)", MOTION)
        self.assertRegex(MOTION, r"@keyframes wp-clock-sweep\s*\{\s*from\s*\{\s*transform: rotate\(0deg\);\s*\}\s*to\s*\{\s*transform: rotate\(360deg\);")

    def test_reduced_motion_keeps_only_color_and_fill_fades(self):
        self.assertIn(':root[data-motion="reduce"] .nav-icon * { transition-property: opacity, color !important; }', MOTION)


class PageAndDataMotionTest(unittest.TestCase):
    def module(self):
        return (RENDERER / "motion.ts").read_text(encoding="utf-8")

    def test_pointer_pages_animate_and_keyboard_pages_do_not(self):
        module = self.module()
        self.assertIn("dataset.motionInput = value", module)
        self.assertIn("if (!pointerMotion()) return", APP)
        self.assertIn("querySelector(':scope > .page-section')?.animate", APP)
        self.assertNotIn("startViewTransition", APP + module)
        self.assertIn("--motion-enter-page: 200ms;", ROOT)

    def test_sidebar_uses_one_linear_slide(self):
        self.assertIn("transition: --sidebar-fold var(--motion-duration-slow) linear", MOTION)
        self.assertIn("sidebarCollapsed || drawerOpen || Boolean(modal)", APP)
        self.assertNotIn("view-transition-name", MOTION)

    def test_selection_marks_slide_and_keyboard_jumps(self):
        tabs = (RENDERER / "components" / "ViewTabs.vue").read_text(encoding="utf-8")
        self.assertRegex(tabs, r'v-slide-indicator[^>]*:aria-label="label"')
        self.assertRegex(APP, r'<ViewTabs[^>]*label="文件库视图"')
        for label in ("项目完成状态", "设置分类", "界面动效"):
            self.assertRegex(APP, rf'v-slide-indicator[^>]*aria-label="{label}"')
        self.assertIn("clip-path: inset(0 calc(100% - var(--indicator-end)) 0 var(--indicator-x))", MOTION)
        self.assertIn(':root[data-motion-input="keyboard"] :is(.status-tabs, .segmented)[data-indicator="ready"]::after { transition: none; }', MOTION)

    def test_progress_width_and_numbers_follow_changes(self):
        number = (RENDERER / "components" / "MotionNumber.vue").read_text(encoding="utf-8")
        self.assertIn("transition: width var(--motion-duration-data)", MOTION)
        sidebar = (RENDERER / "components" / "SidebarNav.vue").read_text(encoding="utf-8")
        for kind in ("pending", "drafts"):
            self.assertIn(f'<MotionNumber :value="counts.{kind}" mode="roll"', sidebar)
        self.assertIn('<MotionNumber :value="summary.percent"', APP)
        self.assertIn("requestAnimationFrame(tick)", number)
        self.assertIn("const shown = ref(props.value)", number)

    def test_lists_enter_in_sequence_and_rows_flip(self):
        self.assertIn("sibling-index()", MOTION)
        self.assertIn('v-fade-on-change="pendingListKey"', APP)
        self.assertIn("highlightAddedRows(", APP)
        self.assertIn("flipRows(", APP)
        self.assertIn("--motion-highlight: 1200ms;", ROOT)
        self.assertEqual(MOTION.count("--motion-highlight: 120ms;"), 2)
        self.assertNotRegex(MOTION, r"\.(?:project-card|event-card):hover\s*\{[^}]*transform")
        self.assertIn(".project-card:hover, .home-project:hover { box-shadow: var(--workspace-card-shadow-hover); }", MOTION)
        self.assertIn(".event-card { transition: background-color", MOTION)
        self.assertNotRegex(MOTION, r"\.event-card:hover\s*\{[^}]*box-shadow")

    def test_feedback_copy_news_and_blocked_close(self):
        checklist = (RENDERER / "components" / "ItemChecklist.vue").read_text(encoding="utf-8")
        check = (RENDERER / "components" / "DoneCheck.vue").read_text(encoding="utf-8")
        self.assertIn("details::details-content", MOTION)
        self.assertIn('class="icon-swap"', APP)
        self.assertIn("nudge(modalCard.value)", APP)
        self.assertIn("nudge(modal.value ? modalCard.value : drawerCard.value)", APP)
        self.assertIn('class="editing-dot"', checklist)
        self.assertIn(':root:not([data-motion]) .editing-dot { animation: none; }', MOTION)
        self.assertIn(':root[data-motion="reduce"] .editing-dot { animation: none; }', MOTION)
        removal = APP.split("async function removeEntry(", 1)[1].split("async function keepFocus", 1)[0]
        self.assertIn("kind === 'item' ? '.document-list' : 'main.view'", removal)
        self.assertIn("flipRows(target, () => run(operation, feedback))", removal)
        self.assertIn("flipRows(document.querySelector<HTMLElement>('.removed-list')", removal)
        self.assertIn("scrollableAncestors", self.module())
        self.assertIn("highlightAddedRows(container, () => run(() => window.workpack.saveDocumentTask", APP)
        for component, key in [("RemovedRecords", "record.id"), ("DraftInbox", "row.session.id"), ("OutputLibraryPanel", "row.id")]:
            source = (RENDERER / "components" / f"{component}.vue").read_text(encoding="utf-8")
            self.assertIn(f':data-flip-key="{key}"', source)
            self.assertIn("v-fade-on-change", source)
        self.assertIn('class="done-check"', check)
        self.assertIn('aria-label="界面动效"', APP)
        self.assertIn("localStorage.getItem(preferenceKey)", self.module())
        self.assertIn("root.dataset.motionLock !== undefined", self.module())


if __name__ == "__main__":
    unittest.main()
