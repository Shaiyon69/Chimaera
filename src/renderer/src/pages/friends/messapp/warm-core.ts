/** Long enough that a pointer crossing a list asks for nothing. */
const HOVER_MS = 60;
/** How long a page fetched ahead may still be shown; the load after it catches up. */
const FRESH_MS = 10_000;

/** Loads what the pointer rests on, so a click finds it on the way or here. Holds one page. */
export const createWarmer = <T>(load: (id: string) => Promise<T>) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held: { id: string; at: number; page: Promise<T> } | null = null;
  const holds = (id: string) =>
    held?.id === id && Date.now() - held.at < FRESH_MS;

  const cancel = () => clearTimeout(timer);
  return {
    cancel,
    warm: (id: string) => {
      cancel();
      timer = setTimeout(() => {
        if (holds(id)) return;
        const page = load(id);
        // Whoever takes the page handles its failure; nobody may.
        page.catch(() => {});
        held = { id, at: Date.now(), page };
      }, HOVER_MS);
    },
    /** The page fetched ahead, once; a failed or missing one is loaded now. */
    take: (id: string): Promise<T> => {
      cancel();
      const page = holds(id) ? held?.page : undefined;
      held = null;
      return page ? page.catch(() => load(id)) : load(id);
    },
  };
};
