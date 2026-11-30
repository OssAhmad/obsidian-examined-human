# EH 1.0 — visual design and humane engagement review

Reviewed 30 November 2026 in the WaxVault desktop light theme, against native dashboard styles and the shared Daily report. This is a design backlog, not a 0.9.9 overhaul.

## Product principle

Make examining one's own life inviting and rewarding. Visual feedback should affirm the user's chosen intentions, not maximize time spent in EH. Borrow the craft (clear feedback, friendly shapes, memorable color, progress clarity) from consumer learning tools, not feeds, guilt, compulsive streak mechanics, or attention harvesting. Keep local-first and accessible themes. Do not copy another product's proprietary interface.

## Observations

- Different font contexts are visible: native UI controls at 13–15 px, note-theme report panels around 16 px. Establish an intentional theme-inheriting typography scale for dashboard headers, headings, values, explanatory text and rows; avoid forcing an external typeface or breaking Persian/other scripts.
- The light theme uses many similarly colored surfaces, 5–7 px radii, repeated borders and equal-weight cards. Improve hierarchy with slightly more generous spacing/shape and fewer redundant outlines; preserve semantic warning colors. Test light, dark and community themes rather than tuning exclusively for Wax.
- Daily Assessment's import readiness is valuable, but many small controls and status panels compete for attention. Evaluate a clearer primary action, calm summary, progressive disclosure, and consistent alignment across reports; preserve strict import and source-row safety.
- Milestone callouts previously all pointed down and directory cards squeezed long values horizontally. Fixed in the 0.9.9 pre-release pass; performance still EH-0158.
- Show success or failure near the action without moving the reader. Staged rows now update the matching draft report without global reload; build on this for other capture flows.

## Proposed 1.0 work

1. **Shared visual language:** small token/component layer using Obsidian CSS variables for font roles, surfaces, semantic colors, radius, spacing, and focus/hover states. Improve numerical readouts and consistent rhythm. Theme-native defaults, accessible custom overrides.
2. **Focused daily/weekly overview:** prototype friendly, concise hierarchy for user-selected commitments and relevant observations, with progressive disclosure. Preserve programmable sidebar and embedded reports; no social feed or fabricated progress.
3. **Meaningful micro-interactions:** lightweight acknowledgment of successful staging or achievement. Keep drafts distinct from imported facts, text as well as color, and reduced-motion support. No sounds, guilt, reminders, telemetry or nagging by default.
4. **Responsive usability:** real desktop/phone widths, touch targets, keyboard focus, text scaling, contrast, full long labels, scroll behavior and RTL; measure time to capture/review and comprehension rather than time spent in the plugin. Pair with EH-0158 and contextual capture EH-0124/0159.

Start with one Daily and Engagement report, make before/after light/dark and mobile prototypes, ask the owner to choose a direction, then apply to other shared components. Do not rebuild all dashboards before validating the visual system.

## Design research

- [Duolingo: Core tabs redesign](https://blog.duolingo.com/core-tabs-redesign/) — iterative visual hierarchy and playful progress feedback, tested on real-device prototypes.
- [Duolingo: Building character](https://blog.duolingo.com/building-character/) — consistent design language gives interactions personality.
- [Apple: Design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles) — prioritize users' interests, familiarity, feedback and delight.
- [Apple: Feedback](https://developer.apple.com/design/human-interface-guidelines/feedback) and [Motion](https://developer.apple.com/design/human-interface-guidelines/motion) — contextual, proportionate feedback and purposeful optional motion.
- [Obsidian: About styling](https://docs.obsidian.md/Reference/CSS%20variables/About%20styling) — inherit CSS variables to remain compatible with community themes.
