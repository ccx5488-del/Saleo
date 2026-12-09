import { describe, expect, it } from "bun:test";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import * as schema from "../src/schema";
import { ensureLocalSchema } from "../../client/src/local-engine/schema-init";

function mockDatabase(version: number, missingColumn?: { table: string; column: string }) {
  const statements: string[] = [];
  return {
    statements,
    async query(sql: string) {
      if (sql === "PRAGMA user_version") return { values: [{ user_version: version }] };
      const match = sql.match(/PRAGMA table_info\("([^"]+)"\)/);
      if (!match) throw new Error(`Unexpected query: ${sql}`);
      const table = Object.values(schema).find((value) => getTableConfig(value).name === match[1]);
      if (!table) throw new Error(`Unknown table: ${match[1]}`);
      const config = getTableConfig(table);
      return {
        values: config.columns
          .filter((column) => !(missingColumn?.table === config.name && missingColumn.column === column.name))
          .map((column) => ({ name: column.name })),
      };
    },
    async execute(sql: string) {
      statements.push(sql);
      return {};
    },
  };
}

describe("SALEO local SQLite schema", () => {
  it("creates all shared Drizzle tables on first launch", async () => {
    const db = mockDatabase(0);
    await ensureLocalSchema(db as never);
    const creates = db.statements.filter((sql) => sql.startsWith("CREATE TABLE IF NOT EXISTS"));
    expect(creates.length).toBe(Object.values(schema).length);
    expect(db.statements.at(-1)).toBe("PRAGMA user_version = 1");
    expect(creates.some((sql) => sql.includes('"users"'))).toBe(true);
    expect(creates.find((sql) => sql.includes('"meta"'))).toContain('"key" TEXT PRIMARY KEY NOT NULL');
    expect(creates.some((sql) => sql.includes('"invoices"'))).toBe(true);
    expect(creates.some((sql) => sql.includes('"credit_installments"'))).toBe(true);
  });

  it("adds a missing defaulted column without deleting existing data", async () => {
    const db = mockDatabase(1, { table: "products", column: "barcode" });
    await ensureLocalSchema(db as never);
    expect(db.statements).toContain(
      'ALTER TABLE "products" ADD COLUMN "barcode" TEXT NOT NULL DEFAULT \'\';',
    );
    expect(db.statements.some((sql) => sql.startsWith("DROP TABLE"))).toBe(false);
  });
});
