import { useEffect, useState } from "react";
import { useTapTrigger } from "@renderer/components/dropdown-menu/tap-trigger";

export function useCloseOnLibraryScroll() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    const scrollElement = document.querySelector(".library__games-scroll");
    if (!scrollElement) return;

    const close = () => setOpen(false);
    scrollElement.addEventListener("wheel", close, { passive: true });
    scrollElement.addEventListener("scroll", close, { passive: true });

    return () => {
      scrollElement.removeEventListener("wheel", close);
      scrollElement.removeEventListener("scroll", close);
    };
  }, [open]);

  const tapTrigger = useTapTrigger(open, setOpen);

  return [open, setOpen, tapTrigger] as const;
}
