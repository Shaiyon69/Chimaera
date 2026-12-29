import {
  GearIcon,
  DownloadIcon,
  BookIcon,
  HomeIcon,
  PackageIcon,
  PeopleIcon,
} from "@primer/octicons-react";

import { isWebsite } from "@renderer/device";

// Each page has its own icon colour (palette blues, gold, teal, slate, soft pink and error red;
// no green, orange or purple). Labels sit in tooltips, so colour only helps scanning.
const appRoutes = [
  {
    path: "/",
    tint: "#adc6ff",
    nameKey: "home",
    render: () => <HomeIcon />,
  },
  {
    path: "/library",
    tint: "#4fd1b0",
    nameKey: "library",
    render: () => <BookIcon />,
  },
  {
    path: "/downloads",
    tint: "#7fa7e0",
    nameKey: "downloads",
    render: () => <DownloadIcon />,
  },
  {
    path: "/mods",
    tint: "#9fb3cf",
    nameKey: "mods",
    render: () => <PackageIcon />,
  },
  {
    path: "/friends",
    tint: "#f2a7c3",
    nameKey: "friends",
    render: () => <PeopleIcon />,
    requiresAuth: false,
  },
];

/** The website has Friends, and Settings, which the apps open from their header. */
export const routes: typeof appRoutes = isWebsite
  ? [
      ...appRoutes.filter(({ path }) => path === "/friends"),
      {
        path: "/settings",
        tint: "#9fb3cf",
        nameKey: "settings",
        render: () => <GearIcon />,
      },
    ]
  : appRoutes;
