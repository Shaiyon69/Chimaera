import { type RefObject, useEffect, useRef } from "react";

import { isAndroidApp } from "@renderer/device";
import { KEYBOARD_NAME } from "./messapp/file-kinds-core";

/**
 * GIFs and stickers from the phone's keyboard (KeyboardImages.kt), while `inputRef` has the focus.
 * Null when the picture could not be read.
 */
export function useKeyboardImages(
  inputRef: RefObject<HTMLTextAreaElement>,
  onImage: (file: File | null) => void
) {
  const onImageRef = useRef(onImage);
  onImageRef.current = onImage;

  useEffect(() => {
    if (!isAndroidApp) return;
    const onEvent = (event: Event) => {
      if (document.activeElement !== inputRef.current) return;
      const { type, data } = (event as CustomEvent).detail;
      if (!data) {
        onImageRef.current(null);
        return;
      }
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const name = `${KEYBOARD_NAME}.${type.slice("image/".length)}`;
      onImageRef.current(new File([bytes], name, { type }));
    };
    window.addEventListener("keyboard-image", onEvent);
    return () => window.removeEventListener("keyboard-image", onEvent);
  }, [inputRef]);
}
