// Opens the built website (out/web) in a real browser and tries the chat with the test account:
// node scripts/check-web.mjs. The publish workflow runs it before the upload.
// It uses the live server and an account that is also in use elsewhere, so it signs out and removes
// only the browser it made, and never sets up chats, which would make a new recovery code.
// The repo is public: it prints step names only, and saves no pictures or traces.
// WEB_TEST_CHAT: the one chat it writes in, as in the address after ?open=.
// WEB_TEST_BROWSER: a browser to use in place of the installed Google Chrome.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";

const PORT = 4174;
const SITE = `http://localhost:${PORT}`;

const secret = (name) => {
  if (process.env[name]) return process.env[name];
  console.log(`::error::Set the ${name} secret`);
  process.exit(1);
};
const email = secret("WEB_TEST_EMAIL");
const password = secret("WEB_TEST_PASSWORD");
const recoveryCode = secret("WEB_TEST_RECOVERY_CODE");
const chat = secret("WEB_TEST_CHAT");

const button = (page, name) => page.getByRole("button", { name, exact: true });
const codeField = (page) =>
  page.getByRole("textbox", { name: "Recovery code" });
const messageField = (page) => page.locator("textarea.friends__input");
const signInForm = (page) => page.locator("form.sign-in__form");
const answered = (page, call) =>
  page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith(`/rpc/${call}`) &&
      response.request().method() === "POST" &&
      response.ok()
  );

const open = async (context) => {
  const page = await context.newPage();
  await page.goto(`${SITE}/#/friends?open=${chat}`);
  return page;
};

const signIn = async (page) => {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await signInForm(page).locator("[type=submit]").click();
  await codeField(page).waitFor();
};

const openSignOut = async (page) => {
  await page.goto(`${SITE}/#/settings?section=account`);
  await button(page, "Sign out").click();
  return page.getByRole("dialog");
};

const FORGET = "Sign out and forget this browser";

/** Also takes this browser off the account's device list, which the page itself does not check. */
const forget = async (page) => {
  const dialog = await openSignOut(page);
  const removed = answered(page, "chat_publish_device_list");
  removed.catch(() => {});
  await button(dialog, FORGET).click();
  // It asks once more when the other devices could not be checked.
  const again = page
    .getByRole("dialog")
    .filter({ hasNotText: "Checking" })
    .getByRole("button", { name: FORGET, exact: true });
  await signInForm(page).or(again).first().waitFor();
  if (await again.isVisible()) await again.click();
  await removed;
  await signInForm(page).waitFor();
};

let failed = false;
const step = async (name, work) => {
  const start = Date.now();
  try {
    await work();
    console.log(`ok    ${name} (${Date.now() - start} ms)`);
  } catch (error) {
    failed = true;
    // Later lines of the message can hold what was typed.
    const [reason] = String(error?.message).split("\n");
    const known = /^[\w.]+: Timeout \d+ms exceeded/.exec(reason)?.[0];
    console.log(`::error::Failed: ${name}. ${known ?? "Unexpected error"}`);
    throw error;
  }
};

const server = spawn(
  process.execPath,
  [new URL("serve-web.mjs", import.meta.url).pathname, String(PORT)],
  { env: {}, stdio: ["ignore", "pipe", "inherit"] }
);
let browser;
// Whether this browser may be on the account's device list.
let listed = false;
try {
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(() => {
      throw new Error("The site did not start");
    }),
  ]);
  const installed = process.env.WEB_TEST_BROWSER;
  browser = await chromium.launch(
    installed ? { executablePath: installed } : { channel: "chrome" }
  );
  const context = await browser.newContext({ locale: "en-US" });
  context.setDefaultTimeout(30_000);
  const text = `Website test ${new Date().toISOString()}`;
  const message = (page) =>
    page.locator(".friends__messages").getByText(text).first();

  try {
    const first = await open(context);
    // From the request on, because the answer can get lost.
    first.on("request", (request) => {
      if (request.url().endsWith("/rpc/chat_register_device")) listed = true;
    });
    await step("sign in", () => signIn(first));
    await step("enter the recovery code", async () => {
      await codeField(first).fill(recoveryCode);
      await button(first, "Unlock").click();
      await messageField(first).waitFor();
    });
    await step("send a message and find it after a reload", async () => {
      const sent = answered(first, "chat_send_message");
      sent.catch(() => {});
      await messageField(first).fill(text);
      await messageField(first).press("Enter");
      await sent;
      await first.reload();
      await message(first).waitFor();
    });

    const second = await open(context);
    await step("use the chats in a second tab", async () => {
      await button(second, "Use here").click();
      await message(second).waitFor();
      await button(first, "Use here").waitFor();
    });
    await step("forget this browser", async () => {
      await forget(second);
      listed = false;
    });
    // Signed in again, it could take the chats before the second tab does.
    await first.close();
    await step("get asked for the recovery code again", async () => {
      await second.goto(`${SITE}/#/friends?open=${chat}`);
      await signIn(second);
      const dialog = await openSignOut(second);
      await button(dialog, "Sign out").click();
      await signInForm(second).waitFor();
    });
  } finally {
    // The account has room for 20 devices.
    if (listed)
      await step("forget this browser after the failure", async () => {
        await forget(await open(context));
      }).catch(() => {
        console.log(
          "::error::The test account may still list this browser. Remove it in the app's settings."
        );
      });
  }
} catch {
  // A step has said so already. Anything else can hold a secret.
  if (!failed) console.log("::error::The test could not start");
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
