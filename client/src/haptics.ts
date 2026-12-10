// Haptic feedback for the web. Android/Chrome gets real vibration patterns. iOS Safari has no
// vibrate API, but since iOS 18 toggling an <input type="checkbox" switch> through its label plays
// the system switch haptic, so we keep one hidden switch around and click it. Must be called from
// inside a user event handler or browsers ignore it: on iOS only the synchronous tap plays, the
// success/error calls from async mutation callbacks are Android-only. See docs/research-redesign.md.

type Haptic = 'tap' | 'success' | 'warn' | 'error';

const patterns: Record<Haptic, number | number[]> = {
  tap: 8,
  success: [12, 50, 18],
  warn: [24, 70, 24],
  error: [30, 45, 30, 45, 30],
};

const reducedMotion = typeof window !== 'undefined'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

let iosSwitch: HTMLLabelElement | null = null;

function iosTap() {
  if (!iosSwitch) {
    iosSwitch = document.createElement('label');
    iosSwitch.ariaHidden = 'true';
    iosSwitch.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    iosSwitch.append(input);
  }
  // A modal <dialog> makes everything outside it inert, so the switch has to live in the open one.
  const host = document.querySelector('dialog[open]') ?? document.body;
  if (iosSwitch.parentNode !== host) host.append(iosSwitch);
  iosSwitch.click();
}

export function haptic(kind: Haptic = 'tap') {
  if (reducedMotion?.matches) return;
  if (typeof navigator.vibrate === 'function') navigator.vibrate(patterns[kind]);
  else if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) iosTap();
}
