import { drizzle } from "drizzle-orm/sqlite-proxy";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import * as schema from "../../../server/src/schema";
import { openLocalDatabase } from "./sqlite";

type BindValue = string | number | null | Blob;

/**
 * Create the Drizzle instance used by the on-device action runtime.
 *
 * SELECT/EXPLAIN statements must use Capacitor SQLite query(), while
 * mutations use run(). This prevents Android SQLite from rejecting a
 * row-returning query sent through SQLiteDatabase.execSQL().
 */
export async function createLocalDrizzle(
  connection?: SQLiteDBConnection,
) {
  const db = connection ?? await openLocalDatabase();

  return drizzle(
    async (query, params, method) => {
      const values = params as BindValue[];
      const normalized = query
        .replace(/^\s*(?:\/\*[\s\S]*?\*\/\s*)*/, "")
        .trimStart();
      const returnsRows = /^(?:SELECT|EXPLAIN)\b/i.test(normalized);

      if (method === "run" && !returnsRows) {
        await db.run(query, values);
        return { rows: [] };
      }

      const result = await db.query(query, values);
      const rows = result.values ?? [];
      return { rows: method === "get" ? rows.slice(0, 1) : rows };
    },
    { schema },
  );
}
