use super::{
    Groth16Bls381Verifier, Groth16Proof, VerifyError, BLS12_381_FP_MODULUS, BLS12_381_FR_MODULUS,
    VK_ALPHA,
};
use soroban_sdk::{BytesN, Env, Vec};
use std::{
    env,
    panic::{catch_unwind, AssertUnwindSafe},
    path::PathBuf,
};

fn fixture_path(name: &str) -> PathBuf {
    let directory = env::var_os("VERIFIER_PROOF_FIXTURE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../experiments/groth16-bls381/fixtures")
        });
    directory.join(name)
}

fn load_proof(env: &Env) -> Groth16Proof {
    let raw =
        std::fs::read(fixture_path("valid-proof.bin")).expect("read BLS verifier proof fixture");
    Groth16Proof {
        a: BytesN::from_array(env, raw[0..96].try_into().unwrap()),
        b: BytesN::from_array(env, raw[96..288].try_into().unwrap()),
        c: BytesN::from_array(env, raw[288..384].try_into().unwrap()),
    }
}

fn prepare_benchmark_env(env: &Env) {
    if super::VK_IC.len() == 131 {
        env.cost_estimate().budget().reset_unlimited();
    }
}

fn public_inputs(env: &Env) -> Vec<BytesN<32>> {
    let raw = std::fs::read(fixture_path("public-inputs.bin"))
        .expect("read BLS verifier public-input fixture");
    let (chunks, remainder) = raw.as_slice().as_chunks::<32>();
    assert!(remainder.is_empty());
    let mut inputs = Vec::new(env);
    for chunk in chunks {
        inputs.push_back(BytesN::from_array(env, chunk));
    }
    inputs
}

#[test]
fn valid_bls_proof_passes_and_changed_statement_fails_closed() {
    let env = Env::default();
    prepare_benchmark_env(&env);
    let proof = load_proof(&env);
    let correct = public_inputs(&env);
    assert_eq!(
        Groth16Bls381Verifier::verify(env.clone(), proof.clone(), correct.clone()),
        Ok(true)
    );

    let env = Env::default();
    prepare_benchmark_env(&env);
    let proof = load_proof(&env);
    let correct = public_inputs(&env);
    let last = correct.len() - 1;
    let selected = correct.get(last).unwrap().to_array();
    let mut changed = correct;
    changed.set(last, BytesN::from_array(&env, &decrement_be(&selected)));
    assert_eq!(
        Groth16Bls381Verifier::verify(env, proof, changed),
        Ok(false)
    );

    let env = Env::default();
    prepare_benchmark_env(&env);
    let proof = load_proof(&env);
    let correct = public_inputs(&env);
    let last = correct.len() - 1;
    let selected = correct.get(last).unwrap().to_array();
    let mut changed = correct;
    changed.set(last, BytesN::from_array(&env, &decrement_be(&selected)));
    assert_eq!(
        Groth16Bls381Verifier::require_valid(env, proof, changed),
        Err(VerifyError::InvalidProof)
    );
}

#[test]
fn valid_proof_host_cost_experiment() {
    if matches!(super::VK_IC.len(), 2 | 131) {
        let mut cpu_samples = std::vec::Vec::new();
        let mut memory_samples = std::vec::Vec::new();
        for _ in 0..3 {
            let env = Env::default();
            prepare_benchmark_env(&env);
            let proof = load_proof(&env);
            let inputs = public_inputs(&env);
            let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
            let memory_before = env.cost_estimate().budget().memory_bytes_cost();
            assert_eq!(
                Groth16Bls381Verifier::verify(env.clone(), proof, inputs),
                Ok(true)
            );
            cpu_samples.push(env.cost_estimate().budget().cpu_instruction_cost() - cpu_before);
            memory_samples.push(env.cost_estimate().budget().memory_bytes_cost() - memory_before);
        }
        let encoding = if super::VK_IC.len() == 2 {
            "one packed public field"
        } else {
            "130 public fields"
        };
        std::println!("TEST-ONLY Groth16/BLS12-381 {encoding} Soroban host-model samples: CPU {cpu_samples:?}; memory {memory_samples:?}");
        return;
    }
    let env = Env::default();
    let proof = load_proof(&env);
    let inputs = public_inputs(&env);
    let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
    let memory_before = env.cost_estimate().budget().memory_bytes_cost();
    assert_eq!(
        Groth16Bls381Verifier::verify(env.clone(), proof, inputs),
        Ok(true)
    );
    let cpu = env.cost_estimate().budget().cpu_instruction_cost() - cpu_before;
    let memory = env.cost_estimate().budget().memory_bytes_cost() - memory_before;
    std::println!(
        "BLS12-381 Soroban host-model cost: {cpu} CPU instructions, {memory} memory bytes"
    );
}

#[test]
fn public_130_input_exceeds_default_host_budget() {
    if super::VK_IC.len() != 131 {
        return;
    }
    let env = Env::default();
    env.cost_estimate().budget().reset_default();
    let proof = load_proof(&env);
    let inputs = public_inputs(&env);
    let result = catch_unwind(AssertUnwindSafe(|| {
        Groth16Bls381Verifier::verify(env.clone(), proof, inputs)
    }));
    assert!(
        result.is_err(),
        "130-input proof unexpectedly fit the 100M default host budget"
    );
}

#[test]
fn packed_130_input_fits_default_host_budget() {
    if super::VK_IC.len() != 2 {
        return;
    }
    let env = Env::default();
    assert_eq!(
        Groth16Bls381Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
        Ok(true)
    );
}

#[test]
fn malformed_public_input_count_is_rejected() {
    let env = Env::default();
    assert_eq!(
        Groth16Bls381Verifier::verify(env.clone(), load_proof(&env), Vec::new(&env)),
        Err(VerifyError::PublicInputCount)
    );
}

#[test]
fn altered_subgroup_point_fails_closed() {
    let env = Env::default();
    prepare_benchmark_env(&env);
    let valid = load_proof(&env);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &VK_ALPHA),
    };
    let inputs = public_inputs(&env);
    assert_eq!(
        Groth16Bls381Verifier::verify(env, altered, inputs),
        Ok(false)
    );

    let env = Env::default();
    prepare_benchmark_env(&env);
    let valid = load_proof(&env);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &VK_ALPHA),
    };
    let result_inputs = public_inputs(&env);
    assert_eq!(
        Groth16Bls381Verifier::require_valid(env, altered, result_inputs),
        Err(VerifyError::InvalidProof)
    );
}

#[test]
fn noncanonical_public_scalar_is_rejected() {
    let env = Env::default();
    let mut inputs = public_inputs(&env);
    inputs.set(0, BytesN::from_array(&env, &BLS12_381_FR_MODULUS));
    let proof = load_proof(&env);
    assert_eq!(
        Groth16Bls381Verifier::verify(env, proof, inputs),
        Err(VerifyError::NonCanonicalScalar)
    );
}

#[test]
fn noncanonical_point_coordinate_is_rejected() {
    let env = Env::default();
    let valid = load_proof(&env);
    let mut bad_c = valid.c.to_array();
    bad_c[0..48].copy_from_slice(&BLS12_381_FP_MODULUS);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &bad_c),
    };
    let inputs = public_inputs(&env);
    assert_eq!(
        Groth16Bls381Verifier::verify(env, altered, inputs),
        Err(VerifyError::NonCanonicalPoint)
    );
}

fn decrement_be(input: &[u8; 32]) -> [u8; 32] {
    let mut value = *input;
    for byte in value.iter_mut().rev() {
        if *byte != 0 {
            *byte -= 1;
            break;
        }
        *byte = 0xff;
    }
    value
}
