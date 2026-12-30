import * as electron from "./electron";
import { withWebVersions } from "./electron-core";
import { forgetSavedAtStart } from "./forget-core";

forgetSavedAtStart(localStorage);

// The app page. The app reads these globals while its modules load, so it is imported after them.
const environment = { platform: "web", env: {} };
Object.assign(globalThis, {
  __CHIMAERA_PROCESS__: environment,
  process: environment,
  electron: withWebVersions(electron),
});

// The tooltip library adds its styles from script, which the page's security policy refuses.
// They come from its style sheet instead (app.tsx). Its own switch misses the base styles.
window.addEventListener("react-tooltip-inject-styles", (event) =>
  event.stopImmediatePropagation()
);

void import("./app");
