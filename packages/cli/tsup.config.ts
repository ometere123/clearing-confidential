import { defineConfig } from "tsup";
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  dts: false,
  clean: true, shims: true, target: "node20", sourcemap: false,
  noExternal: ["@clearing-confidential/fixtures"],
  banner: { js: "#!/usr/bin/env node" },
  onSuccess: "mkdir -p data && cp ../fixtures/data/reference_cases.json data/",
});
