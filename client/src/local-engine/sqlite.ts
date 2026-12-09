/**
 * Native SQLite foundation for SALEO's Android-local runtime.
 *
 * This module owns the durable, app-private Android database connection.
 * It initializes the shared schema before exposing the connection to the
 * local action dispatcher and never silently falls back to a remote server.
 */
import { Capacitor } from "@capacitor/core";
import { ensureLocalSchema } from "./schema-init";
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from "@capacitor-community/sqlite";

const DATABASE_NAME = "saleo_local";
const DATABASE_VERSION = 1;

const sqlite = new SQLiteConnection(CapacitorSQLite);
let connection: SQLiteDBConnection | null = null;
let opening: Promise<SQLiteDBConnection> | null = null;

export function isLocalEnginePlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function openLocalDatabase(): Promise<SQLiteDBConnection> {
  if (!isLocalEnginePlatform()) {
    throw new Error("محرك قاعدة البيانات المحلي متاح في تطبيق Android فقط");
  }
  if (connection) return connection;
  if (opening) return opening;

  opening = (async () => {
    try {
      const consistency = await sqlite.checkConnectionsConsistency();
      const exists = await sqlite.isConnection(DATABASE_NAME, false);
      const db = consistency.result && exists.result
        ? await sqlite.retrieveConnection(DATABASE_NAME, false)
        : await sqlite.createConnection(
            DATABASE_NAME,
            false,
            "no-encryption",
            DATABASE_VERSION,
            false,
          );

      if (!(await db.isDBOpen()).result) await db.open();
      await db.execute("PRAGMA foreign_keys = ON;");
      // busy_timeout returns a row on Android SQLite; execute()/execSQL rejects row-returning PRAGMAs.\n      await db.query("PRAGMA busy_timeout = 5000;");
      await ensureLocalSchema(db);
      connection = db;
      return db;
    } catch (error) {
      connection = null;
      throw new Error(
        `تعذر فتح قاعدة بيانات SALEO المحلية: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      opening = null;
    }
  })();

  return opening;
}

export async function closeLocalDatabase(): Promise<void> {
  const db = connection;
  connection = null;
  if (db && (await db.isDBOpen()).result) await db.close();
}

export async function localDatabaseHealth(): Promise<{
  ok: boolean;
  engine: "sqlite";
  database: string;
}> {
  const db = await openLocalDatabase();
  const result = await db.query("SELECT sqlite_version() AS version");
  if (!result.values?.[0]?.version) {
    throw new Error("قاعدة البيانات المحلية لم تستجب");
  }
  return { ok: true, engine: "sqlite", database: DATABASE_NAME };
}
