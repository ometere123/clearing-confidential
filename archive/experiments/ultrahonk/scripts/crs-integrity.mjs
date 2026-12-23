import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

// These pins are recovered from the checked-in, successfully verified
// experiment fixtures. They identify the exact public SRS files consumed by
// bb.js 5.3.0. The default profile and the 2^20 profile intentionally use
// different compressed G1 files despite sharing a filename.
export const ULTRAHONK_CRS_PROFILES = Object.freeze({
  'bb-default-v1': Object.freeze({
    'bn254_g1_compressed.dat': '1d03ebeb73e1a6d426e44a2ccc88b04125ca185ab9d1679817380502a723fa80',
    'bn254_g2.dat': '01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f',
    'grumpkin_g1_v2.flat.dat': '64236c9455e75aeea77a94587ea607eed2e978d2609a421d66bf10bb9698b8fd',
  }),
  'bb-srs-1048576-v1': Object.freeze({
    'bn254_g1_compressed.dat': 'f767d001dd244d42bb3863f0edc7644356ba33c662fe4fe6fb98793f8b918bd4',
    'bn254_g2.dat': '01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f',
    'grumpkin_g1_v2.flat.dat': '64236c9455e75aeea77a94587ea607eed2e978d2609a421d66bf10bb9698b8fd',
  }),
});

export function pinnedCrsDirectory(cacheRoot, profile) {
  if (!Object.hasOwn(ULTRAHONK_CRS_PROFILES, profile)) throw new TypeError('Unknown UltraHonk CRS profile');
  return path.join(cacheRoot, profile);
}

export function profileFromFixture(result, fixtureName) {
  if (result && typeof result === 'object' && Object.hasOwn(result, 'crs_profile')) {
    if (typeof result.crs_profile !== 'string' || !Object.hasOwn(ULTRAHONK_CRS_PROFILES, result.crs_profile)) {
      throw new Error('Fixture names an unsupported UltraHonk CRS profile');
    }
    return result.crs_profile;
  }
  const files = result && typeof result === 'object' && Array.isArray(result.crs_files) ? result.crs_files : [];
  const g1 = files.find((file) => file && typeof file === 'object' && file.name === 'bn254_g1_compressed.dat');
  for (const [profile, pins] of Object.entries(ULTRAHONK_CRS_PROFILES)) {
    if (g1?.sha256 === pins['bn254_g1_compressed.dat']) return profile;
  }
  // Two historical fixtures predate CRS metadata. Keep their narrowly
  // identified profile inference explicit instead of guessing for new files.
  if (fixtureName === 'fixtures-v1') return 'bb-default-v1';
  if (typeof fixtureName === 'string' && fixtureName.startsWith('fixtures-inventory-output-only-testnet-v1-')) {
    return 'bb-srs-1048576-v1';
  }
  throw new Error('Fixture does not identify a pinned UltraHonk CRS profile');
}

/** Reject an already-present stale/misdirected entry before the prover loads it. */
export function verifyExistingCrsEntries(directory, profile) {
  const pins = typeof profile === 'string' ? ULTRAHONK_CRS_PROFILES[profile] : profile;
  if (!pins || typeof pins !== 'object') throw new TypeError('Unknown UltraHonk CRS profile');
  const present = [];
  for (const [name, expected] of Object.entries(pins)) {
    const file = path.join(directory, name);
    let stat;
    try {
      stat = lstatSync(file);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue;
      throw new Error(`Unable to inspect UltraHonk CRS entry: ${name}`);
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`UltraHonk CRS file must be a regular, non-symlink file: ${name}`);
    }
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (actual !== expected) {
      throw new Error(`UltraHonk CRS SHA-256 mismatch for ${name}: expected ${expected}, received ${actual}`);
    }
    present.push(name);
  }
  return present;
}

/**
 * Fail closed unless every CRS file matches the profile used to derive this
 * circuit's verification key. This guards against stale caches that retain
 * a same-named file from another SRS size. Only filenames and hashes enter
 * diagnostics; CRS bytes are never printed.
 */
export function verifyPinnedCrsDirectory(directory, profile) {
  const pins = typeof profile === 'string' ? ULTRAHONK_CRS_PROFILES[profile] : profile;
  if (!pins || typeof pins !== 'object') throw new TypeError('Unknown UltraHonk CRS profile');
  const verified = [];
  for (const [name, expected] of Object.entries(pins)) {
    const file = path.join(directory, name);
    let stat;
    try {
      stat = lstatSync(file);
    } catch {
      throw new Error(`UltraHonk CRS file missing for ${name}; expected SHA-256 ${expected}`);
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`UltraHonk CRS file must be a regular, non-symlink file: ${name}`);
    }
    const bytes = readFileSync(file);
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) {
      throw new Error(`UltraHonk CRS SHA-256 mismatch for ${name}: expected ${expected}, received ${actual}`);
    }
    verified.push({ name, sha256: actual, bytes: bytes.length });
  }
  return verified;
}
