/** Runs `refresh` when the app comes back: Android resumes the page without a `focus` event. */
export const onReturn = (refresh: () => void) => {
  const onVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", onVisible);
  };
};
