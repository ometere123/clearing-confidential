#![no_std]

#[cfg(test)]
extern crate std;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    crypto::bn254::{Bn254Fr, Bn254G1Affine as G1, Bn254G2Affine as G2},
    vec, BytesN, Env, Vec,
};

include!(concat!(env!("OUT_DIR"), "/verification_key.rs"));

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VerifyError {
    PublicInputCount = 1,
    InvalidProof = 2,
    NonCanonicalScalar = 3,
    NonCanonicalPoint = 4,
}

// Canonical big-endian encodings for the alt_bn128 scalar and base fields.
// Rejecting aliases before the host conversion makes each public statement
// and point encoding unique.
const BN254_FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];
const BN254_FP_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca, 0x8d, 0x3c, 0x20, 0x8c, 0x16, 0xd8, 0x7c, 0xfd, 0x47,
];

#[contracttype]
#[derive(Clone)]
pub struct Groth16Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contract]
pub struct Groth16Verifier;

#[contractimpl]
impl Groth16Verifier {
    /// Verify the circuit statement selected at build time. The embedded
    /// verification key fixes the public-input count and statement semantics.
    ///
    /// The contract is stateless: it does not authorize or settle obligations.
    pub fn verify(
        env: Env,
        proof: Groth16Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<bool, VerifyError> {
        Self::verify_inner(&env, proof, public_inputs)
    }

    /// Revert with `InvalidProof` if verification fails. This is the fail-closed
    /// entry point suitable for composing with an authorized state transition.
    pub fn require_valid(
        env: Env,
        proof: Groth16Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<(), VerifyError> {
        if Self::verify_inner(&env, proof, public_inputs)? {
            Ok(())
        } else {
            Err(VerifyError::InvalidProof)
        }
    }
}

#[cfg(test)]
mod test;

impl Groth16Verifier {
    fn verify_inner(
        env: &Env,
        proof: Groth16Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<bool, VerifyError> {
        if public_inputs.len() as usize != VK_IC.len() - 1 {
            return Err(VerifyError::PublicInputCount);
        }

        if !is_canonical_g1(&proof.a.to_array())
            || !is_canonical_g2(&proof.b.to_array())
            || !is_canonical_g1(&proof.c.to_array())
        {
            return Err(VerifyError::NonCanonicalPoint);
        }
        for input in public_inputs.iter() {
            if !is_less_than_modulus(&input.to_array(), &BN254_FR_MODULUS) {
                return Err(VerifyError::NonCanonicalScalar);
            }
        }

        let bn = env.crypto().bn254();
        let alpha = G1::from_bytes(BytesN::from_array(env, &VK_ALPHA));
        let beta = G2::from_bytes(BytesN::from_array(env, &VK_BETA));
        let gamma = G2::from_bytes(BytesN::from_array(env, &VK_GAMMA));
        let delta = G2::from_bytes(BytesN::from_array(env, &VK_DELTA));
        let mut vk_x = G1::from_bytes(BytesN::from_array(env, &VK_IC[0]));

        // Soroban's native MSM is cheaper for wide public statements. Keep
        // the measured two-input path; benchmark the five-input case too.
        if public_inputs.len() >= 5 {
            let mut bases = Vec::new(env);
            let mut scalars = Vec::new(env);
            for (i, input) in public_inputs.iter().enumerate() {
                bases.push_back(G1::from_bytes(BytesN::from_array(env, &VK_IC[i + 1])));
                scalars.push_back(Bn254Fr::from_bytes(input));
            }
            vk_x = bn.g1_add(&vk_x, &bn.g1_msm(bases, scalars));
        } else {
            for (i, input) in public_inputs.iter().enumerate() {
                let scalar = Bn254Fr::from_bytes(input);
                let ic = G1::from_bytes(BytesN::from_array(env, &VK_IC[i + 1]));
                vk_x = bn.g1_add(&vk_x, &bn.g1_mul(&ic, &scalar));
            }
        }

        let a = G1::from_bytes(proof.a);
        let b = G2::from_bytes(proof.b);
        let c = G1::from_bytes(proof.c);
        #[allow(clippy::arithmetic_side_effects)]
        let neg_a = -a;

        // e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1.
        let g1_points = vec![env, neg_a, alpha, vk_x, c];
        let g2_points = vec![env, b, beta, gamma, delta];
        Ok(bn.pairing_check(g1_points, g2_points))
    }
}

fn is_less_than_modulus(value: &[u8; 32], modulus: &[u8; 32]) -> bool {
    for index in 0..32 {
        if value[index] < modulus[index] {
            return true;
        }
        if value[index] > modulus[index] {
            return false;
        }
    }
    false
}

fn is_canonical_g1(point: &[u8; 64]) -> bool {
    let x: &[u8; 32] = point[0..32].try_into().unwrap();
    let y: &[u8; 32] = point[32..64].try_into().unwrap();
    is_less_than_modulus(x, &BN254_FP_MODULUS) && is_less_than_modulus(y, &BN254_FP_MODULUS)
}

fn is_canonical_g2(point: &[u8; 128]) -> bool {
    for coordinate in point.as_chunks::<32>().0 {
        if !is_less_than_modulus(coordinate, &BN254_FP_MODULUS) {
            return false;
        }
    }
    true
}
