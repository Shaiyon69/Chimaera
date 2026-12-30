// Shows the server's notifications while no page of this site is on screen. It saves nothing and
// has no fetch handler, so every file and message still comes from where it did without it.
// Browsers compare this file on each visit; a changed one takes over at once.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim())
);

/** The open app pages, last used first. The invite and download pages cannot open a chat. */
const appPages = async () => {
  const pages = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  return pages.filter(({ url }) => new URL(url).pathname === "/");
};

const show = async ({ title, navigate, data, ...options }) => {
  if (data.type === "call_ended") {
    const shown = await self.registration.getNotifications({
      tag: options.tag,
    });
    for (const notification of shown) notification.close();
    return;
  }
  // The server stays quiet for a page on screen, but this one may have just come back.
  if ((await appPages()).some((page) => page.visibilityState === "visible"))
    return;
  await self.registration.showNotification(title, {
    ...options,
    icon: "/icon-192.png",
    data: { ...data, navigate },
  });
};

self.addEventListener("push", (event) =>
  event.waitUntil(show(event.data.json().notification))
);

const open = async ({ navigate, ...data }) => {
  const [page] = await appPages();
  // The server always names the public address. This may be another one of the same site.
  if (!page) return self.clients.openWindow(`/${new URL(navigate).hash}`);
  page.postMessage({ opened: data });
  return page.focus();
};

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data));
});
