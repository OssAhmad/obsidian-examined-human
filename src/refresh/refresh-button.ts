export function bindRefreshButton(
  button: HTMLButtonElement,
  onRefresh: () => Promise<void> | void,
): HTMLButtonElement {
  button.type = 'button';
  button.addClass('examined-human-toolbar-button');
  let running = false;
  let touchStart: { id: number; x: number; y: number } | null = null;
  let lastTouchActivation = 0;

  const trigger = () => {
    if (running || button.disabled) return;
    running = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.setText('Refreshing…');
    void Promise.resolve(onRefresh()).finally(() => {
      running = false;
      if (button.isConnected) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.setText('Refresh');
      }
    });
  };

  button.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.pointerType === 'touch' && event.isPrimary) {
      touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
  });
  button.addEventListener('pointercancel', () => {
    touchStart = null;
  });
  button.addEventListener('pointerup', (event: PointerEvent) => {
    const start = touchStart;
    touchStart = null;
    if (!start || event.pointerType !== 'touch' || event.pointerId !== start.id) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 16) return;
    lastTouchActivation = Date.now();
    trigger();
  });
  button.addEventListener('click', () => {
    if (Date.now() - lastTouchActivation < 450) return;
    trigger();
  });

  return button;
}
