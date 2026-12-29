/**
 * Input-mode detection. Pure helper is exported separately so the rule is
 * easy to test without a DOM.
 */
export function detectTouchInput(
  pointerCoarse: boolean,
  hoverNone: boolean,
  maxTouchPoints: number
): boolean {
  return pointerCoarse || (hoverNone && maxTouchPoints > 0);
}

export function isTouchInputDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const pointerCoarse = typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  const hoverNone = typeof window.matchMedia === 'function'
    ? window.matchMedia('(hover: none)').matches
    : false;
  const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0;
  return detectTouchInput(pointerCoarse, hoverNone, maxTouchPoints);
}
