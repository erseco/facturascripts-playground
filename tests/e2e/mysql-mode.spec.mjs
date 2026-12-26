import { expect, test } from "@playwright/test";

// ?db=mysql runs FacturaScripts' own MySQL engine on a SQLite file.
test.describe.configure({ timeout: 300_000 });

const NAME = "Fabricante O'Brien ñ";

const remote = (page) =>
  page.frameLocator("#site-frame").frameLocator("#remote-frame");

async function waitForDashboard(page) {
  await expect(page.locator("#runtime-id-value")).not.toHaveText("-");
  await expect(page.locator("#address-input")).toBeEnabled({
    timeout: 180_000,
  });
  await expect(remote(page).locator("body")).toContainText(
    "Empresa Playground",
  );
}

async function open(page, path) {
  await page.locator("#address-input").fill(path);
  await page.locator("#address-input").press("Enter");
}

async function expectListed(page, listed) {
  await open(page, "/ListFabricante");
  const rows = remote(page).locator("tr.clickableListRow", { hasText: NAME });
  await expect(remote(page).locator("#formListFabricante")).toBeAttached();
  await expect(rows).toHaveCount(listed ? 1 : 0);
}

test("MySQL mode installs, keeps data on reload and never mixes with SQLite", async ({
  page,
  context,
}) => {
  await page.goto("/?db=mysql");
  await waitForDashboard(page);
  const frame = page.locator("#site-frame");
  const scope = new URL(
    await frame.getAttribute("src"),
    page.url(),
  ).searchParams.get("scope");

  await open(page, "/About");
  await expect(remote(page).locator("body")).toContainText(
    /MYSQL 8\.4\.0-sqlite/i,
  );

  // Seeded with one INSERT of thousands of rows, the heaviest of the install.
  await open(page, "/ListPais?activetab=ListCiudad");
  await expect(
    remote(page).locator("#formListCiudad tr.clickableListRow").first(),
  ).toBeAttached();

  await open(page, "/EditFabricante");
  await remote(page).locator('input[name="nombre"]').fill(NAME);
  await remote(page).locator('input[name="nombre"]').press("Enter");
  await expect(remote(page).locator("body")).toContainText(NAME);
  await expectListed(page, true);

  // Same mode: the data survives. The journal flush is debounced.
  await page.waitForTimeout(2_500);
  await page.reload({ waitUntil: "commit" });
  await waitForDashboard(page);
  await expect(frame).not.toHaveAttribute("src", /clean=1/);
  await expectListed(page, true);

  // Without the flag: a clean site on the SQLite engine.
  await page.goto("/");
  await waitForDashboard(page);
  await expect(frame).toHaveAttribute("src", /clean=1/);
  await expect(frame).not.toHaveAttribute("src", /[?&]db=/);
  await expectListed(page, false);
  await page.waitForTimeout(2_500);
  await page.close();

  // A new tab has no session state, so here the runtime notices the change.
  const other = await context.newPage();
  await other.goto(`/?db=mysql&scope=${scope}`);
  await waitForDashboard(other);
  await expect(other.locator("#log-panel")).toContainText(
    "Cleaning previous state.",
  );
});
