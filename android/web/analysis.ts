// Charts for Custom dashboards, built as their own file and loaded only when a dashboard is first shown:
// chart.js and cytoscape are large, and most visits never need them.
import { renderAnalysis } from '../../src/analytics/render.ts';

(window as unknown as { ehAnalysisRenderer: { renderAnalysis: typeof renderAnalysis } }).ehAnalysisRenderer = { renderAnalysis };
