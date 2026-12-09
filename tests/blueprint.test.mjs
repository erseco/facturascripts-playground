import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDefaultBlueprint,
  buildEffectivePlaygroundConfig,
  normalizeBlueprint,
  normalizeInstall,
  parseImportedBlueprintPayload,
} from "../src/shared/blueprint.js";
import { SNAPSHOT_VERSION } from "../src/shared/protocol.js";

const baseConfig = {
  siteTitle: "Test Playground",
  locale: "es_ES",
  timezone: "Europe/Madrid",
  admin: { username: "admin", email: "test@example.com", password: "admin" },
  landingPath: "/",
};

describe("normalizeInstall", () => {
  it("returns all defaults when called with undefined", () => {
    const result = normalizeInstall(undefined);
    assert.equal(result.codpais, "ESP");
    assert.equal(result.empresa, "Empresa Playground");
    assert.equal(result.cifnif, "00000014Z");
    assert.equal(result.regimeniva, "General");
    assert.equal(result.defaultplan, true);
    assert.equal(result.ventasinstock, false);
    assert.equal(result.updatesupplierprices, true);
  });

  it("returns all defaults when called with null", () => {
    const result = normalizeInstall(null);
    assert.equal(result.codpais, "ESP");
    assert.equal(result.defaultplan, true);
  });

  it("preserves custom values", () => {
    const result = normalizeInstall({
      codpais: "MEX",
      empresa: "Mi Empresa",
      ventasinstock: true,
      defaultplan: false,
    });
    assert.equal(result.codpais, "MEX");
    assert.equal(result.empresa, "Mi Empresa");
    assert.equal(result.ventasinstock, true);
    assert.equal(result.defaultplan, false);
    // Defaults for unspecified keys
    assert.equal(result.regimeniva, "General");
    assert.equal(result.updatesupplierprices, true);
  });

  it("strips unknown keys", () => {
    const result = normalizeInstall({
      codpais: "ESP",
      unknownKey: "should not appear",
      anotherUnknown: 42,
    });
    assert.equal(result.codpais, "ESP");
    assert.equal(result.unknownKey, undefined);
    assert.equal(result.anotherUnknown, undefined);
  });

  it("coerces boolean fields correctly", () => {
    const result = normalizeInstall({
      defaultplan: "truthy string",
      ventasinstock: 1,
      updatesupplierprices: false,
    });
    // Only `true` should be truthy for booleans
    assert.equal(result.defaultplan, false);
    assert.equal(result.ventasinstock, false);
    assert.equal(result.updatesupplierprices, false);
  });
});

describe("normalizeBlueprint with install", () => {
  it("includes install section with defaults", () => {
    const result = normalizeBlueprint({}, baseConfig);
    assert.ok(result.install);
    assert.equal(result.install.codpais, "ESP");
    assert.equal(result.install.empresa, "Empresa Playground");
    assert.equal(result.install.defaultplan, true);
  });

  it("preserves custom install values", () => {
    const result = normalizeBlueprint(
      {
        install: { codpais: "FRA", empresa: "Test Co" },
      },
      baseConfig,
    );
    assert.equal(result.install.codpais, "FRA");
    assert.equal(result.install.empresa, "Test Co");
    assert.equal(result.install.regimeniva, "General");
  });
});

describe("buildDefaultBlueprint with install", () => {
  it("includes install section", () => {
    const result = buildDefaultBlueprint(baseConfig);
    assert.ok(result.install);
    assert.equal(result.install.codpais, "ESP");
    assert.equal(result.install.defaultplan, true);
  });
});

describe("normalizeBlueprint seed with _unique", () => {
  it("accepts suppliers with _unique instead of codproveedor", () => {
    const result = normalizeBlueprint(
      {
        seed: {
          suppliers: [
            { nombre: "Acme", cifnif: "B12345678", _unique: "cifnif" },
            { nombre: "Beta", cifnif: "B87654321", _unique: "cifnif" },
          ],
        },
      },
      baseConfig,
    );
    assert.equal(result.seed.suppliers.length, 2);
    assert.equal(result.seed.suppliers[0].cifnif, "B12345678");
    assert.equal(result.seed.suppliers[0]._unique, "cifnif");
  });

  it("accepts customers with _unique instead of codcliente", () => {
    const result = normalizeBlueprint(
      {
        seed: {
          customers: [
            { nombre: "Client A", cifnif: "A11111111", _unique: "cifnif" },
          ],
        },
      },
      baseConfig,
    );
    assert.equal(result.seed.customers.length, 1);
    assert.equal(result.seed.customers[0]._unique, "cifnif");
  });

  it("still works with the traditional primaryKey", () => {
    const result = normalizeBlueprint(
      {
        seed: {
          suppliers: [{ codproveedor: "PROV1", nombre: "Classic" }],
        },
      },
      baseConfig,
    );
    assert.equal(result.seed.suppliers[0].codproveedor, "PROV1");
  });

  it("rejects duplicate _unique values", () => {
    assert.throws(
      () =>
        normalizeBlueprint(
          {
            seed: {
              suppliers: [
                { nombre: "A", cifnif: "B12345678", _unique: "cifnif" },
                { nombre: "B", cifnif: "B12345678", _unique: "cifnif" },
              ],
            },
          },
          baseConfig,
        ),
      /duplicate/i,
    );
  });

  it("throws when _unique field value is empty", () => {
    assert.throws(
      () =>
        normalizeBlueprint(
          {
            seed: {
              suppliers: [{ nombre: "A", cifnif: "", _unique: "cifnif" }],
            },
          },
          baseConfig,
        ),
      /requires "cifnif"/,
    );
  });
});

describe("buildEffectivePlaygroundConfig with install", () => {
  it("includes install in effective config", () => {
    const blueprint = normalizeBlueprint(
      { install: { codpais: "DEU" } },
      baseConfig,
    );
    const effective = buildEffectivePlaygroundConfig(baseConfig, blueprint);
    assert.ok(effective.install);
    assert.equal(effective.install.codpais, "DEU");
  });
});

describe("normalizeBlueprint settings", () => {
  it("defaults to an empty object", () => {
    const result = normalizeBlueprint({}, baseConfig);
    assert.deepEqual(result.settings, {});
  });

  it("preserves grouped key/value pairs", () => {
    const result = normalizeBlueprint(
      {
        settings: {
          email: { email: "demo@example.com", host: "smtp.example.com" },
        },
      },
      baseConfig,
    );
    assert.deepEqual(result.settings, {
      email: { email: "demo@example.com", host: "smtp.example.com" },
    });
  });

  it("coerces scalar values to strings and booleans to 1/0", () => {
    const result = normalizeBlueprint(
      { settings: { email: { port: 587, lowsecure: true, off: false } } },
      baseConfig,
    );
    assert.deepEqual(result.settings.email, {
      port: "587",
      lowsecure: "1",
      off: "0",
    });
  });

  it("drops non-object groups, nested objects, arrays and null values", () => {
    const result = normalizeBlueprint(
      {
        settings: {
          email: { email: "demo@example.com", nested: { a: 1 }, skip: null },
          bad: "not-an-object",
          arr: [1, 2],
        },
      },
      baseConfig,
    );
    assert.deepEqual(result.settings, {
      email: { email: "demo@example.com" },
    });
  });

  it("ignores a non-object settings value", () => {
    assert.deepEqual(
      normalizeBlueprint({ settings: "nope" }, baseConfig).settings,
      {},
    );
    assert.deepEqual(
      normalizeBlueprint({ settings: [1, 2] }, baseConfig).settings,
      {},
    );
  });

  it("drops groups whose values are all skipped instead of emitting them", () => {
    const result = normalizeBlueprint(
      {
        settings: {
          empty: {},
          onlyNull: { a: null, b: undefined },
          kept: { c: "1" },
        },
      },
      baseConfig,
    );
    assert.deepEqual(result.settings, { kept: { c: "1" } });
  });
});

describe("normalizeBlueprint edge cases", () => {
  it("does not overwrite the primary key when _unique names another field", () => {
    const result = normalizeBlueprint(
      {
        seed: {
          suppliers: [{ cifnif: "B12345678", _unique: "cifnif" }],
        },
      },
      baseConfig,
    );
    assert.equal(result.seed.suppliers[0].cifnif, "B12345678");
    assert.equal(result.seed.suppliers[0].codproveedor, undefined);
  });

  it("falls back to the bundled schema when $schema is not a string", () => {
    const result = normalizeBlueprint({ $schema: 5 }, baseConfig);
    assert.equal(result.$schema, buildDefaultBlueprint(baseConfig).$schema);
  });

  it("treats non-object input as an empty blueprint", () => {
    for (const input of ["nope", 42, [1, 2]]) {
      const result = normalizeBlueprint(input, baseConfig);
      assert.equal(result.install.codpais, "ESP");
      assert.equal(result.landingPage, "/");
    }
  });

  it("keeps an explicitly empty install string instead of the default", () => {
    assert.equal(normalizeInstall({ empresa: "" }).empresa, "");
  });
});

describe("parseImportedBlueprintPayload", () => {
  it("treats a missing payload as a blueprint, not a snapshot", () => {
    assert.equal(
      parseImportedBlueprintPayload(undefined, baseConfig).type,
      "blueprint",
    );
  });

  it("normalizes a snapshot path with the landing fallback", () => {
    assert.deepEqual(
      parseImportedBlueprintPayload(
        { version: SNAPSHOT_VERSION, runtimeId: "php83", path: "admin" },
        baseConfig,
      ),
      { type: "snapshot", runtimeId: "php83", path: "/admin" },
    );
    assert.deepEqual(
      parseImportedBlueprintPayload(
        { version: SNAPSHOT_VERSION, runtimeId: "php83" },
        baseConfig,
      ),
      { type: "snapshot", runtimeId: "php83", path: baseConfig.landingPath },
    );
  });
});
