export declare const ULTRAHONK_CRS_PROFILES: Readonly<Record<string, Readonly<Record<string, string>>>>;
export declare function pinnedCrsDirectory(cacheRoot: string, profile: string): string;
export declare function profileFromFixture(result: unknown, fixtureName?: string): string;
export declare function verifyExistingCrsEntries(directory: string, profile: string | Readonly<Record<string, string>>): string[];
export declare function verifyPinnedCrsDirectory(
  directory: string,
  profile: string | Readonly<Record<string, string>>,
): Array<{ name: string; sha256: string; bytes: number }>;
