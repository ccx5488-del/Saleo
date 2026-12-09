import { drizzle } from "drizzle-orm/sqlite-proxy";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import * as schema from "../../../server/src/schema";
import { openLocalDatabase } from "./sqlite";

type BindValue = string | number | null | Blob;

/**
 * Create the Drizzle instance used by the on-device action runtime.
 *
 * The callback intentionally distinguishes reads from writes: Capacitor
 * SQLite's query() is used for SELECT statements and run() for mutations.
 * No HTTP endpoint, URL, or remote database is involved.
 */
export async function createLocalDrizzle(
  connection?: SQLiteDBConnection,
) {
  const db = connection ?? await openLocalDatabase();

  return drizzle(
    async (query, params, method) => {
      const values = params as BindValue[];
      if (method === "run") {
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
