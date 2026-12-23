use super::*;
use clearing_confidential_groth16_verifier::Groth16Verifier;
use clearing_confidential_round::{ConfidentialRound, ConfidentialRoundClient};
use clearing_test_token::{ClearingTestToken, ClearingTestTokenClient};
use soroban_sdk::{
    testutils::{Ledger as _, MockAuth, MockAuthInvoke},
    ConversionError, InvokeError, String as SorobanString,
};

const UNIT: i128 = 10_000_000;

fn hex(text: &str) -> std::vec::Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

fn vectors() -> serde_json::Value {
    serde_json::from_str(include_str!("../../../circuits/fixtures/rounds.json")).unwrap()
}

fn address(env: &Env, value: &serde_json::Value) -> Address {
    Address::from_string(&SorobanString::from_str(env, value.as_str().unwrap()))
}

fn word(env: &Env, value: &serde_json::Value) -> BytesN<32> {
    let bytes: [u8; 32] = hex(value.as_str().unwrap()).try_into().unwrap();
    BytesN::from_array(env, &bytes)
}

struct World<'a> {
    env: Env,
    gate: ConfidentialProofGateClient<'a>,
    inventory: ConfidentialRoundClient<'a>,
    token: ClearingTestTokenClient<'a>,
    parties: [Address; 3],
    expires: u32,
}

struct Case {
    id: BytesN<32>,
    proof: Proof,
    inputs: Vec<BytesN<32>>,
}

/// The same fixed addresses the vector was proved for, on the Testnet id.
fn world<'a>() -> World<'a> {
    let env = Env::default();
    let v = vectors();
    let network = env
        .crypto()
        .sha256(&Bytes::from_slice(
            &env,
            v["passphrase"].as_str().unwrap().as_bytes(),
        ))
        .to_array();
    env.ledger().set_network_id(network);
    env.ledger().set_sequence_number(10);
    let at = |name: &str| address(&env, &v[name]);
    env.register_at(&at("verifier"), Groth16Verifier, ());
    env.register_at(&at("inventory"), ConfidentialRound, ());
    env.register_at(&at("token"), ClearingTestToken, ());
    env.register_at(
        &at("gate"),
        ConfidentialProofGate,
        (at("verifier"), at("inventory")),
    );
    let party = |i: usize| address(&env, &v["parties"][i]);
    World {
        gate: ConfidentialProofGateClient::new(&env, &at("gate")),
        inventory: ConfidentialRoundClient::new(&env, &at("inventory")),
        token: ClearingTestTokenClient::new(&env, &at("token")),
        parties: [party(0), party(1), party(2)],
        expires: v["expires_ledger"].as_u64().unwrap() as u32,
        env,
    }
}

fn case(env: &Env, name: &str) -> Case {
    let v = vectors();
    let round = &v["rounds"][name];
    let raw = hex(round["proof"].as_str().unwrap());
    let mut inputs = Vec::new(env);
    for value in round["public_inputs"].as_array().unwrap() {
        inputs.push_back(word(env, value));
    }
    Case {
        id: word(env, &round["round_id"]),
        proof: Proof {
            a: BytesN::from_array(env, raw[0..64].try_into().unwrap()),
            b: BytesN::from_array(env, raw[64..192].try_into().unwrap()),
            c: BytesN::from_array(env, raw[192..256].try_into().unwrap()),
        },
        inputs,
    }
}

fn filled(env: &Env, len: usize) -> Bytes {
    Bytes::from_slice(env, &std::vec![1u8; len])
}

impl World<'_> {
    fn open(&self, id: &BytesN<32>, token: &Address, expires: u32) {
        self.env.mock_all_auths();
        let key = BytesN::from_array(&self.env, &[5; 32]);
        self.inventory.open_round(
            &self.parties[0],
            &key,
            id,
            token,
            &Vec::from_array(&self.env, self.parties.clone()),
            &expires,
        );
        for party in &self.parties {
            self.inventory.join_round(id, party, &key);
        }
    }

    /// Registers the commitments found in `inputs`, up to `accepted` acceptances.
    fn commit(&self, id: &BytesN<32>, inputs: &Vec<BytesN<32>>, accepted: u32) {
        self.env.mock_all_auths();
        let sealed = filled(&self.env, 125);
        for slot in 0..3 {
            let commitment = inputs.get_unchecked(4 + slot);
            self.inventory
                .propose_debt(id, &slot, &commitment, &sealed, &sealed);
            if slot < accepted {
                self.inventory.accept_debt(id, &slot, &commitment);
            }
            self.inventory.set_policy(
                id,
                &self.parties[slot as usize],
                &inputs.get_unchecked(7 + slot),
                &filled(&self.env, 221),
            );
        }
    }

    fn ready(&self, name: &str) -> Case {
        let case = case(&self.env, name);
        self.open(&case.id, &self.token.address, self.expires);
        self.commit(&case.id, &case.inputs, 3);
        case
    }

    fn balances(&self) -> [i128; 3] {
        self.parties.clone().map(|p| self.token.balance(&p))
    }

    /// Runs a settlement that must fail, and checks that nothing moved and the
    /// round is still unused.
    fn refuses(&self, case: &Case, expected: Option<Error>) {
        let before = self.balances();
        let used = self.gate.get_settlement(&case.id);
        let result = self
            .gate
            .try_settle_private(&case.id, &case.proof, &case.inputs);
        self.failed(result, expected);
        assert_eq!(self.balances(), before);
        assert_eq!(self.gate.get_settlement(&case.id), used);
    }

    fn failed(
        &self,
        result: Result<Result<Settlement, ConversionError>, Result<Error, InvokeError>>,
        expected: Option<Error>,
    ) {
        match (result, expected) {
            (Err(Ok(error)), Some(expected)) => assert_eq!(error, expected),
            (Err(_), None) => {}
            (result, expected) => panic!("got {result:?}, expected {expected:?}"),
        }
    }
}

#[test]
fn settles_the_240_round_exactly_as_proven() {
    let w = world();
    let c = w.ready("demo");
    // The browser and the contracts derive the same identifiers.
    assert_eq!(w.gate.domain_tag(&c.id), c.inputs.get_unchecked(0));
    let round = w.inventory.get_round(&c.id);
    for slot in 0..3 {
        assert_eq!(
            round.debts.get_unchecked(slot).record_id,
            c.inputs.get_unchecked(1 + slot)
        );
    }
    w.token.mint(&w.parties[0], &(20 * UNIT));
    let s = w.gate.settle_private(&c.id, &c.proof, &c.inputs);
    assert_eq!(w.balances(), [0, 10 * UNIT, 10 * UNIT]);
    assert_eq!(s.payments.len(), 2);
    assert_eq!(s.residual_commitments, c.inputs.slice(10..13));
    assert_eq!(w.gate.get_settlement(&c.id), Some(s));
}

#[test]
fn account_addresses_encode_as_the_browser_encodes_them() {
    let w = world();
    let v = &vectors()["with_accounts"];
    w.env.mock_all_auths();
    let id = word(&w.env, &v["round_id"]);
    let mut parties = Vec::new(&w.env);
    for party in v["parties"].as_array().unwrap() {
        parties.push_back(address(&w.env, party));
    }
    let (key, token) = (BytesN::from_array(&w.env, &[5; 32]), &w.token.address);
    w.inventory
        .open_round(&w.parties[0], &key, &id, token, &parties, &w.expires);
    assert_eq!(w.gate.domain_tag(&id), word(&w.env, &v["domain"]));
    for slot in 0..3 {
        let expected = word(&w.env, &v["record_ids"][slot as usize]);
        assert_eq!(w.inventory.next_record_id(&id, &slot), expected);
    }
}

#[test]
fn different_debts_give_identical_public_payments() {
    let w = world();
    w.env.mock_all_auths();
    w.token.mint(&w.parties[0], &(40 * UNIT));
    let settle = |name: &str| {
        let c = w.ready(name);
        w.gate.settle_private(&c.id, &c.proof, &c.inputs).payments
    };
    assert_eq!(settle("demo"), settle("same_payments"));
}

#[test]
fn attack_replay() {
    let w = world();
    let c = w.ready("demo");
    w.token.mint(&w.parties[0], &(100 * UNIT));
    w.gate.settle_private(&c.id, &c.proof, &c.inputs);
    w.refuses(&c, Some(Error::AlreadySettled));
}

#[test]
fn attack_bad_proof() {
    let w = world();
    let mut c = w.ready("demo");
    w.token.mint(&w.parties[0], &(100 * UNIT));
    // A real, valid proof for a different round.
    let good = c.proof.clone();
    c.proof = case(&w.env, "same_payments").proof;
    w.refuses(&c, Some(Error::InvalidProof));
    c.proof = good.clone();
    c.proof.c = good.a;
    w.refuses(&c, Some(Error::InvalidProof));
    let mut broken = good.b.to_array();
    broken[127] ^= 1;
    c.proof.b = BytesN::from_array(&w.env, &broken);
    w.refuses(&c, Some(Error::InvalidProof));
}

#[test]
fn attack_changed_payment() {
    let w = world();
    let c = w.ready("demo");
    w.token.mint(&w.parties[0], &(100 * UNIT));
    let shift = |inputs: &Vec<BytesN<32>>, index: u32, by: i64| {
        let mut out = inputs.clone();
        let mut bytes = inputs.get_unchecked(index).to_array();
        let raw = i64::from(u32::from_be_bytes(bytes[28..].try_into().unwrap())) + by;
        bytes[28..].copy_from_slice(&(raw as u32).to_be_bytes());
        out.set(index, BytesN::from_array(&w.env, &bytes));
        out
    };
    // B takes C's money; A pays less; the total no longer balances.
    for changes in [[0, -10, 10], [-10, 10, 0], [1, 0, 0]] {
        let mut inputs = c.inputs.clone();
        for (i, by) in changes.iter().enumerate() {
            inputs = shift(&inputs, 13 + i as u32, *by);
        }
        let changed = Case {
            id: c.id.clone(),
            proof: c.proof.clone(),
            inputs,
        };
        w.refuses(&changed, Some(Error::InvalidProof));
    }
}

#[test]
fn attack_changed_commitment() {
    let w = world();
    let c = w.ready("demo");
    w.token.mint(&w.parties[0], &(100 * UNIT));
    let one = BytesN::from_array(&w.env, &[1; 32]);
    let expected = [
        Error::WrongDomain,
        Error::RecordMismatch,
        Error::RecordMismatch,
        Error::RecordMismatch,
        Error::CommitmentMismatch,
        Error::CommitmentMismatch,
        Error::CommitmentMismatch,
        Error::CommitmentMismatch,
        Error::CommitmentMismatch,
        Error::CommitmentMismatch,
        Error::InvalidProof,
        Error::InvalidProof,
        Error::InvalidProof,
    ];
    for (index, error) in expected.iter().enumerate() {
        let mut inputs = c.inputs.clone();
        inputs.set(index as u32, one.clone());
        let changed = Case {
            id: c.id.clone(),
            proof: c.proof.clone(),
            inputs,
        };
        w.refuses(&changed, Some(*error));
    }
    // A party replaces its limits after the proof was made.
    w.inventory
        .set_policy(&c.id, &w.parties[1], &one, &filled(&w.env, 221));
    w.refuses(&c, Some(Error::CommitmentMismatch));
}

#[test]
fn attack_missing_signature() {
    let w = world();
    let c = w.ready("demo");
    w.token.mint(&w.parties[0], &(20 * UNIT));
    let args: Vec<Val> = (c.id.clone(), c.proof.clone(), c.inputs.clone()).into_val(&w.env);
    let pay = |to: usize| MockAuthInvoke {
        contract: &w.token.address,
        fn_name: "transfer",
        args: (w.parties[0].clone(), w.parties[to].clone(), 10 * UNIT).into_val(&w.env),
        sub_invokes: &[],
    };
    let transfers = [pay(1), pay(2)];
    let sign = |signers: &[usize], args: &Vec<Val>, transfers: &[MockAuthInvoke]| {
        let invokes: std::vec::Vec<_> = signers
            .iter()
            .map(|i| MockAuthInvoke {
                contract: &w.gate.address,
                fn_name: "settle_private",
                args: args.clone(),
                sub_invokes: if *i == 0 { transfers } else { &[] },
            })
            .collect();
        let auths: std::vec::Vec<_> = signers
            .iter()
            .zip(&invokes)
            .map(|(i, invoke)| MockAuth {
                address: &w.parties[*i],
                invoke,
            })
            .collect();
        w.env.mock_auths(&auths);
    };
    for signers in [&[][..], &[0, 1], &[0, 2], &[1, 2]] {
        sign(signers, &args, &transfers);
        w.refuses(&c, None);
    }
    // Everyone signs the call, but A did not sign one of its transfers.
    sign(&[0, 1, 2], &args, &transfers[..1]);
    w.refuses(&c, None);
    // Signatures over another round's statement do not carry over.
    let other = case(&w.env, "same_payments");
    let wrong: Vec<Val> = (other.id, other.proof, other.inputs).into_val(&w.env);
    sign(&[0, 1, 2], &wrong, &transfers);
    w.refuses(&c, None);
    sign(&[0, 1, 2], &args, &transfers);
    w.gate.settle_private(&c.id, &c.proof, &c.inputs);
    assert_eq!(w.balances(), [0, 10 * UNIT, 10 * UNIT]);
}

#[test]
fn attack_expired_round() {
    let w = world();
    let c = w.ready("demo");
    w.token.mint(&w.parties[0], &(20 * UNIT));
    w.env.ledger().set_sequence_number(w.expires + 1);
    w.refuses(&c, Some(Error::RoundExpired));
    w.env.ledger().set_sequence_number(w.expires);
    w.gate.settle_private(&c.id, &c.proof, &c.inputs);
}

#[test]
fn attack_wrong_contract() {
    let w = world();
    let c = w.ready("demo");
    w.token.mint(&w.parties[0], &(20 * UNIT));
    // An identical gate at another address.
    let (verifier, inventory) = w.gate.config();
    let other = w.env.register(ConfidentialProofGate, (verifier, inventory));
    let gate = ConfidentialProofGateClient::new(&w.env, &other);
    w.failed(
        gate.try_settle_private(&c.id, &c.proof, &c.inputs),
        Some(Error::WrongDomain),
    );
    assert_eq!(w.balances(), [20 * UNIT, 0, 0]);
}

#[test]
fn attack_wrong_network() {
    let w = world();
    let c = w.ready("demo");
    w.token.mint(&w.parties[0], &(20 * UNIT));
    w.env.ledger().set_network_id([9; 32]);
    w.refuses(&c, Some(Error::WrongDomain));
}

#[test]
fn attack_other_token_or_expiry() {
    for (other_token, expires) in [(true, 1000), (false, 999)] {
        let w = world();
        let c = case(&w.env, "demo");
        let token = if other_token {
            w.env.register(ClearingTestToken, ())
        } else {
            w.token.address.clone()
        };
        w.open(&c.id, &token, expires);
        w.commit(&c.id, &c.inputs, 3);
        w.token.mint(&w.parties[0], &(20 * UNIT));
        w.refuses(&c, Some(Error::WrongDomain));
    }
}

#[test]
fn attack_reused_record() {
    let w = world();
    let first = w.ready("demo");
    w.token.mint(&w.parties[0], &(100 * UNIT));
    w.gate
        .settle_private(&first.id, &first.proof, &first.inputs);
    // The same accepted commitments, registered again in a new round.
    let second = case(&w.env, "same_payments");
    w.open(&second.id, &w.token.address, w.expires);
    w.commit(&second.id, &first.inputs, 3);
    let mut reuse = Case {
        id: second.id.clone(),
        proof: first.proof,
        inputs: first.inputs.clone(),
    };
    w.refuses(&reuse, Some(Error::WrongDomain));
    reuse.inputs.set(0, second.inputs.get_unchecked(0));
    w.refuses(&reuse, Some(Error::RecordMismatch));
    for slot in 1..4 {
        reuse.inputs.set(slot, second.inputs.get_unchecked(slot));
    }
    w.refuses(&reuse, Some(Error::InvalidProof));
}

#[test]
fn attack_low_balance() {
    let w = world();
    let c = w.ready("demo");
    // Enough for the first payment, not the second: both must revert.
    w.token.mint(&w.parties[0], &(20 * UNIT - 1));
    w.refuses(&c, None);
    w.token.mint(&w.parties[0], &1);
    w.gate.settle_private(&c.id, &c.proof, &c.inputs);
}

#[test]
fn an_unfinished_or_unknown_round_does_not_settle() {
    let w = world();
    let mut c = case(&w.env, "demo");
    w.env.mock_all_auths();
    w.token.mint(&w.parties[0], &(20 * UNIT));
    w.refuses(&c, Some(Error::RoundUnavailable));
    w.open(&c.id, &w.token.address, w.expires);
    w.refuses(&c, Some(Error::NotReady));
    w.commit(&c.id, &c.inputs, 2);
    w.refuses(&c, Some(Error::NotReady));
    w.inventory.reject_debt(&c.id, &2);
    w.refuses(&c, Some(Error::NotReady));
    c.inputs.pop_back();
    w.refuses(&c, Some(Error::BadPublicInputs));
}

#[test]
fn payments_always_balance_and_stay_within_three_parties() {
    let w = world();
    let c = case(&w.env, "demo");
    w.open(&c.id, &w.token.address, w.expires);
    let round = load_round(&w.env, &w.inventory.address, &c.id).unwrap();
    for a in -5i64..=5 {
        for b in -5i64..=5 {
            let nets = [a, b, -a - b];
            let mut check = nets;
            let list = payments(&w.env, &round, nets, 1).unwrap();
            assert!(list.len() <= 2);
            for p in list.iter() {
                let index = |who: &Address| w.parties.iter().position(|x| x == who).unwrap();
                assert!(p.amount > 0);
                check[index(&p.from)] -= p.amount as i64;
                check[index(&p.to)] += p.amount as i64;
            }
            assert_eq!(check, [0, 0, 0]);
        }
    }
    assert_eq!(payments(&w.env, &round, [1, 0, 0], 1), Err(Error::BadNets));
    let mut far = [0u8; 32];
    assert_eq!(
        decode_net(&BytesN::from_array(&w.env, &far)),
        Err(Error::BadNets)
    );
    far[0] = 1;
    assert_eq!(
        decode_net(&BytesN::from_array(&w.env, &far)),
        Err(Error::BadNets)
    );
}
