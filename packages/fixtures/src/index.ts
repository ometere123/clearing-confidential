import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FixtureCase } from "./core";
export * from "./core";

const here = fileURLToPath(new URL(".", import.meta.url));
export function loadReferenceCases(): FixtureCase[] {
  return JSON.parse(readFileSync(`${here}../data/reference_cases.json`, "utf8")).cases;
}
