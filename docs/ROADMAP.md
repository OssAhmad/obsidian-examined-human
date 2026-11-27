# Examined Human roadmap

## 0.9.9 — planned

### Dashboard overhaul

Review all EH dashboards for consistent navigation, layout, typography, controls, date ranges, status labels, and empty and error states. Improve the information each dashboard puts first and check the experience on both desktop and mobile. Preserve strict import and reimport gates, existing data, and scroll-preserving refresh behavior.

Integrate Commitments natively across all EH dashboards. Calendar should show upcoming commitments alongside engagement appointments, with clear labels for scheduled items and logged sessions. Engagements already has an activity heatmap in the WaxVault build. Link each engagement to the commitments that use it as part of the next pass.

### Commitments

The WaxVault preview links Markdown EH Checks sections to engagements in SQLite. The sidebar shows dated checks and Commitments shows individual heatmaps, streaks, and bounded runs. Try manual checkoffs and automatic rules for session time, session count, spending, and logged medication intakes. One-time appointments remain engagement records created through Daily Form Admin Events.

### Retire Weekly Planning

The preview replaces the Weekly Form grid with expected time per engagement. Weekly Assessment and inline reports can read historical weekly direction and targets. Calendar displays future timed appointments.

### Next review

Test the linking and rule-update workflow in WaxVault before expanding the rule grammar or inline report types.
