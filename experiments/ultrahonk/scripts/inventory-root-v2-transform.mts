/** Rewrite the fixed-four V1 root fan-out into the contract's bounded V2 codec. */
export function transformInventoryBoundOutputV2Source(source: string): string {
  const inventoryMatch = source.match(/let mut inventory_root: \[u8; ([0-9]+)\] = \[([0-9,]+)\];/);
  if (!inventoryMatch) throw new Error('Expected one generated inventory-root byte preimage');
  const inventoryLength = Number(inventoryMatch[1]);
  const initialInventory = inventoryMatch[2]!.split(',').map((value) => Number(value));
  if (initialInventory.length !== inventoryLength || initialInventory.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
    throw new Error('Generated inventory-root preimage is malformed');
  }
  const inventoryDomain = Buffer.from('CC-ROUND-INVENTORY-V1', 'ascii');
  if (!Buffer.from(initialInventory.slice(0, inventoryDomain.length)).equals(inventoryDomain)) {
    throw new Error('Generated inventory root uses an unexpected domain');
  }
  const policyOffsetMatch = source.match(/inventory_root\[([0-9]+) \+ i\] = policy_root_hash\[i\]/);
  if (!policyOffsetMatch) throw new Error('Could not locate the generated inventory policy-root offset');
  const policyOffset = Number(policyOffsetMatch[1]);
  if (policyOffset <= inventoryDomain.length || policyOffset + 36 > initialInventory.length) {
    throw new Error('Generated inventory root has invalid context offsets');
  }
  const v1Context = initialInventory.slice(inventoryDomain.length, policyOffset);
  // V1 encodes the contract Address and round BytesN as 40-byte XDR ScVals.
  // V2 uses the network and contract XDR plus the raw 32-byte round ID.
  if (v1Context.length !== 112) throw new Error('Generated V1 contract context has an unexpected XDR shape');
  const context = [...v1Context.slice(0, 72), ...v1Context.slice(80)];
  const expiry = initialInventory.slice(policyOffset + 32, policyOffset + 36);
  if (context.length < 32 || expiry.length !== 4) throw new Error('Generated inventory context is incomplete');

  const acceptedDomain = [...Buffer.from('CC-ROUND-ACCEPTED-SET-V2-BOUNDED4', 'ascii')];
  const openingDomain = [...Buffer.from('CC-OPENING-ATTESTATION-ROOT-V2-BOUNDED4', 'ascii')];
  const acceptedPrefix = [...acceptedDomain, ...context, ...Array(64).fill(0), ...expiry, ...Array(8).fill(0)];
  const openingPrefix = [...openingDomain, ...context, ...Array(96).fill(0), ...expiry, ...Array(8).fill(0), ...Array(128).fill(0)];
  const acceptedPolicyOffset = acceptedDomain.length + context.length;
  const acceptedInventoryOffset = acceptedPolicyOffset + 32;
  const acceptedDeclaredOffset = acceptedInventoryOffset + 36;
  const acceptedCountOffset = acceptedDeclaredOffset + 4;
  const openingPolicyOffset = openingDomain.length + context.length;
  const openingInventoryOffset = openingPolicyOffset + 32;
  const openingAcceptedOffset = openingInventoryOffset + 32;
  const openingDeclaredOffset = openingAcceptedOffset + 36;
  const openingCountOffset = openingDeclaredOffset + 4;
  const openingSlotsOffset = openingCountOffset + 4;
  const literal = (values: number[]) => values.join(',');
  const countAssignments = (array: string, offset: number, expression: string) =>
    [0, 1, 2, 3].map((byte) => '    ' + array + '[' + (offset + byte) + '] = ((' + expression + ') >> ' + (24 - byte * 8) + ') as u8;').join('\n');

  const rootsCode = [
    '    let mut accepted_count_v2: u32 = 0;',
    '    for i in 0..4 { if accepted[i] { accepted_count_v2 = accepted_count_v2 + 1; } }',
    '    let mut accepted_root_v2_input: [u8; ' + acceptedPrefix.length + '] = [' + literal(acceptedPrefix) + '];',
    '    for i in 0..32 {',
    '        accepted_root_v2_input[' + acceptedPolicyOffset + ' + i] = policy_root_hash[i];',
    '        accepted_root_v2_input[' + acceptedInventoryOffset + ' + i] = inventory_root_hash[i];',
    '    }',
    countAssignments('accepted_root_v2_input', acceptedDeclaredOffset, 'record_count as u32'),
    countAssignments('accepted_root_v2_input', acceptedCountOffset, 'accepted_count_v2'),
    '    let accepted_root_v2_hash = fixed_sha256(accepted_root_v2_input);',
    '    let mut opening_root_v2_input: [u8; ' + openingPrefix.length + '] = [' + literal(openingPrefix) + '];',
    '    for i in 0..32 {',
    '        opening_root_v2_input[' + openingPolicyOffset + ' + i] = policy_root_hash[i];',
    '        opening_root_v2_input[' + openingInventoryOffset + ' + i] = inventory_root_hash[i];',
    '        opening_root_v2_input[' + openingAcceptedOffset + ' + i] = accepted_root_v2_hash[i];',
    '    }',
    countAssignments('opening_root_v2_input', openingDeclaredOffset, 'record_count as u32'),
    countAssignments('opening_root_v2_input', openingCountOffset, 'accepted_count_v2'),
    '    for i in 0..4 {',
    '        if accepted[i] {',
    '            for j in 0..32 { opening_root_v2_input[' + openingSlotsOffset + ' + i * 32 + j] = opening_attestation_digests[i][j]; }',
    '        } else {',
    '            for j in 0..32 { assert(opening_attestation_digests[i][j] == 0); }',
    '        }',
    '    }',
    '    let opening_root_v2_hash = fixed_sha256(opening_root_v2_input);',
    '',
  ].join('\n');
  const rootStartMarker = '    let mut accepted_root_0:';
  const rootEndMarker = '    let record_id_hash_0 = fixed_sha256(record_id_0); let record_id_hash_1 = fixed_sha256(record_id_1);';
  if (source.split(rootStartMarker).length !== 2 || source.split(rootEndMarker).length !== 2) {
    throw new Error('Expected the pinned generated accepted/opening root block once');
  }
  let result = source.replace(source.slice(source.indexOf(rootStartMarker), source.indexOf(rootEndMarker)), rootsCode);
  const publicSignature = 'expected_policy_root_hi: pub u128, expected_policy_root_lo: pub u128, expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128, expected_accepted_root_hi: pub u128, expected_accepted_root_lo: pub u128, expected_opening_root_hi: pub u128, expected_opening_root_lo: pub u128,';
  const compactSignature = 'expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128, expected_accepted_root_hi: pub u128, expected_accepted_root_lo: pub u128, expected_opening_root_hi: pub u128, expected_opening_root_lo: pub u128,';
  if (result.split(publicSignature).length !== 2) throw new Error('Expected the pinned root-packed public signature once');
  result = result.replace(publicSignature, compactSignature);
  const oldAssertions = [
    '    assert(root_limb(policy_root_hash, 0) == expected_policy_root_hi);\n',
    '    assert(root_limb(policy_root_hash, 16) == expected_policy_root_lo);\n',
    '    assert(root_limb(inventory_root_hash, 0) == expected_inventory_root_hi);\n',
    '    assert(root_limb(inventory_root_hash, 16) == expected_inventory_root_lo);\n',
  ].join('');
  if (result.split(oldAssertions).length !== 2) throw new Error('Expected the pinned policy/inventory public assertions once');
  result = result.replace(oldAssertions,
    '    assert(root_limb(inventory_root_hash, 0) == expected_inventory_root_hi);\n'
    + '    assert(root_limb(inventory_root_hash, 16) == expected_inventory_root_lo);\n');
  const selectionStart = result.indexOf('    let computed_accepted_root_matches_0 =');
  const outputMarker = '    assert(transfer_high <= 10 & transfer_low <= 10);';
  const selectionEnd = result.indexOf(outputMarker);
  if (selectionStart < 0 || selectionEnd <= selectionStart) throw new Error('Expected the pinned accepted-mask root selector block');
  result = result.slice(0, selectionStart)
    + '    assert(root_limb(accepted_root_v2_hash, 0) == expected_accepted_root_hi);\n'
    + '    assert(root_limb(accepted_root_v2_hash, 16) == expected_accepted_root_lo);\n'
    + '    assert(root_limb(opening_root_v2_hash, 0) == expected_opening_root_hi);\n'
    + '    assert(root_limb(opening_root_v2_hash, 16) == expected_opening_root_lo);\n'
    + result.slice(selectionEnd);
  if (/computed_(?:accepted|opening)_root_matches_|expected_policy_root|accepted_root_[0-9]+_hash|opening_root_[0-9]+_hash/.test(result)) {
    throw new Error('V1 subset root code or removed policy public limbs remain in the V2 circuit');
  }
  return result;
}
