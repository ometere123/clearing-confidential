use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    IntoVal,
};

struct Setup<'a> {
    env: Env,
    client: ConfidentialRoundClient<'a>,
    id: BytesN<32>,
    parties: [Address; 3],
}

fn scalar(env: &Env, byte: u8) -> BytesN<32> {
    let mut value = [0u8; 32];
    value[31] = byte;
    BytesN::from_array(env, &value)
}

fn envelope(env: &Env, len: u32) -> Bytes {
    let mut bytes = Bytes::new(env);
    for _ in 0..len {
        bytes.push_back(9);
    }
    bytes
}

fn open<'a>(join: usize) -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let client = ConfidentialRoundClient::new(&env, &env.register(ConfidentialRound, ()));
    let id = scalar(&env, 1);
    let parties = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    client.open_round(
        &Address::generate(&env),
        &scalar(&env, 2),
        &id,
        &Address::generate(&env),
        &Vec::from_array(&env, parties.clone()),
        &100,
    );
    for party in &parties[..join] {
        client.join_round(&id, party, &scalar(&env, 3));
    }
    Setup {
        env,
        client,
        id,
        parties,
    }
}

impl Setup<'_> {
    fn propose(&self, slot: u32, commitment: u8) -> Result<(), Error> {
        let e = envelope(&self.env, DEBT_ENVELOPE_BYTES);
        flat(
            self.client
                .try_propose_debt(&self.id, &slot, &scalar(&self.env, commitment), &e, &e),
        )
    }
}

type Call<T> =
    Result<Result<T, soroban_sdk::ConversionError>, Result<Error, soroban_sdk::InvokeError>>;
fn flat<T>(result: Call<T>) -> Result<T, Error> {
    match result {
        Ok(value) => Ok(value.unwrap()),
        Err(error) => Err(error.expect("a contract error")),
    }
}

#[test]
fn opening_fixes_three_distinct_parties_and_a_bounded_expiry() {
    let s = open(0);
    let args = |parties: Vec<Address>, expiry: u32, id: u8| {
        flat(s.client.try_open_round(
            &s.parties[0],
            &scalar(&s.env, 2),
            &scalar(&s.env, id),
            &s.parties[1],
            &parties,
            &expiry,
        ))
    };
    let three = Vec::from_array(&s.env, s.parties.clone());
    assert_eq!(args(three.clone(), 100, 1), Err(Error::RoundExists));
    assert_eq!(args(three.slice(0..2), 100, 5), Err(Error::BadParticipants));
    let mut twice = three.clone();
    twice.set(2, s.parties[0].clone());
    assert_eq!(args(twice, 100, 5), Err(Error::BadParticipants));
    assert_eq!(args(three.clone(), 0, 5), Err(Error::BadExpiry));
    assert_eq!(
        args(three.clone(), MAX_ROUND_LEDGERS + 1, 5),
        Err(Error::BadExpiry)
    );
    assert_eq!(args(three, MAX_ROUND_LEDGERS, 5), Ok(()));
}

#[test]
fn nothing_is_proposed_until_all_three_named_parties_join() {
    let s = open(2);
    let stranger = Address::generate(&s.env);
    let key = scalar(&s.env, 3);
    assert_eq!(
        flat(s.client.try_join_round(&s.id, &stranger, &key)),
        Err(Error::NotParticipant)
    );
    assert_eq!(
        flat(s.client.try_join_round(&s.id, &s.parties[0], &key)),
        Err(Error::AlreadyJoined)
    );
    assert_eq!(s.propose(0, 7), Err(Error::NotAllJoined));
    s.client.join_round(&s.id, &s.parties[2], &key);
    assert_eq!(s.propose(0, 7), Ok(()));
}

#[test]
fn a_rejected_debt_gets_a_new_record_and_acceptance_is_final() {
    let s = open(3);
    assert_eq!(
        flat(s.client.try_accept_debt(&s.id, &0, &scalar(&s.env, 7))),
        Err(Error::DebtMissing)
    );
    let promised = s.client.next_record_id(&s.id, &0);
    assert_eq!(s.propose(0, 7), Ok(()));
    let first = s.client.get_round(&s.id).debts.get_unchecked(0);
    assert_eq!(first.record_id, promised);
    assert_eq!(s.propose(0, 8), Err(Error::DebtNotOpen));
    s.client.reject_debt(&s.id, &0);
    assert_eq!(s.propose(0, 7), Ok(()));
    let second = s.client.get_round(&s.id).debts.get_unchecked(0);
    assert_ne!(first.record_id, second.record_id);
    assert_eq!(second.version, 2);
    assert_eq!(
        flat(s.client.try_accept_debt(&s.id, &0, &scalar(&s.env, 8))),
        Err(Error::CommitmentMismatch)
    );
    s.client.accept_debt(&s.id, &0, &scalar(&s.env, 7));
    assert_eq!(s.propose(0, 9), Err(Error::DebtNotOpen));
    assert_eq!(
        flat(s.client.try_reject_debt(&s.id, &0)),
        Err(Error::DebtMissing)
    );
}

#[test]
fn only_the_right_party_can_act() {
    let s = open(3);
    assert_eq!(s.propose(0, 7), Ok(()));
    // Party 2 owes in slot 2 and is owed in slot 1: it has no say over slot 0.
    let accept = |who: &Address| {
        let args = (s.id.clone(), 0u32, scalar(&s.env, 7)).into_val(&s.env);
        s.client
            .mock_auths(&[MockAuth {
                address: who,
                invoke: &MockAuthInvoke {
                    contract: &s.client.address,
                    fn_name: "accept_debt",
                    args,
                    sub_invokes: &[],
                },
            }])
            .try_accept_debt(&s.id, &0, &scalar(&s.env, 7))
    };
    assert!(accept(&s.parties[0]).is_err());
    assert!(accept(&s.parties[2]).is_err());
    assert!(accept(&s.parties[1]).is_ok());
}

#[test]
fn commitments_and_envelopes_must_be_well_formed() {
    let s = open(3);
    let good = envelope(&s.env, DEBT_ENVELOPE_BYTES);
    let modulus = BytesN::from_array(&s.env, &BN254_FR_MODULUS);
    let propose = |slot: u32, c: &BytesN<32>, e: &Bytes| {
        flat(s.client.try_propose_debt(&s.id, &slot, c, &good, e))
    };
    assert_eq!(propose(0, &modulus, &good), Err(Error::BadCommitment));
    let short = envelope(&s.env, DEBT_ENVELOPE_BYTES - 1);
    assert_eq!(
        propose(0, &scalar(&s.env, 7), &short),
        Err(Error::BadEnvelope)
    );
    assert_eq!(propose(3, &scalar(&s.env, 7), &good), Err(Error::BadSlot));
    assert_eq!(
        flat(
            s.client
                .try_set_policy(&s.id, &s.parties[0], &scalar(&s.env, 7), &good)
        ),
        Err(Error::BadEnvelope)
    );
    let limits = envelope(&s.env, POLICY_ENVELOPE_BYTES);
    for version in 1..3 {
        s.client
            .set_policy(&s.id, &s.parties[0], &scalar(&s.env, version), &limits);
        let party = s.client.get_round(&s.id).parties.get_unchecked(0);
        assert_eq!(party.policy_version, u32::from(version));
        assert_eq!(party.policy, Some(scalar(&s.env, version)));
    }
    let stored = s.client.get_envelopes(&s.id);
    assert_eq!(stored.policies.get_unchecked(0), Some(limits));
    assert_eq!(stored.debts.get_unchecked(0), None);
}

#[test]
fn an_expired_round_accepts_nothing() {
    let s = open(3);
    assert_eq!(s.propose(0, 7), Ok(()));
    s.env.ledger().set_sequence_number(100);
    assert_eq!(s.propose(1, 7), Ok(()));
    s.env.ledger().set_sequence_number(101);
    assert_eq!(s.propose(2, 7), Err(Error::RoundExpired));
    assert_eq!(
        flat(s.client.try_accept_debt(&s.id, &0, &scalar(&s.env, 7))),
        Err(Error::RoundExpired)
    );
    assert_eq!(
        flat(s.client.try_get_round(&scalar(&s.env, 99))),
        Err(Error::RoundMissing)
    );
}
