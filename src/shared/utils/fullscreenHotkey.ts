export interface FullscreenTarget {
  requestFullscreen?: () => Promise<void>;
}

export interface FullscreenDocument {
  fullscreenElement: Element | null;
  exitFullscreen?: () => Promise<void>;
}

export function isEditableElement(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  const el = node as { tagName?: unknown; isContentEditable?: unknown };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

export function isEditableEventTarget(event: Pick<KeyboardEvent, 'target'> & { composedPath?: () => EventTarget[] }): boolean {
  if (isEditableElement(event.target)) return true;
  if (typeof event.composedPath === 'function') {
    for (const node of event.composedPath()) {
      if (isEditableElement(node)) return true;
    }
  }
  return false;
}

export function toggleFullscreenFromGesture(
  target: FullscreenTarget | null | undefined,
  doc: FullscreenDocument,
): void {
  try {
    if (doc.fullscreenElement) {
      void doc.exitFullscreen?.()?.catch?.(() => undefined);
    } else if (target) {
      void target.requestFullscreen?.()?.catch?.(() => undefined);
    }
  } catch {
    /* Ignore synchronous fullscreen errors. */
  }
}
