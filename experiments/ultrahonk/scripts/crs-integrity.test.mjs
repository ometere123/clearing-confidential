import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pinnedCrsDirectory, profileFromFixture, verifyExistingCrsEntries, verifyPinnedCrsDirectory, ULTRAHONK_CRS_PROFILES } from './crs-integrity.mjs';

function withTempDirectory(run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'cc-crs-integrity-'));
  try { run(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
}

test('profile pins distinguish default and 2^20 BN254 G1 files', () => {
  assert.notEqual(
    ULTRAHONK_CRS_PROFILES['bb-default-v1']['bn254_g1_compressed.dat'],
    ULTRAHONK_CRS_PROFILES['bb-srs-1048576-v1']['bn254_g1_compressed.dat'],
  );
  for (const profile of Object.values(ULTRAHONK_CRS_PROFILES)) {
    assert.equal(Object.keys(profile).length, 3);
    for (const digest of Object.values(profile)) assert.match(digest, /^[0-9a-f]{64}$/);
  }
});

test('profile cache directories are isolated and can be recovered from old fixture hashes', () => {
  const root = path.join(os.tmpdir(), 'cc-crs-cache');
  assert.notEqual(pinnedCrsDirectory(root, 'bb-default-v1'), pinnedCrsDirectory(root, 'bb-srs-1048576-v1'));
  assert.equal(profileFromFixture({ crs_files: [
    { name: 'bn254_g1_compressed.dat', sha256: '1d03ebeb73e1a6d426e44a2ccc88b04125ca185ab9d1679817380502a723fa80' },
  ] }), 'bb-default-v1');
  assert.equal(profileFromFixture({ crs_files: [
    { name: 'bn254_g1_compressed.dat', sha256: 'f767d001dd244d42bb3863f0edc7644356ba33c662fe4fe6fb98793f8b918bd4' },
  ] }), 'bb-srs-1048576-v1');
  assert.equal(profileFromFixture({}, 'fixtures-v1'), 'bb-default-v1');
  assert.equal(profileFromFixture({}, 'fixtures-inventory-output-only-testnet-v1-ce1cf53bf603'), 'bb-srs-1048576-v1');
  assert.throws(() => profileFromFixture({ crs_profile: 'unknown' }, 'fixtures-v1'), /unsupported.*profile/);
  assert.throws(() => profileFromFixture({ crs_files: [] }), /does not identify/);
});

test('accepts a complete matching profile and returns only public file metadata', () => {
  withTempDirectory((directory) => {
    const bytes = Buffer.from('public test CRS fixture');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const profile = { 'a.dat': digest, 'b.dat': digest };
    writeFileSync(path.join(directory, 'a.dat'), bytes);
    writeFileSync(path.join(directory, 'b.dat'), bytes);
    assert.deepEqual(verifyPinnedCrsDirectory(directory, profile), [
      { name: 'a.dat', sha256: digest, bytes: bytes.length },
      { name: 'b.dat', sha256: digest, bytes: bytes.length },
    ]);
  });
});

test('rejects stale same-named CRS before proof/VK generation', () => {
  withTempDirectory((directory) => {
    writeFileSync(path.join(directory, 'bn254_g1_compressed.dat'), 'wrong-profile');
    const profile = { 'bn254_g1_compressed.dat': 'a'.repeat(64) };
    assert.throws(
      () => verifyPinnedCrsDirectory(directory, profile),
      /SHA-256 mismatch.*expected a{64}, received [0-9a-f]{64}/,
    );
    assert.throws(
      () => verifyExistingCrsEntries(directory, profile),
      /SHA-256 mismatch.*expected a{64}, received [0-9a-f]{64}/,
    );
  });
});

test('allows an empty profile cache to be populated by Barretenberg', () => {
  withTempDirectory((directory) => {
    assert.deepEqual(verifyExistingCrsEntries(directory, { 'not-yet-downloaded.dat': 'a'.repeat(64) }), []);
  });
});

test('rejects missing and symlinked CRS files', () => {
  withTempDirectory((directory) => {
    const profile = { 'missing.dat': 'a'.repeat(64) };
    assert.throws(() => verifyPinnedCrsDirectory(directory, profile), /file missing/);
    const target = path.join(directory, 'target.dat');
    const link = path.join(directory, 'link.dat');
    writeFileSync(target, 'x');
    symlinkSync(target, link);
    assert.throws(() => verifyPinnedCrsDirectory(directory, { 'link.dat': 'a'.repeat(64) }), /non-symlink/);
  });
});

test('rejects directories in place of CRS files', () => {
  withTempDirectory((directory) => {
    mkdirSync(path.join(directory, 'directory.dat'));
    assert.throws(() => verifyPinnedCrsDirectory(directory, { 'directory.dat': 'a'.repeat(64) }), /regular, non-symlink/);
  });
});
