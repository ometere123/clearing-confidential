#![no_std]

#[cfg(test)]
extern crate std;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    crypto::bls12_381::{Bls12381Fr, Bls12381G1Affine as G1, Bls12381G2Affine as G2},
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
    PointNotInSubgroup = 5,
}

const BLS12_381_FR_MODULUS: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];
const BLS12_381_FP_MODULUS: [u8; 48] = [
    0x1a, 0x01, 0x11, 0xea, 0x39, 0x7f, 0xe6, 0x9a, 0x4b, 0x1b, 0xa7, 0xb6, 0x43, 0x4b, 0xac, 0xd7,
    0x64, 0x77, 0x4b, 0x84, 0xf3, 0x85, 0x12, 0xbf, 0x67, 0x30, 0xd2, 0xa0, 0xf6, 0xb0, 0xf6, 0x24,
    0x1e, 0xab, 0xff, 0xfe, 0xb1, 0x53, 0xff, 0xff, 0xb9, 0xfe, 0xff, 0xff, 0xff, 0xff, 0xaa, 0xab,
];

#[contracttype]
#[derive(Clone)]
pub struct Groth16Proof {
    pub a: BytesN<96>,
    pub b: BytesN<192>,
    pub c: BytesN<96>,
}

#[contract]
pub struct Groth16Bls381Verifier;

#[contractimpl]
impl Groth16Bls381Verifier {
    /// Verify the fixed weighted-subset statement with the BLS12-381 key
    /// selected at build time. This candidate contract is stateless.
    pub fn verify(
        env: Env,
        proof: Groth16Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<bool, VerifyError> {
        Self::verify_inner(&env, proof, public_inputs)
    }

    /// Fail-closed entry point intended for later composition with an
    /// authorized round state transition.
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

impl Groth16Bls381Verifier {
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
            if !is_less_than_modulus(&input.to_array(), &BLS12_381_FR_MODULUS) {
                return Err(VerifyError::NonCanonicalScalar);
            }
        }

        let bls = env.crypto().bls12_381();
        let a = G1::from_bytes(proof.a);
        let b = G2::from_bytes(proof.b);
        let c = G1::from_bytes(proof.c);
        if !bls.g1_is_in_subgroup(&a) || !bls.g2_is_in_subgroup(&b) || !bls.g1_is_in_subgroup(&c) {
            return Err(VerifyError::PointNotInSubgroup);
        }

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
            for (index, input) in public_inputs.iter().enumerate() {
                bases.push_back(G1::from_bytes(BytesN::from_array(env, &VK_IC[index + 1])));
                scalars.push_back(Bls12381Fr::from_bytes(input.clone()));
            }
            vk_x = bls.g1_add(&vk_x, &bls.g1_msm(bases, scalars));
        } else {
            for (index, input) in public_inputs.iter().enumerate() {
                let scalar = Bls12381Fr::from_bytes(input.clone());
                let ic = G1::from_bytes(BytesN::from_array(env, &VK_IC[index + 1]));
                vk_x = bls.g1_add(&vk_x, &bls.g1_mul(&ic, &scalar));
            }
        }

        #[allow(clippy::arithmetic_side_effects)]
        let neg_a = -a;
        let g1_points = vec![env, neg_a, alpha, vk_x, c];
        let g2_points = vec![env, b, beta, gamma, delta];
        Ok(bls.pairing_check(g1_points, g2_points))
    }
}

fn is_less_than_modulus<const N: usize>(value: &[u8; N], modulus: &[u8; N]) -> bool {
    for index in 0..N {
        if value[index] < modulus[index] {
            return true;
        }
        if value[index] > modulus[index] {
            return false;
        }
    }
    false
}

fn is_canonical_g1(point: &[u8; 96]) -> bool {
    let x: &[u8; 48] = point[0..48].try_into().unwrap();
    let y: &[u8; 48] = point[48..96].try_into().unwrap();
    is_less_than_modulus(x, &BLS12_381_FP_MODULUS) && is_less_than_modulus(y, &BLS12_381_FP_MODULUS)
}

fn is_canonical_g2(point: &[u8; 192]) -> bool {
    point
        .as_chunks::<48>()
        .0
        .iter()
        .all(|coordinate| is_less_than_modulus(coordinate, &BLS12_381_FP_MODULUS))
}
