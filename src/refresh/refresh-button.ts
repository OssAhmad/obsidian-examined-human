export interface RefreshButtonOptions {
  iconOnly?: boolean;
  onError?: (error: unknown) => void;
}

export function bindRefreshButton(
  button: HTMLButtonElement,
  onRefresh: () => Promise<void> | void,
  options?: RefreshButtonOptions,
): HTMLButtonElement {
  button.type = 'button';
  if (!options?.iconOnly) button.addClass('examined-human-toolbar-button');
  let running = false;
  let touchStart: { id: number; x: number; y: number } | null = null;
  let lastTouchActivation = 0;

  const trigger = () => {
    if (running || button.disabled) return;
    running = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (options?.iconOnly) button.addClass('is-refreshing');
    else button.setText('Refreshing…');
    let pending: Promise<void> | void;
    let handled = false;
    try {
      pending = onRefresh();
    } catch (error: unknown) {
      handled = true;
      options?.onError?.(error);
      pending = Promise.resolve();
    }
    void Promise.resolve(pending)
      .catch((error: unknown) => {
        if (!handled) options?.onError?.(error);
      })
      .finally(() => {
        running = false;
        if (button.isConnected) {
          button.disabled = false;
          button.removeAttribute('aria-busy');
          if (options?.iconOnly) button.removeClass('is-refreshing');
          else button.setText('Refresh');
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
