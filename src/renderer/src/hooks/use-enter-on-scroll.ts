import { useEffect, type RefObject } from "react";

const STEP_MS = 30;
const MAX_STEPS = 18;

/**
 * Plays the `enter-on-scroll` SCSS entrance on each match the first time it is on screen.
 * Virtualized items need a `data-enter-key`, so one that scrolls back in does not replay.
 */
export function useEnterOnScroll(
  containerRef: RefObject<HTMLElement>,
  selector: string
) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const seen = new Set<string>();

    const visibility = new IntersectionObserver((entries) => {
      entries
        .filter((entry) => entry.isIntersecting)
        .forEach(({ target }, index) => {
          const element = target as HTMLElement;
          const { enterKey } = element.dataset;
          if (enterKey) seen.add(enterKey);

          element.style.setProperty(
            "--enter-delay",
            `${Math.min(index, MAX_STEPS) * STEP_MS}ms`
          );
          element.dataset.entered = "";
          visibility.unobserve(element);
        });
    });

    const watchNew = () => {
      container
        .querySelectorAll<HTMLElement>(`${selector}:not([data-entered])`)
        .forEach((element) => {
          const { enterKey } = element.dataset;
          if (enterKey && seen.has(enterKey)) element.dataset.entered = "seen";
          else visibility.observe(element);
        });
    };

    watchNew();
    const additions = new MutationObserver(watchNew);
    additions.observe(container, { childList: true, subtree: true });

    return () => {
      additions.disconnect();
      visibility.disconnect();
    };
  }, [containerRef, selector]);
}
