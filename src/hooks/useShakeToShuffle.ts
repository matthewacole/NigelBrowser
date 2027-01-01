import { useEffect, useRef } from 'react';

interface MotionPermissionEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

/**
 * Request motion-sensor access. Must be called from a user gesture on iOS.
 * Resolves true when the device has a usable motion sensor/permission.
 */
export async function requestMotionPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return false;
  const ctor = (window as unknown as { DeviceMotionEvent?: MotionPermissionEvent }).DeviceMotionEvent;
  if (!ctor) return false;
  if (typeof ctor.requestPermission !== 'function') return true;
  try {
    return (await ctor.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

interface ShakeOptions {
  enabled: boolean;
  active: boolean;
  onShuffle: () => void;
}

const SHAKE_THRESHOLD = 13;
const SHAKE_COOLDOWN_MS = 900;

/**
 * Detect a deliberate shake via DeviceMotionEvent and call `onShuffle`.
 * Only listens while the game is interactive and the feature is enabled.
 */
export function useShakeToShuffle({ enabled, active, onShuffle }: ShakeOptions): void {
  const onShuffleRef = useRef(onShuffle);
  onShuffleRef.current = onShuffle;
  const lastShakeRef = useRef(0);

  useEffect(() => {
    if (!enabled || !active) return;
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return;

    const ctor = (window as unknown as { DeviceMotionEvent?: MotionPermissionEvent }).DeviceMotionEvent;
    const needsPermission = !!ctor && typeof ctor.requestPermission === 'function';
    let permitted = !needsPermission;
    let disposed = false;

    const onMotion = (event: DeviceMotionEvent) => {
      if (!permitted) return;
      const linear = event.acceleration;
      const withGravity = event.accelerationIncludingGravity;
      let magnitude = 0;
      if (linear && (linear.x != null || linear.y != null || linear.z != null)) {
        magnitude = Math.hypot(linear.x ?? 0, linear.y ?? 0, linear.z ?? 0);
      } else if (withGravity && (withGravity.x != null || withGravity.y != null || withGravity.z != null)) {
        magnitude = Math.abs(Math.hypot(withGravity.x ?? 0, withGravity.y ?? 0, withGravity.z ?? 0) - 9.81);
      }
      if (magnitude < SHAKE_THRESHOLD) return;
      const now = performance.now();
      if (now - lastShakeRef.current < SHAKE_COOLDOWN_MS) return;
      lastShakeRef.current = now;
      onShuffleRef.current();
    };

    const removeGestureListeners = () => {
      window.removeEventListener('pointerdown', onFirstGesture, true);
      window.removeEventListener('touchend', onFirstGesture, true);
    };

    const onFirstGesture = () => {
      if (permitted || disposed) return;
      void requestMotionPermission().then(granted => {
        if (disposed) return;
        permitted = granted;
        removeGestureListeners();
      });
    };

    if (!permitted) {
      window.addEventListener('pointerdown', onFirstGesture, true);
      window.addEventListener('touchend', onFirstGesture, true);
    }
    window.addEventListener('devicemotion', onMotion);

    return () => {
      disposed = true;
      removeGestureListeners();
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [enabled, active]);
}
