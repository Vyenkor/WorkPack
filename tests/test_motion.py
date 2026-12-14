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
        self.assertEqual(APP.count(":class=\"{ 'is-busy': busy }\""), 4)
        self.assertIn(".button.is-busy::before", MOTION)

    def test_buttons_scale_on_press(self):
        self.assertRegex(MOTION, r"\.button[^{]*:active:not\(:disabled\) \{ transform: scale\(var\(--motion-scale-press\)\); \}")


class NavIconMotionTest(unittest.TestCase):
    NAV_ICON = (RENDERER / "components" / "NavIcon.vue").read_text(encoding="utf-8")

    def test_every_main_nav_entry_uses_a_two_state_icon(self):
        nav = APP.split('<nav class="nav" aria-label="主导航">', 1)[1].split("</nav>", 1)[0]
        for name in ("home", "projects", "pending", "library"):
            with self.subTest(icon=name):
                self.assertIn(f'<NavIcon class="nav-icon" name="{name}" />', nav)
        self.assertNotIn("<UiIcon", nav)
        self.assertEqual(self.NAV_ICON.count('class="nav-fill"'), 4)

    def test_open_state_is_keyed_on_current_page(self):
        for part in ("nav-fill", "nav-inbox-letter", "nav-cube-flap-left", "nav-cube-flap-right", "nav-clock-minute", "nav-library-line", "nav-library-pen"):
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

    def test_reduced_motion_keeps_only_color_and_fill_fades(self):
        self.assertIn(':root[data-motion="reduce"] .nav-icon * { transition-property: opacity, color !important; }', MOTION)


class PageAndDataMotionTest(unittest.TestCase):
    def module(self):
        return (RENDERER / "motion.ts").read_text(encoding="utf-8")

    def test_pointer_pages_animate_and_keyboard_pages_do_not(self):
        module = self.module()
        self.assertIn("types: [`wp-${kind}`]", module)
        self.assertIn("!pointerMotion() || !document.startViewTransition", module)
        self.assertIn("dataset.motionInput = value", module)
        self.assertIn(':root[data-motion-input="keyboard"]', MOTION)
        self.assertIn("types: ['wp-page']", APP)
        self.assertNotIn("holdLeavingPage", APP)
        self.assertIn(".view { view-transition-name: wp-page; }", MOTION)
        self.assertIn("::view-transition-group(wp-page) { animation: none; }", MOTION)
        self.assertIn("mix-blend-mode: plus-lighter", MOTION)
        self.assertNotIn("wp-project-title", MOTION)
        self.assertIn("--motion-exit-page: 200ms;", ROOT)
        self.assertIn("--motion-enter-page: 200ms;", ROOT)

    def test_sidebar_collapse_morphs_the_shell(self):
        self.assertIn("withViewTransition('sidebar'", APP)
        self.assertIn("view-transition-name: wp-sidebar", MOTION)
        self.assertIn("view-transition-name: wp-emblem", MOTION)

    def test_selection_marks_slide_and_keyboard_jumps(self):
        self.assertGreaterEqual(APP.count("v-slide-indicator"), 6)
        self.assertIn("translateX(var(--indicator-x, 0)) scaleX(var(--indicator-scale, 0))", MOTION)
        self.assertIn(':root[data-motion-input="keyboard"] :is(.status-tabs, .segmented)[data-indicator="ready"]::after { transition: none; }', MOTION)

    def test_progress_width_and_numbers_follow_changes(self):
        number = (RENDERER / "components" / "MotionNumber.vue").read_text(encoding="utf-8")
        self.assertIn("transition: width var(--motion-duration-data)", MOTION)
        self.assertIn('mode="roll"', APP)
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
        self.assertIn(".project-card:hover, .event-card:hover { box-shadow: var(--workspace-card-shadow-hover); }", MOTION)

    def test_feedback_copy_news_and_blocked_close(self):
        checklist = (RENDERER / "components" / "ItemChecklist.vue").read_text(encoding="utf-8")
        check = (RENDERER / "components" / "DoneCheck.vue").read_text(encoding="utf-8")
        self.assertIn(".news-release::details-content", MOTION)
        self.assertIn('class="icon-swap"', APP)
        self.assertIn("nudge(modalCard.value)", APP)
        self.assertIn("nudge(modal.value ? modalCard.value : drawerCard.value)", APP)
        self.assertIn('class="editing-dot"', checklist)
        self.assertIn(':root:not([data-motion]) .editing-dot { animation: none; }', MOTION)
        self.assertIn(':root[data-motion="reduce"] .editing-dot { animation: none; }', MOTION)
        self.assertIn("flipRows(document.querySelector<HTMLElement>('.document-list')", APP)
        self.assertIn("scrollableAncestors", self.module())
        self.assertEqual(APP.count(", modalOrigin)"), 2)
        self.assertIn("::view-transition-old(wp-emblem)", MOTION)
        self.assertIn("object-fit: none; object-position: left center;", MOTION)
        self.assertIn('class="done-check"', check)
        self.assertNotIn("translate(", MOTION.split("Page switches", 1)[1].split("Sidebar collapse", 1)[0])
        self.assertIn('aria-label="界面动效"', APP)
        self.assertIn("localStorage.getItem(preferenceKey)", self.module())
        self.assertIn("root.dataset.motionLock !== undefined", self.module())


if __name__ == "__main__":
    unittest.main()
