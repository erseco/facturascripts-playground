import { execFileSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test.describe.configure({ timeout: 180_000 });

const repoPath = (path) =>
  fileURLToPath(new URL(`../../${path}`, import.meta.url));
// One directory for each worker: two of them must not write the same ZIP.
const buildPath = (info) =>
  `dist/e2e/console-${info.project.name}-${info.workerIndex}`;

test.beforeAll(({ browserName: _ }, info) => {
  const directory = repoPath(buildPath(info));
  rmSync(directory, { recursive: true, force: true });
  cpSync(
    repoPath("tests/e2e/fixtures/ConsoleProbe"),
    `${directory}/ConsoleProbe`,
    { recursive: true },
  );
  execFileSync("zip", ["-qr", "ConsoleProbe.zip", "ConsoleProbe"], {
    cwd: directory,
  });
});

const app = (page) =>
  page.frameLocator("#site-frame").frameLocator("#remote-frame");

async function openConsole(page) {
  // The buttons work once the shell has started, not when they are painted.
  await expect(page.locator("#runtime-id-value")).not.toHaveText("-");
  await page.locator("#console-toggle-button").click();
  await expect(page.locator("#console-input")).toBeEnabled({
    timeout: 120_000,
  });
}

// Type a command and return the locator of its finished result.
async function run(page, command) {
  const count = await page.locator(".console__entry").count();
  await page.locator("#console-input").fill(command);
  await page.locator("#console-input").press("Enter");
  const entry = page.locator(".console__entry").nth(count);
  await expect(entry.locator(".console__status")).not.toHaveText("running…");
  return entry;
}

test("runs fsdev against the open site", async ({ page, baseURL }) => {
  const zip = `${buildPath(test.info())}/ConsoleProbe.zip`;
  const blueprint = {
    landingPage: "/AdminPlugins",
    plugins: [new URL(zip, baseURL).href],
  };
  const payload = Buffer.from(JSON.stringify(blueprint)).toString("base64url");
  await page.goto(`/?blueprint=${payload}`);
  await openConsole(page);
  await expect(app(page).getByText("ConsoleProbe").first()).toBeVisible();

  const about = await run(page, "vendor/bin/fsdev about");
  await expect(about.locator(".console__status")).toContainText("exit 0");
  await expect(about.locator("pre")).toContainText("FacturaScripts");

  const plugins = async () => {
    const entry = await run(page, "plugin:list --format=json");
    return JSON.parse(await entry.locator("pre").textContent());
  };
  expect(await plugins()).toEqual([{ name: "ConsoleProbe", enabled: true }]);

  const disabled = await run(page, "plugin:disable ConsoleProbe");
  await expect(disabled).toContainText("exit 0");
  await expect(disabled).toContainText("The page above was reloaded.");
  expect(await plugins()).toEqual([{ name: "ConsoleProbe", enabled: false }]);
  await run(page, "plugin:enable ConsoleProbe");
  expect(await plugins()).toEqual([{ name: "ConsoleProbe", enabled: true }]);

  for (const command of ["plugins:disable", "plugins:enable"]) {
    await expect(await run(page, command)).toContainText("exit 0");
  }
  expect(await plugins()).toEqual([{ name: "ConsoleProbe", enabled: true }]);

  // The arguments reach fsdev as they were typed.
  const unknown = await run(page, "plugin:enable 'a $b {${print(1)}}'");
  await expect(unknown).toHaveClass(/is-error/);
  await expect(unknown).toContainText("a $b {${print(1)}}");
  await expect(await run(page, "db:wipe -c config.php")).toContainText(
    "not run",
  );

  // The site still works after Dinamic is deleted and built again.
  await expect(await run(page, "app:reconstruir")).toContainText("exit 0");
  await page.locator("#address-input").fill("/ListCliente");
  await page.locator("#address-input").press("Enter");
  await expect(app(page).locator("#formListCliente")).toBeVisible();
});

test("suggests the commands of fsdev", async ({ page }) => {
  await page.goto("/");
  await openConsole(page);
  await page.locator("#console-input").pressSequentially("plugin:");
  const suggestions = page.locator(".console__suggestion");
  await expect(suggestions.first()).toContainText("plugin:list");
  await expect(suggestions.filter({ hasText: "plugin:install" })).toContainText(
    "not available here",
  );
  await page.locator("#console-input").press("Tab");
  await expect(page.locator("#console-input")).toHaveValue("plugin:list ");
});

test("leaves room for the site and works next to the side panel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/");
  await openConsole(page);
  const height = async (selector) =>
    (await page.locator(selector).boundingBox()).height;
  expect(await height("#site-frame")).toBeGreaterThan(150);
  await page.locator("#console-expand").click();
  expect(await height("#site-frame")).toBeGreaterThan(120);
  expect(await height("#console")).toBeCloseTo((500 - 54) * 0.7, 0);

  await page.locator("#panel-toggle-button").click();
  await page.locator("#logs-tab").click();
  await expect(page.locator("#log-panel")).toBeVisible();
  await expect(page.locator("#console-input")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#panel-toggle-button").click();
  await expect(page.locator("#console")).toBeHidden();
  await page.locator("#console-toggle-button").click();
  expect(await page.locator("#console").boundingBox()).toEqual({
    x: 0,
    y: 54,
    width: 390,
    height: 790,
  });
});
