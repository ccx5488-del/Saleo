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

function columnDefinition(column: {
  name: string;
  getSQLType: () => string;
  primary: boolean;
  notNull: boolean;
  default: unknown;
}, includePrimary: boolean): string {
  let definition = `${quoteIdentifier(column.name)} ${column.getSQLType().toUpperCase()}`;
  if (includePrimary && column.primary && column.getSQLType().toLowerCase() === "integer") {
    definition += " PRIMARY KEY AUTOINCREMENT";
  } else if (includePrimary && column.primary) {
    definition += " PRIMARY KEY";
    if (column.notNull) definition += " NOT NULL";
  } else if (column.notNull) {
    definition += " NOT NULL";
  }
  if (column.default !== undefined) {
    definition += ` DEFAULT ${sqlDefault(column.default)}`;
  }
  return definition;
}

function createTableSql(table: (typeof schema)[keyof typeof schema]): string {
  const config = getTableConfig(table as never);
  const definitions = config.columns.map((column) => columnDefinition(column, true));
  return `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(config.name)} (${definitions.join(", ")});`;
}

/**
 * Idempotent, additive schema reconciliation from the shared Drizzle schema.
 * Existing rows are never deleted. Missing nullable/defaulted columns are
 * added in place; unsafe required-column changes fail closed for a migration.
 */
export async function ensureLocalSchema(db: SQLiteDBConnection): Promise<void> {
  const versionResult = await db.query("PRAGMA user_version");
  const currentVersion = Number(versionResult.values?.[0]?.user_version ?? 0);
  if (currentVersion > SCHEMA_VERSION) {
    throw new Error("قاعدة بيانات SALEO أحدث من إصدار التطبيق؛ لن يتم تعديلها");
  }

  for (const value of Object.values(schema)) {
    const config = getTableConfig(value as never);
    await db.execute(createTableSql(value as never));

    const tableInfo = await db.query(`PRAGMA table_info(${quoteIdentifier(config.name)})`);
    const existingColumns = new Set((tableInfo.values ?? []).map((row) => String(row.name)));
    for (const column of config.columns) {
      if (existingColumns.has(column.name)) continue;
      if (column.primary || (column.notNull && column.default === undefined)) {
        throw new Error(
          `تحديث قاعدة البيانات يحتاج ترحيلًا آمنًا للحقل ${config.name}.${column.name}`,
        );
      }
      await db.execute(
        `ALTER TABLE ${quoteIdentifier(config.name)} ADD COLUMN ${columnDefinition(column, false)};`,
      );
    }
  }

  if (currentVersion !== SCHEMA_VERSION) {
    await db.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }
}
