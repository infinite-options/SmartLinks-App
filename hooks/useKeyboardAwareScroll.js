import { useCallback, useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, Platform } from "react-native";

/** How far the keyboard overlaps the window. Zero when the window already resized above it. */
function keyboardOverlap(event) {
  const screenY = event?.endCoordinates?.screenY;
  const height = event?.endCoordinates?.height || 0;
  const windowHeight = Dimensions.get("window").height;
  // screenY is the top of the keyboard. When the window already resized, it sits at the bottom and overlap is 0.
  if (typeof screenY === "number" && screenY > 0) {
    return Math.max(0, windowHeight - screenY);
  }
  return height;
}

function webNode(target) {
  if (!target) return null;
  if (target.nodeType === 1) return target;
  if (target._nativeNode?.nodeType === 1) return target._nativeNode;
  return null;
}

/**
 * Keeps the focused input visible while the software keyboard is open.
 * Add `keyboardInset` to the ScrollView's bottom padding and call `onInputFocus` from each field.
 */
export function useKeyboardAwareScroll() {
  const scrollRef = useRef(null);
  const focusedRef = useRef(null);
  const keyboardOverlapRef = useRef(0);
  const scrollYRef = useRef(0);
  const scrollTimerRef = useRef(null);
  const [keyboardInset, setKeyboardInset] = useState(0);

  const scrollFocusedIntoView = useCallback(() => {
    const scroll = scrollRef.current;
    const focused = focusedRef.current?.current ?? focusedRef.current;
    if (!scroll || !focused) return;

    if (Platform.OS === "web") {
      webNode(focused)?.scrollIntoView?.({ behavior: "smooth", block: "center", inline: "nearest" });
      return;
    }

    if (typeof focused.measureInWindow !== "function") {
      scroll.scrollToEnd?.({ animated: true });
      return;
    }

    focused.measureInWindow((_x, y, _width, height) => {
      const overlap = keyboardOverlapRef.current || 0;
      const keyboardTop = Dimensions.get("window").height - overlap;
      const gap = overlap > 0 ? 72 : 12;
      const coveredBy = y + height + gap - keyboardTop;
      if (coveredBy <= 0) return;
      scroll.scrollTo({ y: Math.max(0, scrollYRef.current + coveredBy), animated: true });
    });
  }, []);

  const scheduleScroll = useCallback(
    (delay) => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(scrollFocusedIntoView, delay);
    },
    [scrollFocusedIntoView],
  );

  useEffect(() => {
    if (Platform.OS === "web") {
      if (typeof window === "undefined" || !window.visualViewport) return undefined;
      const update = () => {
        const vv = window.visualViewport;
        const rawOverlap = Math.max(0, Math.round(window.innerHeight - vv.height - (vv.offsetTop || 0)));
        // Ignore the mobile browser chrome; a real keyboard is much taller.
        const overlap = rawOverlap > 140 ? rawOverlap : 0;
        if (keyboardOverlapRef.current === overlap) return;
        keyboardOverlapRef.current = overlap;
        // Extra room so the field can sit fully above the keyboard, not flush with it.
        setKeyboardInset(overlap > 0 ? overlap + 80 : 0);
        if (overlap > 0) scheduleScroll(50);
      };
      update();
      window.visualViewport.addEventListener("resize", update);
      return () => {
        if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
        window.visualViewport.removeEventListener("resize", update);
      };
    }

    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const onShow = (event) => {
      const overlap = keyboardOverlap(event);
      keyboardOverlapRef.current = overlap;
      // Extra room so the field can sit fully above the keyboard, not flush with it.
      setKeyboardInset(overlap > 0 ? overlap + 80 : 0);
      // Wait until the extra bottom padding is laid out so the field can move above the keyboard.
      scheduleScroll(180);
    };
    const onHide = () => {
      keyboardOverlapRef.current = 0;
      setKeyboardInset(0);
    };
    const showSub = Keyboard.addListener(showEvent, onShow);
    const hideSub = Keyboard.addListener(hideEvent, onHide);
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      showSub.remove();
      hideSub.remove();
    };
  }, [scheduleScroll]);

  const onScroll = useCallback((event) => {
    scrollYRef.current = event.nativeEvent.contentOffset?.y || 0;
  }, []);

  const onInputFocus = useCallback(
    (inputRef, event) => {
      focusedRef.current = inputRef;
      if (Platform.OS === "web") {
        event?.target?.scrollIntoView?.({ behavior: "smooth", block: "center", inline: "nearest" });
      }
      scheduleScroll(50);
    },
    [scheduleScroll],
  );

  return { scrollRef, keyboardInset, onScroll, onInputFocus };
}
