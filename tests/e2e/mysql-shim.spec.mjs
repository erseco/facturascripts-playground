import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// Which library answers FacturaScripts, and what it gives. The bundle has the
// npm package @erseco/mysql-sqlite-bridge. To try a version of it before its
// release:
//
//   MYSQL_SQLITE_BRIDGE_DIR=<checkout> make bundle
//   MYSQL_SQLITE_BRIDGE_DIR=<checkout> npx playwright test tests/e2e/mysql-shim.spec.mjs
//
// The MysqlShimProbe plugin ships probe.php, which runs the statements of a step
// on FacturaScripts' own connection and tells which library it uses. The plugin
// carries the statements, so the page takes no SQL from a request.
test.describe.configure({ timeout: 300_000 });

const repoPath = (path) =>
  fileURLToPath(new URL(`../../${path}`, import.meta.url));
const lock = JSON.parse(readFileSync(repoPath("package-lock.json"), "utf8"));
const expectedVersion = process.env.MYSQL_SQLITE_BRIDGE_DIR
  ? "local"
  : lock.packages["node_modules/@erseco/mysql-sqlite-bridge"].version;

// What each step runs, next to the answers of MySQL 8.4.
const STEPS = {
  library: [
    [
      "SELECT nombre FROM clientes WHERE nombre = 'jose munoz'",
      [["José Muñoz"]],
    ],
  ],
  references: [
    [
      "UPDATE productos SET referencia = 'CAFÉ-01' WHERE referencia = '0001'",
      1,
    ],
    [
      "UPDATE productos SET referencia = 'cafe-01' WHERE referencia = '01'",
      { error: 1062 },
    ],
  ],
  savedReferences: [
    [
      "SELECT referencia FROM productos WHERE referencia = 'cafe-01'",
      [["CAFÉ-01"]],
    ],
    ["SELECT referencia FROM productos WHERE referencia = '01'", [["01"]]],
  ],
  barcodes: [
    // A numeric lookup matches all three products. A quoted code selects one.
    [
      "SELECT referencia FROM productos WHERE referencia = 1 ORDER BY referencia",
      [["0001"], ["01"], ["1"]],
    ],
    ["SELECT referencia FROM productos WHERE referencia = '1'", [["1"]]],
    ["UPDATE variantes SET codbarras = referencia", expect.any(Number)],
  ],
  invoice: [
    [
      "SELECT codcliente, nombrecliente, neto, totaliva, total FROM facturascli",
      [["000001", "José Muñoz", "92.28", "15.26", "107.54"]],
    ],
    [
      "SELECT referencia, cantidad, pvpunitario, dtopor, iva, pvptotal FROM lineasfacturascli ORDER BY idlinea",
      [
        ["0001", "3", "19.99", "0", "21", "59.97"],
        ["1", "7", "1.35", "0", "4", "9.45"],
        ["01", "2", "12.7", "10", "10", "22.86"],
      ],
    ],
    [
      "SELECT importe, coddivisa, pagado FROM recibospagoscli",
      [["107.54", "EUR", "0"]],
    ],
    [
      "SELECT p.codsubcuenta, p.debe, p.haber FROM partidas p JOIN facturascli f ON f.idasiento = p.idasiento ORDER BY p.codsubcuenta",
      [
        ["4300000001", "107.54", "0"],
        ["4770000004", "0", "0.38"],
        ["4770000010", "0", "2.29"],
        ["4770000021", "0", "12.59"],
        ["7000000000", "0", "92.28"],
      ],
    ],
  ],
  changes: [
    [
      "CREATE TABLE mysql_shim_probe (id INTEGER NOT NULL AUTO_INCREMENT, label VARCHAR(50) NOT NULL, price DECIMAL(10,2) NOT NULL, ratio DOUBLE PRECISION NOT NULL, PRIMARY KEY (id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_520_ci",
      0,
    ],
    [
      "INSERT INTO mysql_shim_probe (label, price, ratio) VALUES ('zebra', 2.5, 2.5), ('Álbum', 3.5, 3.5), ('beta', 4.5, 4.5)",
      3,
    ],
    // assignments, from left to right
    ["UPDATE mysql_shim_probe SET price = 7, ratio = price WHERE id = 1", 1],
    ["SELECT ratio FROM mysql_shim_probe WHERE id = 1", [["7"]]],
    ["UPDATE mysql_shim_probe SET price = 2.5, ratio = 2.5 WHERE id = 1", 1],
    // DECIMAL rounds a tie away from zero, and DOUBLE to the even number
    [
      "SELECT ROUND(price), ROUND(ratio) FROM mysql_shim_probe ORDER BY id",
      [
        ["3", "2"],
        ["4", "4"],
        ["5", "4"],
      ],
    ],
    ["SELECT 5.5 % 2", [["1.5"]]],
    [
      "SELECT CONCAT(price, ' EUR') FROM mysql_shim_probe WHERE id = 1",
      [["2.50 EUR"]],
    ],
    [
      "SELECT label FROM mysql_shim_probe ORDER BY label ASC",
      [["Álbum"], ["beta"], ["zebra"]],
    ],
    // the description of a table, before and after it changes
    ["SHOW COLUMNS FROM mysql_shim_probe LIKE 'extra'", []],
    ["ALTER TABLE mysql_shim_probe ADD `extra` INTEGER NULL DEFAULT NULL", 0],
    [
      "SHOW COLUMNS FROM mysql_shim_probe LIKE 'extra'",
      [["extra", "int", "YES", "", null, ""]],
    ],
    // error numbers
    ["UPDATE mysql_shim_probe SET nothing = 1", { error: 1054 }],
    ["SELECT 1 UNION SELECT 1, 2", { error: 1222 }],
    ["SELECT (SELECT 1, 2)", { error: 1241 }],
  ],
};

// One directory for each worker: two of them must not write the same ZIP.
const buildPath = (info) =>
  `dist/e2e/probe-${info.project.name}-${info.workerIndex}`;
const zipPath = (info) => `${buildPath(info)}/MysqlShimProbe.zip`;

test.beforeAll(({ browserName: _ }, info) => {
  const directory = repoPath(buildPath(info));
  rmSync(directory, { recursive: true, force: true });
  cpSync(
    repoPath("tests/e2e/fixtures/MysqlShimProbe"),
    `${directory}/MysqlShimProbe`,
    { recursive: true },
  );
  const statements = Object.entries(STEPS).map(([step, cases]) => [
    step,
    cases.map(([sql]) => sql),
  ]);
  writeFileSync(
    `${directory}/MysqlShimProbe/statements.json`,
    JSON.stringify(Object.fromEntries(statements)),
  );
  execFileSync("zip", ["-qr", "MysqlShimProbe.zip", "MysqlShimProbe"], {
    cwd: directory,
  });
});

const remote = (page) =>
  page.frameLocator("#site-frame").frameLocator("#remote-frame");

// Ask for the pending writes, and wait until they are stored.
async function storeNow(page) {
  const log = page.locator("#log-panel");
  const stored = async () =>
    (await log.textContent()).split("Persistence journal flushed").length;
  const before = await stored();
  await page
    .locator("#site-frame")
    .evaluate((frame) =>
      frame.contentWindow.postMessage(
        { kind: "flush-persistence" },
        location.origin,
      ),
    );
  await expect.poll(stored).toBeGreaterThan(before);
}

async function open(page, path) {
  await page.locator("#address-input").fill(path);
  await page.locator("#address-input").press("Enter");
}

async function waitForCustomers(page) {
  await expect(page.locator("#runtime-id-value")).not.toHaveText("-");
  await expect(page.locator("#address-input")).toBeEnabled({
    timeout: 180_000,
  });
  await expect(remote(page).locator("#formListCliente")).toContainText(
    "José Muñoz",
  );
}

async function boot(page, baseURL) {
  const product = (referencia, descripcion, precio, codimpuesto) => ({
    referencia,
    descripcion,
    precio,
    codimpuesto,
    ventasinstock: true,
  });
  const blueprint = {
    landingPage: "/ListCliente",
    plugins: [new URL(zipPath(test.info()), baseURL).href],
    seed: {
      customers: [
        { codcliente: "000001", nombre: "José Muñoz", cifnif: "12345678Z" },
      ],
      products: [
        product("0001", "Café molido", 19.99, "IVA21"),
        product("1", "Pan", 1.35, "IVA4"),
        product("01", "Queso", 12.7, "IVA10"),
      ],
    },
  };
  const payload = Buffer.from(JSON.stringify(blueprint)).toString("base64url");
  await page.goto(`/?blueprint=${payload}`);
  await waitForCustomers(page);
}

// Fetch probe.php from inside remote.html, the frame the Service Worker
// controls, so the request reaches the PHP worker like any site request.
async function probe(page, step) {
  const frame = page.frame({ url: /remote\.html/u });
  expect(frame, "remote.html frame").not.toBeNull();
  const text = await frame.evaluate(async (name) => {
    const inner = document.querySelector("#remote-frame");
    const scoped = new URL(inner.getAttribute("src"), window.location.href);
    const root = scoped.pathname.match(/^(.*\/playground\/[^/]+\/[^/]+)\//u);
    const response = await fetch(
      `${root[1]}/Plugins/MysqlShimProbe/probe.php?step=${name}`,
      { cache: "no-store" },
    );
    return response.text();
  }, step);
  return JSON.parse(text);
}

// Each statement next to its answer, so that a failure names it.
async function expectAnswers(page, step) {
  const { answers } = await probe(page, step);
  expect(STEPS[step].map(([sql], i) => [sql, answers[i]])).toEqual(STEPS[step]);
}

test("FacturaScripts runs on the library that the bundle was built with", async ({
  page,
  baseURL,
}) => {
  await boot(page, baseURL);
  const { library, answers } = await probe(page, "library");
  expect(library).not.toBeNull();
  expect(library.file).toBe("/www/facturascripts/mysql-shim/src/Engine.php");
  expect(library.source).toEqual({
    package: "@erseco/mysql-sqlite-bridge",
    version: expectedVersion,
    sha256: library.sha256,
  });
  expect(library.statements).toBeGreaterThan(0);
  expect(answers).toEqual(STEPS.library.map(([, answer]) => answer));
});

test("editing a product cannot duplicate a reference without its accent", async ({
  page,
  baseURL,
}) => {
  await boot(page, baseURL);
  await expectAnswers(page, "references");
  await storeNow(page);
  await page.reload({ waitUntil: "commit" });
  await waitForCustomers(page);
  await expectAnswers(page, "savedReferences");
});

test("an invoice has the lines, taxes and accounting entry that MySQL gives", async ({
  page,
  baseURL,
}) => {
  await boot(page, baseURL);
  await expectAnswers(page, "barcodes");

  await open(page, "/EditFacturaCliente?codcliente=000001");
  const form = remote(page).locator('form[name="salesForm"]');
  // Codes that are equal as numbers: each one has to find its own product.
  const codes = ["0001", "1", "01"];
  for (const [index, code] of codes.entries()) {
    await form.locator('input[name="fastli"]').fill(code);
    await form.locator('input[name="fastli"]').press("Enter");
    await expect(form.locator('input[name^="cantidad_"]')).toHaveCount(
      index + 1,
    );
  }
  // The server draws the lines again after each change. The amount with taxes
  // of the line tells that it has.
  const setLine = async (field, value, total) => {
    await form.locator(`input[name="${field}"]`).fill("");
    await form.locator(`input[name="${field}"]`).pressSequentially(value);
    const line = field.split("_").pop();
    await expect(form.locator(`input[name="linetotal_${line}"]`)).toHaveValue(
      total,
    );
  };
  await setLine("cantidad_n1", "3", "72.56");
  await setLine("cantidad_n2", "7", "9.83");
  await setLine("cantidad_n3", "2", "27.94");
  await setLine("dtopor_n3", "10", "25.15");
  await form.getByRole("button", { name: "Guardar" }).last().click();
  await expect(remote(page).locator("body")).toContainText(/F\d{4}A1/u);

  await expectAnswers(page, "invoice");

  // The same after a reload.
  await storeNow(page);
  await page.reload({ waitUntil: "commit" });
  await waitForCustomers(page);
  await expectAnswers(page, "invoice");
  await open(page, "/ListFacturaCliente");
  await expect(
    remote(page).locator("#formListFacturaCliente tr.clickableListRow"),
  ).toContainText("107,54");
});

test("other statements give what MySQL gives", async ({ page, baseURL }) => {
  await boot(page, baseURL);
  await expectAnswers(page, "changes");

  // The search of a list, without minding the accents.
  const list = remote(page).locator("#formListCliente");
  const search = async (text, rows) => {
    await list.locator('input[name="query"]').fill(text);
    await list.locator('input[name="query"]').press("Enter");
    await expect(list.locator('input[name="query"]')).toHaveValue(text);
    await expect(list.locator("tr.clickableListRow")).toHaveCount(rows);
  };
  await search("nobody", 0);
  await search("jose munoz", 1);
  await expect(list).toContainText("José Muñoz");
});
