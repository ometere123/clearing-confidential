import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { StrKey } from "@stellar/stellar-sdk";
import path from "node:path";

const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.resolve(__dirname, "../../packages/db/migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            CLEARING_CONTRACT_ID: contract(1), SETTLEMENT_TOKEN_ID: contract(2),
            AUTH_ENC_KEY: Buffer.alloc(32, 7).toString("base64"),   // test-only key
            RELAYER_SECRET: "", EXECUTE_POLL_MS: "0",
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/apply-migrations.ts"], testTimeout: 30000 },
  };
});
