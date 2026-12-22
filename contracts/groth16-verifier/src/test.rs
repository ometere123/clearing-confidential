use super::{
    Groth16Proof, Groth16Verifier, VerifyError, BN254_FP_MODULUS, BN254_FR_MODULUS, VK_ALPHA,
};
use soroban_sdk::{BytesN, Env, Vec};
use std::{env, path::PathBuf};

fn fixture_path(name: &str) -> PathBuf {
    if let Some(directory) = env::var_os("VERIFIER_PROOF_FIXTURE_DIR") {
        return PathBuf::from(directory).join(name);
    }
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../experiments/groth16");
    if super::VK_IC.len() == 3 {
        root.join("fixtures").join(name)
    } else {
        root.join("weighted-subset/fixtures").join(name)
    }
}

fn load_proof(env: &Env) -> Groth16Proof {
    let raw = std::fs::read(fixture_path("valid-proof.bin")).expect("read Groth16 proof fixture");
    Groth16Proof {
        a: BytesN::from_array(env, raw[0..64].try_into().unwrap()),
        b: BytesN::from_array(env, raw[64..192].try_into().unwrap()),
        c: BytesN::from_array(env, raw[192..256].try_into().unwrap()),
    }
}

fn public_inputs(env: &Env) -> Vec<BytesN<32>> {
    let raw = std::fs::read(fixture_path("public-inputs.bin"))
        .expect("read Groth16 public-input fixture");
    let mut inputs = Vec::new(env);
    let (chunks, remainder) = raw.as_chunks::<32>();
    assert!(
        remainder.is_empty(),
        "public-input fixture must contain whole scalars"
    );
    for chunk in chunks {
        inputs.push_back(BytesN::from_array(env, chunk));
    }
    inputs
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

#[test]
fn valid_proof_passes_and_changed_statement_fails_closed() {
    let env = Env::default();
    let proof = load_proof(&env);
    let correct = public_inputs(&env);
    assert_eq!(
        Groth16Verifier::verify(env.clone(), proof.clone(), correct.clone()),
        Ok(true)
    );

    let env = Env::default();
    let proof = load_proof(&env);
    let correct = public_inputs(&env);
    let last = correct.len() - 1;
    let selected: [u8; 32] = correct.get(last).unwrap().to_array();
    let mut changed = correct;
    changed.set(last, BytesN::from_array(&env, &decrement_be(&selected)));
    assert_eq!(Groth16Verifier::verify(env, proof, changed), Ok(false));

    let env = Env::default();
    let proof = load_proof(&env);
    let correct = public_inputs(&env);
    let last = correct.len() - 1;
    let selected: [u8; 32] = correct.get(last).unwrap().to_array();
    let mut changed = correct;
    changed.set(last, BytesN::from_array(&env, &decrement_be(&selected)));
    assert_eq!(
        Groth16Verifier::require_valid(env, proof, changed),
        Err(VerifyError::InvalidProof)
    );
}

#[test]
fn weighted_subset_proof_host_cost_experiment() {
    // CI also exercises the original two-public-input amount-cap fixture in
    // this same crate. Only emit the weighted-cost observation for its
    // six-entry weighted-subset key.
    if super::VK_IC.len() != 6 {
        return;
    }
    let env = Env::default();
    let proof = load_proof(&env);
    let inputs = public_inputs(&env);
    let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
    let memory_before = env.cost_estimate().budget().memory_bytes_cost();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), proof, inputs),
        Ok(true)
    );
    let cpu = env.cost_estimate().budget().cpu_instruction_cost() - cpu_before;
    let memory = env.cost_estimate().budget().memory_bytes_cost() - memory_before;
    std::println!("Groth16/BN254 weighted-clearing Soroban host-model cost: {cpu} CPU instructions, {memory} memory bytes");
}

#[test]
fn bounded_netting_dual_proof_host_cost_experiment() {
    // The three-cycle optimality candidate has six public inputs; the generic
    // verifier is configured from its fixture key for this experiment only.
    if super::VK_IC.len() != 7 {
        return;
    }
    let mut cpu_samples = std::vec::Vec::new();
    let mut memory_samples = std::vec::Vec::new();
    for _ in 0..3 {
        let env = Env::default();
        let proof = load_proof(&env);
        let inputs = public_inputs(&env);
        let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
        let memory_before = env.cost_estimate().budget().memory_bytes_cost();
        assert_eq!(
            Groth16Verifier::verify(env.clone(), proof, inputs),
            Ok(true)
        );
        cpu_samples.push(env.cost_estimate().budget().cpu_instruction_cost() - cpu_before);
        memory_samples.push(env.cost_estimate().budget().memory_bytes_cost() - memory_before);
    }
    std::println!("TEST-ONLY Groth16/BN254 bounded netting-dual Soroban host-model samples: CPU {cpu_samples:?}; memory {memory_samples:?}");
}

#[test]
fn bounded_netting_dual_proof_fits_default_host_budget() {
    if super::VK_IC.len() != 7 {
        return;
    }
    let env = Env::default();
    env.cost_estimate().budget().reset_default();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
        Ok(true)
    );
}

#[test]
fn net_output_statement_host_cost_experiment() {
    if super::VK_IC.len() != 10 {
        return;
    }
    let mut cpu_samples = std::vec::Vec::new();
    let mut memory_samples = std::vec::Vec::new();
    for _ in 0..3 {
        let env = Env::default();
        let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
        let memory_before = env.cost_estimate().budget().memory_bytes_cost();
        assert_eq!(
            Groth16Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
            Ok(true)
        );
        cpu_samples.push(env.cost_estimate().budget().cpu_instruction_cost() - cpu_before);
        memory_samples.push(env.cost_estimate().budget().memory_bytes_cost() - memory_before);
    }
    std::println!("Groth16/BN254 fixed four-edge net-output statement (9 public inputs) host-model samples: CPU {cpu_samples:?}; memory {memory_samples:?}");
}

#[test]
fn net_output_statement_fits_default_host_budget() {
    if super::VK_IC.len() != 10 {
        return;
    }
    let env = Env::default();
    env.cost_estimate().budget().reset_default();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
        Ok(true)
    );
}

#[test]
fn inventory_output_statement_host_cost_experiment() {
    if super::VK_IC.len() != 19 {
        return;
    }
    let mut cpu_samples = std::vec::Vec::new();
    let mut memory_samples = std::vec::Vec::new();
    for _ in 0..3 {
        let env = Env::default();
        let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
        let memory_before = env.cost_estimate().budget().memory_bytes_cost();
        assert_eq!(
            Groth16Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
            Ok(true)
        );
        cpu_samples.push(env.cost_estimate().budget().cpu_instruction_cost() - cpu_before);
        memory_samples.push(env.cost_estimate().budget().memory_bytes_cost() - memory_before);
    }
    std::println!("TEST-ONLY Groth16/BN254 18-input inventory/output candidate host-model samples: CPU {cpu_samples:?}; memory {memory_samples:?}");
}

#[test]
fn inventory_output_statement_fits_default_host_budget() {
    if super::VK_IC.len() != 19 {
        return;
    }
    let env = Env::default();
    env.cost_estimate().budget().reset_default();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
        Ok(true)
    );
}

#[test]
fn public_130_input_host_cost_experiment() {
    if !matches!(super::VK_IC.len(), 2 | 131) {
        return;
    }
    let mut cpu_samples = std::vec::Vec::new();
    let mut memory_samples = std::vec::Vec::new();
    for _ in 0..3 {
        let env = Env::default();
        let proof = load_proof(&env);
        let inputs = public_inputs(&env);
        let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
        let memory_before = env.cost_estimate().budget().memory_bytes_cost();
        assert_eq!(
            Groth16Verifier::verify(env.clone(), proof, inputs),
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
    std::println!("TEST-ONLY Groth16/BN254 {encoding} Soroban host-model samples: CPU {cpu_samples:?}; memory {memory_samples:?}");
}

#[test]
fn public_130_input_fits_default_host_budget() {
    if super::VK_IC.len() != 131 {
        return;
    }
    let env = Env::default();
    env.cost_estimate().budget().reset_default();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
        Ok(true)
    );
}

#[test]
fn packed_130_input_fits_default_host_budget() {
    if super::VK_IC.len() != 2 {
        return;
    }
    let env = Env::default();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), load_proof(&env), public_inputs(&env)),
        Ok(true)
    );
}

#[test]
fn malformed_public_input_count_is_rejected() {
    let env = Env::default();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), load_proof(&env), Vec::new(&env)),
        Err(VerifyError::PublicInputCount)
    );
}

#[test]
fn altered_valid_curve_point_fails_closed() {
    let env = Env::default();
    let valid = load_proof(&env);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &VK_ALPHA),
    };
    let inputs = public_inputs(&env);
    assert_eq!(Groth16Verifier::verify(env, altered, inputs), Ok(false));

    let env = Env::default();
    let valid = load_proof(&env);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &VK_ALPHA),
    };
    let inputs = public_inputs(&env);
    assert_eq!(
        Groth16Verifier::require_valid(env, altered, inputs),
        Err(VerifyError::InvalidProof)
    );
}

#[test]
fn noncanonical_public_scalar_is_rejected() {
    let env = Env::default();
    let mut inputs = public_inputs(&env);
    inputs.set(0, BytesN::from_array(&env, &BN254_FR_MODULUS));
    assert_eq!(
        Groth16Verifier::verify(env.clone(), load_proof(&env), inputs),
        Err(VerifyError::NonCanonicalScalar)
    );
}

#[test]
fn noncanonical_point_coordinate_is_rejected() {
    let env = Env::default();
    let valid = load_proof(&env);
    let mut noncanonical_c = valid.c.to_array();
    noncanonical_c[0..32].copy_from_slice(&BN254_FP_MODULUS);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &noncanonical_c),
    };
    assert_eq!(
        Groth16Verifier::verify(env.clone(), altered, public_inputs(&env)),
        Err(VerifyError::NonCanonicalPoint)
    );
}
