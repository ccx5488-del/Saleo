import { getTableConfig } from "drizzle-orm/sqlite-core";
import * as schema from "../../../server/src/schema";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";

const SCHEMA_VERSION = 1;

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function sqlDefault(value: unknown): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  throw new Error("SALEO schema contains an unsupported SQLite default");
}

function createTableSql(table: (typeof schema)[keyof typeof schema]): string {
  const config = getTableConfig(table as never);
  const definitions = config.columns.map((column) => {
    let definition = `${quoteIdentifier(column.name)} ${column.getSQLType()}`;
    if (column.primary && column.autoIncrement) {
      definition += " PRIMARY KEY AUTOINCREMENT";
    } else {
      if (column.primary) definition += " PRIMARY KEY";
      if (column.notNull) definition += " NOT NULL";
    }
    if (column.default !== undefined) {
      definition += ` DEFAULT ${sqlDefault(column.default)}`;
    }
    return definition;
  });
  return `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(config.name)} (${definitions.join(", ")});`;
}

/**
 * First-install schema bootstrap built from the same Drizzle schema as the
 * server. Every table is created idempotently and user_version is committed
 * only after all statements succeed. Existing user data is never dropped.
 */
export async function ensureLocalSchema(db: SQLiteDBConnection): Promise<void> {
  const versionResult = await db.query("PRAGMA user_version");
  const currentVersion = Number(versionResult.values?.[0]?.user_version ?? 0);
  if (currentVersion > SCHEMA_VERSION) {
    throw new Error("قاعدة بيانات SALEO أحدث من إصدار التطبيق؛ لن يتم تعديلها");
  }
  if (currentVersion === SCHEMA_VERSION) return;

  await db.execute("BEGIN IMMEDIATE");
  try {
    for (const value of Object.values(schema)) {
      await db.execute(createTableSql(value as never));
    }
    await db.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    await db.execute("COMMIT");
  } catch (error) {
    await db.execute("ROLLBACK");
    throw error;
  }
}
