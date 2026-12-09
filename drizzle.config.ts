import { defineConfig } from "drizzle-kit";
export default defineConfig({
  schema: "./server/src/schema.ts",
  dialect: "sqlite",
  dbCredentials: { url: process.env.SALEO_DATABASE_PATH ?? "./data/saleo.sqlite" },
  strict: true,
  verbose: true,
});
