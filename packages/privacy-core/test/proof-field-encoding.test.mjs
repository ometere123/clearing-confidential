import assert from 'node:assert/strict';
import test from 'node:test';
import {
  join128BitFieldsIntoSha256Root,
  splitSha256RootInto128BitFields,
} from '../src/proof-field-encoding.mjs';

const hex = (bytes) => Buffer.from(bytes).toString('hex');

test('root field encoding round-trips zero, high-bit and maximum 128-bit halves', () => {
  const roots = [
    new Uint8Array(32),
    Uint8Array.from({ length: 32 }, (_, index) => (index * 73 + 19) & 255),
    new Uint8Array(32).fill(255),
  ];
  for (const root of roots) {
    const [high, low] = splitSha256RootInto128BitFields(root);
    assert.equal(high.length, 32);
    assert.equal(low.length, 32);
    assert.ok(high.subarray(0, 16).every((byte) => byte === 0));
    assert.ok(low.subarray(0, 16).every((byte) => byte === 0));
    assert.equal(hex(join128BitFieldsIntoSha256Root(high, low)), hex(root));
  }
});

test('field halves preserve big-endian root order and exact values', () => {
  const root = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
  const [high, low] = splitSha256RootInto128BitFields(root);
  assert.equal(hex(high), `00000000000000000000000000000000${hex(root.subarray(0, 16))}`);
  assert.equal(hex(low), `00000000000000000000000000000000${hex(root.subarray(16))}`);
});

test('decoder rejects over-width values and malformed byte strings', () => {
  const root = new Uint8Array(32).fill(7);
  const [high, low] = splitSha256RootInto128BitFields(root);
  const aliasedHigh = high.slice();
  aliasedHigh[0] = 1;
  assert.throws(() => join128BitFieldsIntoSha256Root(aliasedHigh, low), /below 2\^128/);
  assert.throws(() => join128BitFieldsIntoSha256Root(high, new Uint8Array(31)), /exactly 32 bytes/);
  assert.throws(() => splitSha256RootInto128BitFields(new Uint8Array(31)), /exactly 32 bytes/);
  assert.throws(() => splitSha256RootInto128BitFields('00'.repeat(32)), /exactly 32 bytes/);
});
