/**
 * A multi-line text box that grows with what's typed (and shrinks again when text is deleted),
 * from minHeight up to maxHeight; past that it scrolls inside. Takes the same props as TextInput.
 *
 * Web: the browser's textarea is measured after every change. Phones: onContentSizeChange.
 */
import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Platform, TextInput } from "react-native";

export default function AutoGrowTextInput({ minHeight = 96, maxHeight = 600, style, value, onContentSizeChange, ...rest }) {
  const ref = useRef(null);
  const [height, setHeight] = useState(minHeight);

  const fitWeb = useCallback(() => {
    const el = ref.current;
    if (!el || !el.style) return;
    el.style.height = "auto"; // let it shrink before measuring
    const next = Math.min(maxHeight, Math.max(minHeight, el.scrollHeight + 2));
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight + 2 > maxHeight ? "auto" : "hidden";
  }, [minHeight, maxHeight]);

  useLayoutEffect(() => {
    if (Platform.OS === "web") fitWeb();
  }, [value, fitWeb]);

  return (
    <TextInput
      ref={ref}
      multiline
      value={value}
      textAlignVertical='top'
      scrollEnabled={Platform.OS === "web" || height >= maxHeight}
      onContentSizeChange={(e) => {
        if (Platform.OS !== "web") setHeight(Math.min(maxHeight, Math.max(minHeight, Math.ceil(e.nativeEvent.contentSize.height) + 20)));
        onContentSizeChange?.(e);
      }}
      {...rest}
      style={[style, { minHeight, maxHeight }, Platform.OS === "web" ? { resize: "none" } : { height }]}
    />
  );
}
