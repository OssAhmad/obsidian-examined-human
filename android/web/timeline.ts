/** The slim hour column both timelines share: two-digit hours ("07"), midnight left unlabeled at the top edge. */
export function slimHours(root: ParentNode): void {
  root.querySelectorAll('.examined-human-hour-label').forEach((label, hour) => {
    label.textContent = hour ? String(hour).padStart(2, '0') : '';
  });
}
