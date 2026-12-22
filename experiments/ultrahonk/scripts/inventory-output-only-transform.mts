/** Deterministic public-statement reduction for the bounded inventory proof. */
export function transformInventoryOutputOnlySource(source: string): string {
  const oldSignature = 'expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32], expected_opening_root: pub [u8; 32],';
  const newSignature = 'expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128,';
  if (source.split(oldSignature).length !== 2) throw new Error('Expected the pinned four-root byte signature once');
  let result = source.replace(oldSignature, newSignature);
  const helper = 'fn root_limb(root: [u8; 32], offset: u32) -> u128 {\n    let mut packed: u128 = 0;\n    for i in 0..16 { packed = packed * 256 + root[offset + i] as u128; }\n    packed\n}\n';
  const main = 'fn main('; 
  if (result.split(main).length !== 2) throw new Error('Expected one circuit main function');
  result = result.replace(main, `${helper}${main}`);
  const inventoryAssertion = '    assert(computed_inventory_root == expected_inventory_root);\n';
  if (result.split(inventoryAssertion).length !== 2) throw new Error('Expected one inventory-root assertion');
  result = result.replace(inventoryAssertion,
    '    assert(root_limb(computed_inventory_root, 0) == expected_inventory_root_hi);\n'
    + '    assert(root_limb(computed_inventory_root, 16) == expected_inventory_root_lo);\n');
  for (const line of [
    '    assert(policy_root_hash == expected_policy_root);\n',
    '    assert(computed_accepted_root == expected_accepted_root);\n',
    '    assert(computed_opening_root == expected_opening_root);\n',
  ]) {
    if (result.split(line).length !== 2) throw new Error(`Expected one removable root assertion: ${line.trim()}`);
    result = result.replace(line, '');
  }
  if (/expected_(?:policy|accepted|opening)_root/.test(result)) throw new Error('Removed root limbs remain referenced');
  return result;
}

/**
 * Bound output variant for the fixed root-packed clearing relation. It keeps
 * the complete inventory, accepted-set and opening-attestation roots in the
 * public statement alongside the two transfer outputs. Only the policy root
 * is omitted as a separate input: it remains included in the inventory and
 * opening-root preimages and must match the contract's sealed inventory root.
 * This is a research relation, not a Soroban verifier or settlement adapter.
 */
export function transformInventoryBoundOutputSource(source: string): string {
  const oldSignature = 'expected_policy_root_hi: pub u128, expected_policy_root_lo: pub u128, expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128, expected_accepted_root_hi: pub u128, expected_accepted_root_lo: pub u128, expected_opening_root_hi: pub u128, expected_opening_root_lo: pub u128,';
  const newSignature = 'expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128, expected_accepted_root_hi: pub u128, expected_accepted_root_lo: pub u128, expected_opening_root_hi: pub u128, expected_opening_root_lo: pub u128,';
  if (source.split(oldSignature).length !== 2) throw new Error('Expected the pinned root-packed four-root signature once');
  let result = source.replace(oldSignature, newSignature);
  for (const line of [
    '    assert(root_limb(policy_root_hash, 0) == expected_policy_root_hi);\n',
    '    assert(root_limb(policy_root_hash, 16) == expected_policy_root_lo);\n',
  ]) {
    if (result.split(line).length !== 2) throw new Error(`Expected one removable policy-root assertion: ${line.trim()}`);
    result = result.replace(line, '');
  }
  if (/expected_policy_root/.test(result)) throw new Error('Removed policy-root public inputs remain referenced');
  for (const input of ['expected_inventory_root_hi', 'expected_inventory_root_lo',
    'expected_accepted_root_hi', 'expected_accepted_root_lo',
    'expected_opening_root_hi', 'expected_opening_root_lo',
    'transfer_high', 'transfer_low']) {
    if (!result.includes(input)) throw new Error(`Required bound public input is absent: ${input}`);
  }
  for (const root of ['inventory', 'accepted', 'opening']) {
    const prefix = root === 'accepted' ? 'computed_accepted_root' : root === 'opening' ? 'computed_opening_root' : 'inventory_root_hash';
    if (!result.includes(`assert(root_limb(${prefix}, 0) == expected_${root}_root_hi);`)
      || !result.includes(`assert(root_limb(${prefix}, 16) == expected_${root}_root_lo);`)) {
      throw new Error(`The ${root} root must remain bound to both public u128 limbs`);
    }
  }
  return result;
}
