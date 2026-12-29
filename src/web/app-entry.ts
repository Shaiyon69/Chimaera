// The app page. The app reads these globals while its modules load, so it is imported after them.
const environment = {
  platform: "web",
  env: {
    // The tooltip library adds its styles from script, which the page's security policy refuses.
    // They come from its style sheet instead (app.tsx).
    REACT_TOOLTIP_DISABLE_CORE_STYLES: "1",
    REACT_TOOLTIP_DISABLE_BASE_STYLES: "1",
  },
};
Object.assign(globalThis, {
  __CHIMAERA_PROCESS__: environment,
  process: environment,
});

void import("./app");

export {};
