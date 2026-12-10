// Standalone browser bundle using Bun's native bundler (no Muse build SDK).
const result = await Bun.build({
  entrypoints: ["./client/src/main.tsx"],
  outdir: "./client/dist",
  target: "browser",
  minify: true,
  sourcemap: "external",
  splitting: false,
  naming: "[name].[ext]",
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
