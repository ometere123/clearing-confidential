import { defineConfig } from "tsup";
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  // privacy-core is ESM-only; bundle it so the SDK's CJS entry does not require
  // an unsupported package export. The code still uses Node's crypto APIs.
  noExternal: ["@clearing-confidential/privacy-core"],
  dts: true,
  clean: true, shims: true, target: "node20", sourcemap: false,



});
