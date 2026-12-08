/**
 * Captures the Home logo's window frame so Login/Sign Up can start the fly-in
 * from the exact same on-screen position.
 *
 * The fly-in is one-shot and only armed when leaving Home. Switching between
 * Login and Sign Up (logo already in the corner) must not replay it.
 */
let homeLogoFrame = null;
let authLogoFlightPending = false;

export function setHomeLogoFrame(frame) {
  if (!frame || typeof frame.x !== "number" || typeof frame.y !== "number") return;
  homeLogoFrame = {
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
  };
}

export function getHomeLogoFrame() {
  return homeLogoFrame;
}

/** Call right before navigating Home → Login / Sign Up. */
export function armAuthLogoFlight() {
  authLogoFlightPending = true;
}

/** Returns true once for the next focused auth screen, then clears. */
export function consumeAuthLogoFlight() {
  if (!authLogoFlightPending) return false;
  authLogoFlightPending = false;
  return true;
}

function frameFromDomNode(node) {
  const el = node?.nodeType === 1 ? node : node?._nativeNode || node;
  if (!el || typeof el.getBoundingClientRect !== "function") return null;
  const rect = el.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return null;
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

export function measureLogoInWindow(ref, onMeasured) {
  const node = ref?.current;
  if (!node) {
    onMeasured?.(null);
    return;
  }

  const finish = (frame) => {
    if (frame) setHomeLogoFrame(frame);
    onMeasured?.(frame || null);
  };

  if (typeof node.measureInWindow === "function") {
    node.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        finish({ x, y, width, height });
        return;
      }
      finish(frameFromDomNode(node));
    });
    return;
  }

  finish(frameFromDomNode(node));
}
