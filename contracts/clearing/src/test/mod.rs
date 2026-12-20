//! Contract tests. Logic tests use `mock_all_auths` (labelled `[mock-auth]`); authorization tests use
//! explicit `mock_auths` trees so a missing participant signature genuinely fails.
extern crate std;
use super::*;
use clearing_optimizer::{solve, Edge as SEdge, Party as SParty, Snapshot, SolveLimits};
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, IntoVal, Vec as SVec,
};
use std::{
    string::{String as StdString, ToString},
    vec::Vec,
};

pub struct Ctx {
    pub env: Env,
    pub contract: Address,
    pub client: ClearingContractClient<'static>,
    pub token: Address,
    pub tclient: TokenClient<'static>,
    pub admin: StellarAssetClient<'static>,
}

pub fn setup(max_clearings: u32, max_participants: u32) -> Ctx {
    let env = Env::default();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 100;
        l.min_temp_entry_ttl = 100;
        l.max_entry_ttl = 6_000_000;
    });
    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    // a revocable issuer, like real regulated stablecoins: lets tests freeze a holder
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let token = sac.address();
    let contract = env.register(
        ClearingContract,
        (&token, 1u32, max_clearings, max_participants),
    );
    let client = ClearingContractClient::new(&env, &contract);
    let tclient = TokenClient::new(&env, &token);
    let admin = StellarAssetClient::new(&env, &token);
    Ctx {
        env,
        contract,
        client,
        token,
        tclient,
        admin,
    }
}

pub fn addr_str(a: &Address) -> StdString {
    let s = a.to_string();
    let mut buf = [0u8; 64];
    let n = s.len() as usize;
    s.copy_into_slice(&mut buf[..n]);
    StdString::from_utf8(buf[..n].to_vec()).unwrap()
}
pub fn h32(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}
pub fn unhex(env: &Env, s: &str) -> BytesN<32> {
    let v = hex::decode(s).unwrap();
    let mut a = [0u8; 32];
    a.copy_from_slice(&v);
    BytesN::from_array(env, &a)
}

pub struct Pol {
    pub max_debit: i128,
    pub min_balance: i128,
    pub min_receipt: i128,
}
pub fn pol(max_debit: i128, min_balance: i128, min_receipt: i128) -> Pol {
    Pol {
        max_debit,
        min_balance,
        min_receipt,
    }
}

impl Ctx {
    pub fn party(&self, funded: i128) -> Address {
        let a = Address::generate(&self.env);
        if funded > 0 {
            self.admin.mock_all_auths().mint(&a, &funded);
        }
        a
    }
    pub fn policy(&self, who: &Address, p: Pol) {
        self.client.mock_all_auths().set_policy(
            who,
            &0,
            &p.max_debit,
            &p.min_balance,
            &p.min_receipt,
            &2_000_000,
        );
    }
    /// register (creditor) + accept (debtor); returns id
    pub fn obligation(
        &self,
        debtor: &Address,
        creditor: &Address,
        refn: u8,
        amount: i128,
        partial: bool,
        priority: u32,
    ) -> BytesN<32> {
        let id = self.client.mock_all_auths().register(
            creditor,
            debtor,
            &h32(&self.env, refn),
            &amount,
            &0u64,
            &partial,
            &priority,
            &h32(&self.env, 0),
        );
        self.client.mock_all_auths().accept(&id, &1);
        id
    }
    pub fn bal(&self, a: &Address) -> i128 {
        self.tclient.balance(a)
    }
}

pub struct Built {
    pub plan: Plan,
    pub snapshot: Snapshot,
    pub status: StdString,
    pub transfers: Vec<(Address, Address, i128)>,
}

/// Solve with the real optimizer from the LIVE chain state, then build the exact signed plan.
pub fn build_plan(ctx: &Ctx, parties: &[&Address], ids: &[&BytesN<32>], expires: u32) -> Built {
    let sparties: Vec<SParty> = parties
        .iter()
        .map(|a| {
            let p = ctx.client.get_policy(a);
            SParty {
                address: addr_str(a),
                balance: ctx.bal(a).to_string(),
                reserve: p.min_balance.to_string(),
                max_debit: p.max_debit.to_string(),
                min_receipt: p.min_receipt.to_string(),
                policy_version: p.version as u64,
            }
        })
        .collect();
    let sedges: Vec<SEdge> = ids
        .iter()
        .map(|id| {
            let o = ctx.client.get_obligation(id);
            SEdge {
                id: hex::encode(id.to_array()),
                debtor: addr_str(&o.debtor),
                creditor: addr_str(&o.creditor),
                amount: o.remaining.to_string(),
                version: o.version as u64,
                weight: o.priority as u64,
                partial_allowed: o.partial_allowed,
            }
        })
        .collect();
    let snapshot = Snapshot {
        network: "Test SDF Network ; September 2015".into(),
        contract_id: addr_str(&ctx.contract),
        token_id: addr_str(&ctx.token),
        ledger: ctx.env.ledger().sequence() as u64,
        objective_version: 1,
        parties: sparties,
        edges: sedges,
    };
    let r = solve(&snapshot, &SolveLimits::default()).unwrap();
    assert_eq!(
        r.status, "OPTIMAL",
        "builder needs a feasible optimum: {:?}",
        r.message
    );
    plan_from_result(ctx, parties, &snapshot, &r, expires)
}

pub fn plan_from_result(
    ctx: &Ctx,
    parties: &[&Address],
    snapshot: &Snapshot,
    r: &clearing_optimizer::SolveResult,
    expires: u32,
) -> Built {
    let env = &ctx.env;
    let by_str = |s: &str| -> Address {
        parties
            .iter()
            .find(|a| addr_str(a) == s)
            .map(|a| (*a).clone())
            .unwrap()
    };
    let mut clearings: SVec<Clearing> = SVec::new(env);
    let mut used = std::collections::BTreeSet::new();
    for d in &r.discharge {
        let amt: i128 = d.amount.parse().unwrap();
        if amt == 0 {
            continue;
        }
        let e = snapshot.edges.iter().find(|e| e.id == d.id).unwrap();
        used.insert(e.debtor.clone());
        used.insert(e.creditor.clone());
        clearings.push_back(Clearing {
            id: unhex(env, &d.id),
            expected_version: e.version as u32,
            amount: amt,
        });
    }
    // participants: used parties plus any with a receipt floor, in the solver's canonical order
    let mut participants: SVec<Participant> = SVec::new(env);
    let mut expected_net: SVec<i128> = SVec::new(env);
    for np in &r.net_positions {
        let sp = snapshot
            .parties
            .iter()
            .find(|p| p.address == np.address)
            .unwrap();
        if used.contains(&np.address) || sp.min_receipt != "0" {
            participants.push_back(Participant {
                address: by_str(&np.address),
                expected_policy_version: sp.policy_version as u32,
            });
            expected_net.push_back(np.net.parse().unwrap());
        }
    }
    let mut plan = Plan {
        version: 1,
        batch_id: h32(env, 0),
        token: ctx.token.clone(),
        expires_ledger: expires,
        snapshot_hash: unhex(env, &r.snapshot_hash),
        objective_version: 1,
        cert_hash: unhex(env, r.certificate_hash.as_ref().unwrap()),
        clearings,
        participants,
        expected_net,
        expected_transfers_hash: unhex(env, r.transfers_hash.as_ref().unwrap()),
    };
    plan.batch_id = ctx.client.plan_id(&plan);
    let transfers = r
        .transfers
        .iter()
        .map(|t| {
            (
                by_str(&t.from),
                by_str(&t.to),
                t.amount.parse::<i128>().unwrap(),
            )
        })
        .collect();
    Built {
        plan,
        snapshot: snapshot.clone(),
        status: r.status.clone(),
        transfers,
    }
}

/// Precise per-participant authorization trees for `settle(plan)`: each signer authorizes the root call
/// and, if it is a net payer, exactly its own token transfers.
pub fn mock_plan_auths(ctx: &Ctx, b: &Built, skip: &[usize]) {
    let env = &ctx.env;
    let mut auths: Vec<MockAuth> = Vec::new();
    let plan_args: soroban_sdk::Vec<soroban_sdk::Val> = (b.plan.clone(),).into_val(env);
    // keep the transfer arg vectors alive
    let mut subs: Vec<Vec<(Address, Address, i128)>> = Vec::new();
    for (i, p) in b.plan.participants.iter().enumerate() {
        let mine: Vec<_> = b
            .transfers
            .iter()
            .filter(|t| t.0 == p.address)
            .cloned()
            .collect();
        subs.push(mine);
        let _ = i;
    }
    let mut arg_store: Vec<soroban_sdk::Vec<soroban_sdk::Val>> = Vec::new();
    for s in &subs {
        for (from, to, amt) in s {
            arg_store.push((from, to, amt).into_val(env));
        }
    }
    let mut k = 0;
    let mut sub_invokes: Vec<Vec<MockAuthInvoke>> = Vec::new();
    for s in &subs {
        let mut v = Vec::new();
        for _ in s {
            v.push(MockAuthInvoke {
                contract: &ctx.token,
                fn_name: "transfer",
                args: arg_store[k].clone(),
                sub_invokes: &[],
            });
            k += 1;
        }
        sub_invokes.push(v);
    }
    let invokes: Vec<MockAuthInvoke> = sub_invokes
        .iter()
        .map(|_| ())
        .enumerate()
        .map(|(i, _)| MockAuthInvoke {
            contract: &ctx.contract,
            fn_name: "settle",
            args: plan_args.clone(),
            sub_invokes: &sub_invokes[i],
        })
        .collect();
    let addrs: Vec<Address> = b.plan.participants.iter().map(|p| p.address).collect();
    for i in 0..addrs.len() {
        if skip.contains(&i) {
            continue;
        }
        auths.push(MockAuth {
            address: &addrs[i],
            invoke: &invokes[i],
        });
    }
    ctx.env.mock_auths(&auths);
}

fn settle_with_auths(ctx: &Ctx, b: &Built, skip: &[usize]) -> Result<(), std::string::String> {
    mock_plan_auths(ctx, b, skip);
    match ctx.client.try_settle(&b.plan) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(e)) => Err(std::format!("conversion {:?}", e)),
        Err(Ok(e)) => Err(std::format!("contract {:?}", e)),
        Err(Err(e)) => Err(std::format!("host {:?}", e)),
    }
}

mod adversarial;
mod golden;
mod parity;
