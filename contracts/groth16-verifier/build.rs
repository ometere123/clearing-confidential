use serde_json::Value;
use std::{env, fs, path::PathBuf};

fn decimal_to_be_32(value: &str) -> [u8; 32] {
    assert!(
        !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()),
        "expected a decimal field element"
    );
    let mut out = [0u8; 32];
    for digit in value.bytes().map(|b| b - b'0') {
        let mut carry = u16::from(digit);
        for byte in out.iter_mut().rev() {
            let next = u16::from(*byte) * 10 + carry;
            *byte = (next & 0xff) as u8;
            carry = next >> 8;
        }
        assert_eq!(carry, 0, "field element exceeds 32 bytes");
    }
    out
}

fn coord(point: &Value, index: usize) -> &str {
    point[index]
        .as_str()
        .expect("coordinate must be a decimal string")
}

fn g1(point: &Value) -> [u8; 64] {
    let mut out = [0u8; 64];
    out[..32].copy_from_slice(&decimal_to_be_32(coord(point, 0)));
    out[32..].copy_from_slice(&decimal_to_be_32(coord(point, 1)));
    out
}

fn g2(point: &Value) -> [u8; 128] {
    let mut out = [0u8; 128];
    // snarkjs encodes Fq2 coordinates c0||c1; Soroban encodes c1||c0.
    for (out_index, input_index) in [(0, 1), (1, 0)] {
        out[out_index * 32..(out_index + 1) * 32]
            .copy_from_slice(&decimal_to_be_32(coord(&point[0], input_index)));
    }
    for (out_index, input_index) in [(2, 1), (3, 0)] {
        out[out_index * 32..(out_index + 1) * 32]
            .copy_from_slice(&decimal_to_be_32(coord(&point[1], input_index)));
    }
    out
}

fn array<const N: usize>(bytes: &[u8; N]) -> String {
    let values = bytes
        .iter()
        .map(|b| format!("0x{b:02x}"))
        .collect::<Vec<_>>()
        .join(",");
    format!("[{values}]")
}

fn main() {
    println!("cargo:rerun-if-env-changed=VERIFIER_VK_JSON");
    println!("cargo:rerun-if-env-changed=VERIFIER_RESOURCE_BENCH");
    let key_path = PathBuf::from(
        env::var_os("VERIFIER_VK_JSON")
            .expect("set VERIFIER_VK_JSON to the reviewed snarkjs verification key"),
    );
    println!("cargo:rerun-if-changed={}", key_path.display());
    let key: Value = serde_json::from_slice(&fs::read(&key_path).expect("read verification key"))
        .expect("parse verification key JSON");
    assert_eq!(
        key["protocol"].as_str(),
        Some("groth16"),
        "only Groth16 keys are supported"
    );
    assert_eq!(
        key["curve"].as_str(),
        Some("bn128"),
        "only BN254 keys are supported"
    );
    let public_input_count = key["nPublic"]
        .as_u64()
        .expect("verification key public-input count") as usize;
    match env::var("VERIFIER_RESOURCE_BENCH").as_deref() {
        Ok("130") => assert_eq!(
            public_input_count, 130,
            "the opt-in resource benchmark must use the 130-input synthetic key"
        ),
        Ok("packed-130") => assert_eq!(
            public_input_count, 1,
            "the packed resource benchmark must use the one-input synthetic key"
        ),
        Ok("netting-dual") => assert_eq!(
            public_input_count, 6,
            "the bounded netting-dual experiment must use the six-input experimental key"
        ),
        Ok("netting-dual-net-outputs") => assert_eq!(
            public_input_count, 9,
            "the net-output experiment must use the nine-input experimental key"
        ),
        Ok("netting-dual-inventory-output-18") => assert_eq!(
            public_input_count, 18,
            "the inventory/output experiment must use the 18-input experimental key"
        ),
        Ok(_) => panic!(
            "VERIFIER_RESOURCE_BENCH only accepts explicit values 130, packed-130, netting-dual, netting-dual-net-outputs or netting-dual-inventory-output-18"
        ),
        Err(_) => assert!(
            matches!(public_input_count, 2 | 5),
            "deployable experimental statements currently have two or five public inputs"
        ),
    }
    let ic = key["IC"].as_array().expect("verification key IC array");
    assert_eq!(
        ic.len(),
        public_input_count + 1,
        "verification key IC must bind every public input"
    );

    let alpha = g1(&key["vk_alpha_1"]);
    let beta = g2(&key["vk_beta_2"]);
    let gamma = g2(&key["vk_gamma_2"]);
    let delta = g2(&key["vk_delta_2"]);
    let ic_bytes = ic
        .iter()
        .map(g1)
        .map(|p| array(&p))
        .collect::<Vec<_>>()
        .join(",");
    let source = format!(
        "pub const VK_ALPHA: [u8; 64] = {};\npub const VK_BETA: [u8; 128] = {};\npub const VK_GAMMA: [u8; 128] = {};\npub const VK_DELTA: [u8; 128] = {};\npub const VK_IC: [[u8; 64]; {}] = [{}];\n",
        array(&alpha), array(&beta), array(&gamma), array(&delta), ic.len(), ic_bytes
    );
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR is set by Cargo"))
        .join("verification_key.rs");
    fs::write(output, source).expect("write Soroban key constants");
}
