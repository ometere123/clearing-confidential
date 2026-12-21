use serde_json::Value;
use std::{env, fs, path::PathBuf};

fn decimal_to_be<const N: usize>(value: &str) -> [u8; N] {
    assert!(
        !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()),
        "expected a decimal field element"
    );
    let mut out = [0u8; N];
    for digit in value.bytes().map(|byte| byte - b'0') {
        let mut carry = u16::from(digit);
        for byte in out.iter_mut().rev() {
            let next = u16::from(*byte) * 10 + carry;
            *byte = (next & 0xff) as u8;
            carry = next >> 8;
        }
        assert_eq!(carry, 0, "field element exceeds {N} bytes");
    }
    out
}

fn coordinate(point: &Value, index: usize) -> &str {
    point[index]
        .as_str()
        .expect("verification-key coordinate must be a decimal string")
}

fn g1(point: &Value) -> [u8; 96] {
    let mut out = [0u8; 96];
    out[..48].copy_from_slice(&decimal_to_be::<48>(coordinate(point, 0)));
    out[48..].copy_from_slice(&decimal_to_be::<48>(coordinate(point, 1)));
    out
}

fn g2(point: &Value) -> [u8; 192] {
    let mut out = [0u8; 192];
    // snarkjs uses Fq2 c0||c1; the Soroban SDK host encoding uses c1||c0.
    for (output_index, input_index) in [(0, 1), (1, 0)] {
        out[output_index * 48..(output_index + 1) * 48]
            .copy_from_slice(&decimal_to_be::<48>(coordinate(&point[0], input_index)));
    }
    for (output_index, input_index) in [(2, 1), (3, 0)] {
        out[output_index * 48..(output_index + 1) * 48]
            .copy_from_slice(&decimal_to_be::<48>(coordinate(&point[1], input_index)));
    }
    out
}

fn array<const N: usize>(bytes: &[u8; N]) -> String {
    let values = bytes
        .iter()
        .map(|byte| format!("0x{byte:02x}"))
        .collect::<Vec<_>>()
        .join(",");
    format!("[{values}]")
}

fn main() {
    println!("cargo:rerun-if-env-changed=VERIFIER_VK_JSON");
    println!("cargo:rerun-if-env-changed=VERIFIER_RESOURCE_BENCH");
    let key_path = PathBuf::from(
        env::var_os("VERIFIER_VK_JSON")
            .expect("set VERIFIER_VK_JSON to the BLS12-381 snarkjs verification key"),
    );
    println!("cargo:rerun-if-changed={}", key_path.display());
    let key: Value = serde_json::from_slice(&fs::read(&key_path).expect("read verification key"))
        .expect("parse verification key JSON");
    assert_eq!(key["protocol"].as_str(), Some("groth16"));
    assert_eq!(key["curve"].as_str(), Some("bls12381"));
    let public_input_count = key["nPublic"]
        .as_u64()
        .expect("verification-key public-input count") as usize;
    match env::var("VERIFIER_RESOURCE_BENCH").as_deref() {
        Ok("130") => assert_eq!(
            public_input_count, 130,
            "the opt-in resource benchmark must use the 130-input synthetic key"
        ),
        Ok("packed-130") => assert_eq!(
            public_input_count, 1,
            "the packed resource benchmark must use the one-input synthetic key"
        ),
        Ok(_) => panic!(
            "VERIFIER_RESOURCE_BENCH only accepts explicit values 130 or packed-130"
        ),
        Err(_) => assert_eq!(
            public_input_count, 5,
            "the deployable experimental statement has five public inputs"
        ),
    }
    let ic = key["IC"].as_array().expect("verification-key IC array");
    assert_eq!(ic.len(), public_input_count + 1);

    let alpha = g1(&key["vk_alpha_1"]);
    let beta = g2(&key["vk_beta_2"]);
    let gamma = g2(&key["vk_gamma_2"]);
    let delta = g2(&key["vk_delta_2"]);
    let ic_bytes = ic
        .iter()
        .map(g1)
        .map(|point| array(&point))
        .collect::<Vec<_>>()
        .join(",");
    let source = format!(
        "pub const VK_ALPHA: [u8; 96] = {};\npub const VK_BETA: [u8; 192] = {};\npub const VK_GAMMA: [u8; 192] = {};\npub const VK_DELTA: [u8; 192] = {};\npub const VK_IC: [[u8; 96]; {}] = [{}];\n",
        array(&alpha), array(&beta), array(&gamma), array(&delta), ic.len(), ic_bytes
    );
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR is set by Cargo"))
        .join("verification_key.rs");
    fs::write(output, source).expect("write Soroban BLS12-381 key constants");
}
