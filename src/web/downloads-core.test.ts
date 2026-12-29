import assert from "node:assert/strict";
import test from "node:test";
import { newestDownloads, SKIBIDEVS_PAGE } from "./downloads-core.js";

const base = "https://github.com/Shaiyon69/Skibidevs/releases/download";

const release = (version: string, names: string[]) => ({
  tag: `v${version}`,
  assets: names.map((name) => ({
    name,
    url: `${base}/chimaera-v${version}/${name}`,
  })),
});

const files = (version: string) => [
  `chimaera-${version}-amd64.AppImage`,
  `chimaera-${version}-amd64.AppImage.sig`,
  `chimaera-${version}-setup.exe`,
  `chimaera-${version}-setup.exe.sig`,
  `chimaera-${version}.apk`,
  "Chimaera-Setup.exe",
  "latest.json",
];

const list = (...releases: unknown[]) => ({
  releases: {
    "Shaiyon69/Skibidevs:messapp-": [release("9.0.0", files("9.0.0"))],
    "Shaiyon69/Skibidevs:chimaera-": releases,
  },
});

const fallback = {
  version: null,
  links: {
    windows: SKIBIDEVS_PAGE,
    linux: SKIBIDEVS_PAGE,
    android: SKIBIDEVS_PAGE,
  },
};

test("each system gets its file from the newest Chimaera version", () => {
  assert.deepEqual(
    newestDownloads(
      list(
        release("3.9.0", files("3.9.0")),
        release("3.10.0", files("3.10.0")),
        release("3.2.0", files("3.2.0"))
      )
    ),
    {
      version: "3.10.0",
      links: {
        windows: `${base}/chimaera-v3.10.0/Chimaera-Setup.exe`,
        linux: `${base}/chimaera-v3.10.0/chimaera-3.10.0-amd64.AppImage`,
        android: `${base}/chimaera-v3.10.0/chimaera-3.10.0.apk`,
      },
    }
  );
});

test("a file missing from the newest version links to Skibidevs, not to an older version", () => {
  const { version, links } = newestDownloads(
    list(
      release("3.1.0", ["Chimaera-Setup.exe", "chimaera-3.1.0.apk.sig"]),
      release("3.0.0", files("3.0.0"))
    )
  );
  assert.equal(version, "3.1.0");
  assert.equal(links.windows, `${base}/chimaera-v3.1.0/Chimaera-Setup.exe`);
  assert.equal(links.linux, SKIBIDEVS_PAGE);
  assert.equal(links.android, SKIBIDEVS_PAGE);
});

test("a list without a usable Chimaera version links every system to Skibidevs", () => {
  for (const broken of [
    undefined,
    null,
    "not json",
    {},
    { releases: null },
    { releases: { "Shaiyon69/Skibidevs:chimaera-": "?" } },
    list(),
    list(null, {}, { tag: 3, assets: [] }, { tag: "v1.0.0" }),
  ]) {
    assert.deepEqual(newestDownloads(broken), fallback);
  }
});

test("a file address outside the Skibidevs releases is not used", () => {
  const { links } = newestDownloads(
    list({
      tag: "v3.1.0",
      assets: [
        null,
        { name: "Chimaera-Setup.exe", url: "https://example.com/x.exe" },
        { name: "chimaera-3.1.0.apk", url: "javascript:alert(1)" },
      ],
    })
  );
  assert.deepEqual(links, fallback.links);
});
