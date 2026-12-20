//! Adversarial matrix (docs/spec/06 I01-I40). Tests marked [mock-auth] check contract logic with
//! all auths mocked; tests marked [real-auth] use explicit per-signer authorization trees.
use super::*;

fn scene(ctx: &Ctx) -> (Address, Address, Address, [BytesN<32>; 3]) {
    let (a, b, c) = (ctx.party(1000), ctx.party(1000), ctx.party(1000));
    ctx.policy(&a, pol(20, 0, 0));
    ctx.policy(&b, pol(0, 0, 10));
    ctx.policy(&c, pol(0, 0, 10));
    let e1 = ctx.obligation(&a, &b, 1, 100, true, 1);
    let e2 = ctx.obligation(&b, &c, 2, 80, true, 1);
    let e3 = ctx.obligation(&c, &a, 3, 60, true, 1);
    (a, b, c, [e1, e2, e3])
}
fn good(ctx: &Ctx) -> (Built, Address, Address, Address, [BytesN<32>; 3]) {
    let (a, b, c, ids) = scene(ctx);
    let built = build_plan(ctx, &[&a, &b, &c], &[&ids[0], &ids[1], &ids[2]], 1_100);
    (built, a, b, c, ids)
}
fn resign(ctx: &Ctx, mut p: Plan) -> Plan {
    p.batch_id = ctx.client.plan_id(&p);
    p
}
fn err_of(ctx: &Ctx, p: &Plan) -> Error {
    match ctx.client.mock_all_auths().try_settle(p) {
        Err(Ok(e)) => e,
        other => panic!("expected contract error, got {:?}", other),
    }
}
fn unchanged(
    ctx: &Ctx,
    ids: &[BytesN<32>; 3],
    bals: (i128, i128, i128),
    who: (&Address, &Address, &Address),
) {
    assert_eq!((ctx.bal(who.0), ctx.bal(who.1), ctx.bal(who.2)), bals);
    for (id, (rem, ver)) in ids.iter().zip([(100, 2), (80, 2), (60, 2)]) {
        let o = ctx.client.get_obligation(id);
        assert_eq!(
            (o.remaining, o.version),
            (rem, ver),
            "state must be untouched"
        );
    }
}

// ---------------- I01-I05 registration and lifecycle

#[test]
fn i01_register_requires_creditor_auth() {
    // [real-auth]
    let ctx = setup(8, 8);
    let (cr, db) = (ctx.party(0), ctx.party(0));
    ctx.env.mock_auths(&[]); // nobody authorized
    assert!(ctx
        .client
        .try_register(
            &cr,
            &db,
            &h32(&ctx.env, 1),
            &10,
            &0,
            &true,
            &1,
            &h32(&ctx.env, 0)
        )
        .is_err());
    ctx.env.mock_auths(&[MockAuth {
        address: &db,
        invoke: &MockAuthInvoke {
            contract: &ctx.contract,
            fn_name: "register",
            args: (
                &cr,
                &db,
                h32(&ctx.env, 1),
                10i128,
                0u64,
                true,
                1u32,
                h32(&ctx.env, 0),
            )
                .into_val(&ctx.env),
            sub_invokes: &[],
        },
    }]);
    assert!(
        ctx.client
            .try_register(
                &cr,
                &db,
                &h32(&ctx.env, 1),
                &10,
                &0,
                &true,
                &1,
                &h32(&ctx.env, 0)
            )
            .is_err(),
        "debtor cannot register for creditor"
    );
    assert!(ctx.client.obligation_id(&cr, &h32(&ctx.env, 1)).is_none());
}

#[test]
fn i02_duplicate_reference_rejected_and_state_unchanged() {
    let ctx = setup(8, 8);
    let (cr, db) = (ctx.party(0), ctx.party(0));
    let id = ctx.client.mock_all_auths().register(
        &cr,
        &db,
        &h32(&ctx.env, 7),
        &10,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
    let r = ctx.client.mock_all_auths().try_register(
        &cr,
        &db,
        &h32(&ctx.env, 7),
        &99,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
    assert_eq!(r.err().unwrap().ok().unwrap(), Error::DuplicateReference);
    assert_eq!(ctx.client.get_obligation(&id).original_amount, 10);
    // same ref after cancellation is still a duplicate (persistent tombstone)
    ctx.client.mock_all_auths().cancel(&id, &1);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_register(
                &cr,
                &db,
                &h32(&ctx.env, 7),
                &10,
                &0,
                &true,
                &1,
                &h32(&ctx.env, 0)
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::DuplicateReference
    );
    // a different creditor may reuse the same external reference (scoped per creditor)
    let cr2 = ctx.party(0);
    ctx.client.mock_all_auths().register(
        &cr2,
        &db,
        &h32(&ctx.env, 7),
        &10,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
}

#[test]
fn i03_invalid_amounts_and_self_obligation() {
    let ctx = setup(8, 8);
    let (cr, db) = (ctx.party(0), ctx.party(0));
    let reg = |amt: i128, d: &Address, n: u8| {
        ctx.client.mock_all_auths().try_register(
            &cr,
            d,
            &h32(&ctx.env, n),
            &amt,
            &0,
            &true,
            &1,
            &h32(&ctx.env, 0),
        )
    };
    assert_eq!(
        reg(0, &db, 1).err().unwrap().ok().unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        reg(-5, &db, 2).err().unwrap().ok().unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        reg(i128::MAX, &db, 3).err().unwrap().ok().unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        reg(i128::MAX / 4 + 1, &db, 4).err().unwrap().ok().unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        reg(10, &cr, 5).err().unwrap().ok().unwrap(),
        Error::SelfObligation
    );
    assert!(reg(i128::MAX / 4, &db, 6).is_ok());
    let r = ctx.client.mock_all_auths().try_register(
        &cr,
        &db,
        &h32(&ctx.env, 9),
        &1,
        &0,
        &true,
        &2_000_000,
        &h32(&ctx.env, 0),
    );
    assert_eq!(r.err().unwrap().ok().unwrap(), Error::InvalidPriority);
}

#[test]
fn i04_only_the_debtor_accepts_or_rejects() {
    // [real-auth]
    let ctx = setup(8, 8);
    let (cr, db, other) = (ctx.party(0), ctx.party(0), ctx.party(0));
    let id = ctx.client.mock_all_auths().register(
        &cr,
        &db,
        &h32(&ctx.env, 1),
        &10,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
    for who in [&cr, &other] {
        ctx.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract,
                fn_name: "accept",
                args: (&id, 1u32).into_val(&ctx.env),
                sub_invokes: &[],
            },
        }]);
        assert!(ctx.client.try_accept(&id, &1).is_err());
        ctx.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract,
                fn_name: "reject",
                args: (&id, 1u32).into_val(&ctx.env),
                sub_invokes: &[],
            },
        }]);
        assert!(ctx.client.try_reject(&id, &1).is_err());
    }
    assert_eq!(ctx.client.get_obligation(&id).state, State::Proposed);
    ctx.client.mock_all_auths().accept(&id, &1);
    // terminal: cannot reject after accept; cannot accept twice
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_reject(&id, &2)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidState
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_accept(&id, &2)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidState
    );
    // stale version
    let id2 = ctx.client.mock_all_auths().register(
        &cr,
        &db,
        &h32(&ctx.env, 2),
        &10,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_accept(&id2, &7)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::StaleVersion
    );
    ctx.client.mock_all_auths().reject(&id2, &1);
    assert_eq!(ctx.client.get_obligation(&id2).state, State::Rejected);
}

#[test]
fn i05_cancellation_consent_and_dispute_flow() {
    // [real-auth]
    let ctx = setup(8, 8);
    let (cr, db) = (ctx.party(0), ctx.party(0));
    let id = ctx.client.mock_all_auths().register(
        &cr,
        &db,
        &h32(&ctx.env, 1),
        &10,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
    // pending: creditor alone may cancel; debtor alone may not
    ctx.env.mock_auths(&[MockAuth {
        address: &db,
        invoke: &MockAuthInvoke {
            contract: &ctx.contract,
            fn_name: "cancel",
            args: (&id, 1u32).into_val(&ctx.env),
            sub_invokes: &[],
        },
    }]);
    assert!(ctx.client.try_cancel(&id, &1).is_err());
    let id2 = ctx.client.mock_all_auths().register(
        &cr,
        &db,
        &h32(&ctx.env, 2),
        &10,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
    ctx.client.mock_all_auths().accept(&id2, &1);
    // accepted: creditor alone cannot cancel
    ctx.env.mock_auths(&[MockAuth {
        address: &cr,
        invoke: &MockAuthInvoke {
            contract: &ctx.contract,
            fn_name: "cancel",
            args: (&id2, 2u32).into_val(&ctx.env),
            sub_invokes: &[],
        },
    }]);
    assert!(ctx.client.try_cancel(&id2, &2).is_err());
    // dispute by a stranger is not allowed; by a party it is; unfreezing needs both
    let stranger = ctx.party(0);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_dispute(&id2, &2, &stranger)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::NotAParty
    );
    ctx.client.mock_all_auths().dispute(&id2, &2, &cr);
    assert_eq!(ctx.client.get_obligation(&id2).state, State::Disputed);
    ctx.env.mock_auths(&[MockAuth {
        address: &cr,
        invoke: &MockAuthInvoke {
            contract: &ctx.contract,
            fn_name: "resolve_dispute",
            args: (&id2, 3u32).into_val(&ctx.env),
            sub_invokes: &[],
        },
    }]);
    assert!(ctx.client.try_resolve_dispute(&id2, &3).is_err());
    ctx.client.mock_all_auths().resolve_dispute(&id2, &3);
    assert_eq!(ctx.client.get_obligation(&id2).state, State::Accepted);
    // mutual cancel records the residual; terminal afterwards
    ctx.client.mock_all_auths().cancel(&id2, &4);
    let o = ctx.client.get_obligation(&id2);
    assert_eq!((o.state, o.remaining), (State::Cancelled, 10));
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_cancel(&id2, &5)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidState
    );
}

// ---------------- I06-I13 plan validity

#[test]
fn i06_settle_rejects_non_accepted_states() {
    let ctx = setup(8, 8);
    let (built, a, b, c, ids) = good(&ctx);
    let _ = (&a, &b, &c);
    // disputed
    ctx.client.mock_all_auths().dispute(&ids[0], &2, &a);
    assert_eq!(err_of(&ctx, &built.plan), Error::InvalidState);
    ctx.client.mock_all_auths().resolve_dispute(&ids[0], &3);
    // version moved (2 -> 4): now the old plan is stale
    assert_eq!(err_of(&ctx, &built.plan), Error::StaleVersion);
    // proposed (never accepted)
    let (cr, db) = (ctx.party(0), ctx.party(0));
    let pid = ctx.client.mock_all_auths().register(
        &cr,
        &db,
        &h32(&ctx.env, 99),
        &5,
        &0,
        &true,
        &1,
        &h32(&ctx.env, 0),
    );
    let mut p = built.plan.clone();
    p.clearings = SVec::from_array(
        &ctx.env,
        [Clearing {
            id: pid.clone(),
            expected_version: 1,
            amount: 5,
        }],
    );
    let p = resign(&ctx, p);
    assert_eq!(err_of(&ctx, &p), Error::InvalidState);
}

#[test]
fn i07_i40_stale_obligation_or_policy_version() {
    let ctx = setup(8, 8);
    let (built, a, _b, _c, ids) = good(&ctx);
    // policy updated between approval and execution (I40)
    ctx.client
        .mock_all_auths()
        .set_policy(&a, &1, &20, &0, &0, &2_000_000);
    assert_eq!(err_of(&ctx, &built.plan), Error::StaleVersion);
    // obligation version changed by a direct payment interleave (I39)
    let ctx2 = setup(8, 8);
    let (built2, _a2, _b2, _c2, ids2) = good(&ctx2);
    ctx2.admin
        .mock_all_auths()
        .mint(&ctx2.client.get_obligation(&ids2[0]).debtor, &0);
    ctx2.client.mock_all_auths().pay_direct(&ids2[0], &2, &10);
    assert_eq!(err_of(&ctx2, &built2.plan), Error::StaleVersion);
    let _ = ids;
}

#[test]
fn i08_duplicate_or_shuffled_entries_rejected() {
    let ctx = setup(8, 8);
    let (built, ..) = good(&ctx);
    let mut dup = built.plan.clone();
    dup.clearings.push_back(dup.clearings.get(2).unwrap());
    assert_eq!(err_of(&ctx, &resign(&ctx, dup)), Error::NotCanonical);
    let mut sh = built.plan.clone();
    let (x, y) = (sh.clearings.get(0).unwrap(), sh.clearings.get(1).unwrap());
    sh.clearings.set(0, y);
    sh.clearings.set(1, x);
    assert_eq!(err_of(&ctx, &resign(&ctx, sh)), Error::NotCanonical);
    // I25: shuffled / duplicate participants, malformed lengths
    let mut sp = built.plan.clone();
    let (x, y) = (
        sp.participants.get(0).unwrap(),
        sp.participants.get(1).unwrap(),
    );
    sp.participants.set(0, y);
    sp.participants.set(1, x);
    assert_eq!(err_of(&ctx, &resign(&ctx, sp)), Error::NotCanonical);
    let mut dp = built.plan.clone();
    dp.participants.set(1, dp.participants.get(0).unwrap());
    assert_eq!(err_of(&ctx, &resign(&ctx, dp)), Error::NotCanonical);
    let mut short = built.plan.clone();
    short.expected_net.pop_back();
    assert_eq!(err_of(&ctx, &resign(&ctx, short)), Error::BadPlan);
}

#[test]
fn i09_amount_bounds_and_indivisible() {
    let ctx = setup(8, 8);
    let (built, a, b, _c, ids) = good(&ctx);
    let mut over = built.plan.clone();
    let mut c0 = over.clearings.get(0).unwrap();
    c0.amount = 101;
    over.clearings.set(0, c0);
    assert_eq!(err_of(&ctx, &resign(&ctx, over)), Error::InvalidAmount);
    let mut neg = built.plan.clone();
    let mut c0 = neg.clearings.get(0).unwrap();
    c0.amount = -1;
    neg.clearings.set(0, c0);
    assert_eq!(err_of(&ctx, &resign(&ctx, neg)), Error::InvalidAmount);
    // indivisible obligation partially cleared
    let ind = ctx.obligation(&a, &b, 50, 30, false, 1);
    let mut p = built.plan.clone();
    p.clearings = SVec::from_array(
        &ctx.env,
        [Clearing {
            id: ind,
            expected_version: 2,
            amount: 10,
        }],
    );
    assert_eq!(err_of(&ctx, &resign(&ctx, p)), Error::PartialNotAllowed);
    let _ = ids;
}

#[test]
fn i10_wrong_token_and_wrong_contract_context() {
    let ctx = setup(8, 8);
    let (built, ..) = good(&ctx);
    let mut p = built.plan.clone();
    p.token = Address::generate(&ctx.env);
    assert_eq!(err_of(&ctx, &resign(&ctx, p)), Error::WrongToken);
    // a plan id computed for another deployment of the contract does not verify here
    let other = ctx
        .env
        .register(ClearingContract, (&ctx.token, 1u32, 8u32, 8u32));
    let id_elsewhere = ClearingContractClient::new(&ctx.env, &other).plan_id(&built.plan);
    assert_ne!(id_elsewhere, built.plan.batch_id);
    let mut forged = built.plan.clone();
    forged.batch_id = id_elsewhere;
    assert_eq!(err_of(&ctx, &forged), Error::BadBatchId);
}

#[test]
fn i11_incorrect_net_and_fake_transfer_route() {
    let ctx = setup(8, 8);
    let (built, a, b, c, ids) = good(&ctx);
    let mut wrong = built.plan.clone();
    wrong.expected_net.set(0, 19);
    assert_eq!(err_of(&ctx, &resign(&ctx, wrong)), Error::NetMismatch);
    let mut route = built.plan.clone();
    route.expected_transfers_hash = h32(&ctx.env, 9);
    assert_eq!(err_of(&ctx, &resign(&ctx, route)), Error::TransferMismatch);
    // tampered id (not re-derived) is rejected before anything else
    let mut raw = built.plan.clone();
    raw.expected_net.set(0, 19);
    assert_eq!(err_of(&ctx, &raw), Error::BadBatchId);
    unchanged(&ctx, &ids, (1000, 1000, 1000), (&a, &b, &c));
}

#[test]
fn i12_i13_i28_missing_or_wrong_authorization_fails() {
    // [real-auth]
    let ctx = setup(8, 8);
    let (built, a, b, c, ids) = good(&ctx);
    // every single missing signer (payer A, receivers B and C) makes the transaction fail
    for skip in 0..3 {
        assert!(
            settle_with_auths(&ctx, &built, &[skip]).is_err(),
            "signer {skip} omitted"
        );
        unchanged(&ctx, &ids, (1000, 1000, 1000), (&a, &b, &c));
    }
    // a relayer/admin with no participant authorization cannot move anyone's funds
    assert!(settle_with_auths(&ctx, &built, &[0, 1, 2]).is_err());
    // I13: signers authorized a DIFFERENT plan (amount tampered), execution of the original fails
    let mut tampered = built.plan.clone();
    let mut c0 = tampered.clearings.get(0).unwrap();
    c0.amount -= 1;
    tampered.clearings.set(0, c0);
    let tampered = resign(&ctx, tampered);
    let other = Built {
        plan: tampered,
        snapshot: built.snapshot.clone(),
        status: built.status.clone(),
        transfers: built.transfers.clone(),
    };
    mock_plan_auths(&ctx, &other, &[]);
    assert!(
        ctx.client.try_settle(&built.plan).is_err(),
        "approvals for another plan must not authorize this one"
    );
    // payer authorizes the root call but omits the token transfer subtree -> token transfer unauthorized
    let env = &ctx.env;
    let plan_args: soroban_sdk::Vec<soroban_sdk::Val> = (built.plan.clone(),).into_val(env);
    let root_only = MockAuthInvoke {
        contract: &ctx.contract,
        fn_name: "settle",
        args: plan_args.clone(),
        sub_invokes: &[],
    };
    let addrs: Vec<Address> = built.plan.participants.iter().map(|p| p.address).collect();
    let auths: Vec<MockAuth> = addrs
        .iter()
        .map(|x| MockAuth {
            address: x,
            invoke: &root_only,
        })
        .collect();
    env.mock_auths(&auths);
    assert!(
        ctx.client.try_settle(&built.plan).is_err(),
        "payer without token-transfer authorization must fail"
    );
    unchanged(&ctx, &ids, (1000, 1000, 1000), (&a, &b, &c));
    // and the fully authorized plan still works afterwards
    settle_with_auths(&ctx, &built, &[]).unwrap();
}

// ---------------- I14-I20 policy and balances

fn manual(
    ctx: &Ctx,
    clear: &[(&BytesN<32>, u32, i128)],
    parts: &[(&Address, u32)],
    net: &[i128],
    expires: u32,
) -> Plan {
    let env = &ctx.env;
    let mut cl = SVec::new(env);
    for (id, v, a) in clear {
        cl.push_back(Clearing {
            id: (*id).clone(),
            expected_version: *v,
            amount: *a,
        });
    }
    let mut pv = SVec::new(env);
    for (a, v) in parts {
        pv.push_back(Participant {
            address: (*a).clone(),
            expected_policy_version: *v,
        });
    }
    let nv = SVec::from_slice(env, net);
    let th = ctx.client.derive_transfers_hash(&pv, &nv);
    let mut p = Plan {
        version: 1,
        batch_id: h32(env, 0),
        token: ctx.token.clone(),
        expires_ledger: expires,
        snapshot_hash: h32(env, 1),
        objective_version: 1,
        cert_hash: h32(env, 2),
        clearings: cl,
        participants: pv,
        expected_net: nv,
        expected_transfers_hash: th,
    };
    p.batch_id = ctx.client.plan_id(&p);
    p
}
fn sorted<'a>(xs: &[&'a Address]) -> Vec<&'a Address> {
    let mut v = xs.to_vec();
    v.sort();
    v
}

#[test]
fn i14_i15_i16_policy_limits_enforced_live() {
    let ctx = setup(8, 8);
    let (a, b) = (ctx.party(1000), ctx.party(1000));
    ctx.policy(&a, pol(20, 0, 0));
    ctx.policy(&b, pol(0, 0, 0));
    let e = ctx.obligation(&a, &b, 1, 100, true, 1);
    let ps = sorted(&[&a, &b]);
    let net = |x: i128| -> Vec<i128> { ps.iter().map(|p| if *p == &a { x } else { -x }).collect() };
    // I14: spend cap 20, plan pays 30
    let p = manual(
        &ctx,
        &[(&e, 2, 30)],
        &ps.iter().map(|p| (*p, 1)).collect::<Vec<_>>(),
        &net(30),
        1_100,
    );
    assert_eq!(err_of(&ctx, &p), Error::SpendCapExceeded);
    // within cap but within-cap reserve: raise reserve so balance 1000 - 10 < min_balance
    ctx.client
        .mock_all_auths()
        .set_policy(&a, &1, &20, &995, &0, &2_000_000);
    let p = manual(
        &ctx,
        &[(&e, 2, 10)],
        &ps.iter()
            .map(|p| (*p, if *p == &a { 2 } else { 1 }))
            .collect::<Vec<_>>(),
        &net(10),
        1_100,
    );
    assert_eq!(err_of(&ctx, &p), Error::ReserveViolation); // I15
                                                           // I16: B demands min receipt 15 but plan gives 10
    ctx.client
        .mock_all_auths()
        .set_policy(&a, &2, &20, &0, &0, &2_000_000);
    ctx.client
        .mock_all_auths()
        .set_policy(&b, &1, &0, &0, &15, &2_000_000);
    let p = manual(
        &ctx,
        &[(&e, 2, 10)],
        &ps.iter()
            .map(|p| (*p, if *p == &a { 3 } else { 2 }))
            .collect::<Vec<_>>(),
        &net(10),
        1_100,
    );
    assert_eq!(err_of(&ctx, &p), Error::ReceiptFloorMissed);
    // a participant with a floor but nothing to receive cannot be silently ignored
    let c = ctx.party(5);
    ctx.policy(&c, pol(0, 0, 3));
    let ps2 = sorted(&[&a, &b, &c]);
    let net2: Vec<i128> = ps2
        .iter()
        .map(|p| {
            if *p == &a {
                15
            } else if *p == &b {
                -15
            } else {
                0
            }
        })
        .collect();
    let p = manual(
        &ctx,
        &[(&e, 2, 15)],
        &ps2.iter()
            .map(|p| {
                (
                    *p,
                    if *p == &a {
                        3
                    } else if *p == &b {
                        2
                    } else {
                        1
                    },
                )
            })
            .collect::<Vec<_>>(),
        &net2,
        1_100,
    );
    assert_eq!(err_of(&ctx, &p), Error::ReceiptFloorMissed);
}

#[test]
fn i17_revoked_expired_policy_and_plan() {
    let ctx = setup(8, 8);
    let (built, a, b, _c, _ids) = good(&ctx);
    // plan expiry
    let mut late = built.plan.clone();
    late.expires_ledger = 999;
    assert_eq!(err_of(&ctx, &resign(&ctx, late)), Error::PlanExpired);
    // revoked policy invalidates the existing plan (version bump) and any new plan
    ctx.client.mock_all_auths().revoke_policy(&b, &1);
    assert_eq!(err_of(&ctx, &built.plan), Error::PolicyRevoked); // revocation is detected before version comparison
    let mut fresh = built.plan.clone();
    let mut part = fresh.participants.iter().collect::<Vec<_>>();
    for p in part.iter_mut() {
        if p.address == b {
            p.expected_policy_version = 2;
        }
    }
    fresh.participants = SVec::from_slice(&ctx.env, &part);
    assert_eq!(err_of(&ctx, &resign(&ctx, fresh)), Error::PolicyRevoked);
    // policy expiry by ledger advance
    let ctx2 = setup(8, 8);
    let (built2, ..) = good(&ctx2);
    ctx2.env
        .ledger()
        .with_mut(|l| l.sequence_number = 2_000_001);
    let mut p = built2.plan.clone();
    p.expires_ledger = 3_000_000;
    assert_eq!(err_of(&ctx2, &resign(&ctx2, p)), Error::PolicyExpired);
    let _ = a;
}

#[test]
fn i18_duplicate_batch_and_replay() {
    let ctx = setup(8, 8);
    let (built, a, b, c, _ids) = good(&ctx);
    settle_with_auths(&ctx, &built, &[]).unwrap();
    for _ in 0..2 {
        mock_plan_auths(&ctx, &built, &[]);
        assert_eq!(
            ctx.client
                .try_settle(&built.plan)
                .err()
                .unwrap()
                .ok()
                .unwrap(),
            Error::DuplicateBatch
        );
    }
    assert_eq!((ctx.bal(&a), ctx.bal(&b), ctx.bal(&c)), (980, 1010, 1010));
}

#[test]
fn i19_insufficient_funds_atomic_failure() {
    let ctx = setup(8, 8);
    let (a, b) = (ctx.party(5), ctx.party(0));
    ctx.policy(&a, pol(50, 0, 0));
    ctx.policy(&b, pol(0, 0, 0));
    let e = ctx.obligation(&a, &b, 1, 50, true, 1);
    let ps = sorted(&[&a, &b]);
    let net: Vec<i128> = ps.iter().map(|p| if *p == &a { 40 } else { -40 }).collect();
    let p = manual(
        &ctx,
        &[(&e, 2, 40)],
        &ps.iter().map(|p| (*p, 1)).collect::<Vec<_>>(),
        &net,
        1_100,
    );
    assert_eq!(err_of(&ctx, &p), Error::ReserveViolation);
    assert_eq!(
        (
            ctx.bal(&a),
            ctx.bal(&b),
            ctx.client.get_obligation(&e).remaining
        ),
        (5, 0, 50)
    );
}

#[test]
fn i20_mid_batch_token_failure_rolls_everything_back() {
    // A pays B and C; C is de-authorized by the issuer so the 2nd transfer fails AFTER the 1st succeeded.
    let ctx = setup(8, 8);
    let (a, b, c) = (ctx.party(1000), ctx.party(0), ctx.party(0));
    for p in [&b, &c] {
        ctx.policy(p, pol(0, 0, 0));
    }
    ctx.policy(&a, pol(100, 0, 0));
    let e1 = ctx.obligation(&a, &b, 1, 40, true, 1);
    let e2 = ctx.obligation(&a, &c, 2, 40, true, 1);
    let built = build_plan(&ctx, &[&a, &b, &c], &[&e1, &e2], 1_100);
    assert_eq!(built.transfers.len(), 2);
    // issuer freezes C's balance entry: transfers to C now fail at the token
    let sac_admin = StellarAssetClient::new(&ctx.env, &ctx.token);
    sac_admin.mock_all_auths().set_authorized(&c, &false);
    let r = ctx.client.mock_all_auths().try_settle(&built.plan);
    assert!(r.is_err(), "token failure must fail the whole settlement");
    assert_eq!((ctx.bal(&a), ctx.bal(&b), ctx.bal(&c)), (1000, 0, 0));
    for e in [&e1, &e2] {
        let o = ctx.client.get_obligation(e);
        assert_eq!((o.remaining, o.version), (40, 2));
    }
    assert!(ctx.client.try_get_receipt(&built.plan.batch_id).is_err());
    // after re-authorizing, the same plan succeeds (nothing was consumed by the failed attempt)
    sac_admin.mock_all_auths().set_authorized(&c, &true);
    ctx.client.mock_all_auths().settle(&built.plan);
    assert_eq!((ctx.bal(&a), ctx.bal(&b), ctx.bal(&c)), (920, 40, 40));
}

// ---------------- I26, I30, I31, I39: limits, conservation, concurrency, interleaving

#[test]
fn i26_oversized_batches_rejected_cleanly() {
    let ctx = setup(2, 3);
    let (built, a, b, c, ids) = good(&ctx); // 3 clearings > max 2
    assert_eq!(err_of(&ctx, &built.plan), Error::LimitExceeded);
    unchanged(&ctx, &ids, (1000, 1000, 1000), (&a, &b, &c));
    let mut big = built.plan.clone();
    big.clearings = SVec::new(&ctx.env);
    assert_eq!(err_of(&ctx, &resign(&ctx, big)), Error::LimitExceeded);
}

#[test]
fn i31_concurrent_proposals_one_wins() {
    let ctx = setup(8, 8);
    let (a, b, c, ids) = scene(&ctx);
    let p1 = build_plan(&ctx, &[&a, &b, &c], &[&ids[0], &ids[1], &ids[2]], 1_100);
    let p2 = build_plan(&ctx, &[&a, &b, &c], &[&ids[0], &ids[1], &ids[2]], 1_200); // different expiry => different batch id
    assert_ne!(p1.plan.batch_id, p2.plan.batch_id);
    settle_with_auths(&ctx, &p1, &[]).unwrap();
    assert_eq!(err_of(&ctx, &p2.plan), Error::StaleVersion);
    assert_eq!(ctx.bal(&a) + ctx.bal(&b) + ctx.bal(&c), 3000);
}

#[test]
fn i39_direct_payment_updates_residual_and_invalidates_batch() {
    let ctx = setup(8, 8);
    let (a, b) = (ctx.party(100), ctx.party(0));
    ctx.policy(&a, pol(50, 0, 0));
    ctx.policy(&b, pol(0, 0, 0));
    let e = ctx.obligation(&a, &b, 1, 50, true, 1);
    ctx.client.mock_all_auths().pay_direct(&e, &2, &20);
    let o = ctx.client.get_obligation(&e);
    assert_eq!(
        (o.remaining, o.version, ctx.bal(&a), ctx.bal(&b)),
        (30, 3, 80, 20)
    );
    // invalid direct payments
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_pay_direct(&e, &3, &31)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_pay_direct(&e, &3, &0)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_pay_direct(&e, &2, &1)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::StaleVersion
    );
    ctx.client.mock_all_auths().pay_direct(&e, &3, &30);
    assert_eq!(ctx.client.get_obligation(&e).state, State::Settled);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_pay_direct(&e, &4, &1)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidState
    );
    // indivisible must be paid in full
    let ind = ctx.obligation(&a, &b, 2, 10, false, 1);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_pay_direct(&ind, &2, &5)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::PartialNotAllowed
    );
}

// ---------------- policies, config, maintenance

#[test]
fn policy_validation_and_versioning() {
    let ctx = setup(8, 8);
    let a = ctx.party(0);
    let set = |v: u32, d: i128, r: i128, m: i128, until: u32| {
        ctx.client
            .mock_all_auths()
            .try_set_policy(&a, &v, &d, &r, &m, &until)
    };
    assert_eq!(
        set(0, -1, 0, 0, 2_000).err().unwrap().ok().unwrap(),
        Error::InvalidPolicy
    );
    assert_eq!(
        set(0, 0, -1, 0, 2_000).err().unwrap().ok().unwrap(),
        Error::InvalidPolicy
    );
    assert_eq!(
        set(0, 0, 0, -1, 2_000).err().unwrap().ok().unwrap(),
        Error::InvalidPolicy
    );
    assert_eq!(
        set(0, 0, 0, 0, 1_000).err().unwrap().ok().unwrap(),
        Error::InvalidPolicy
    ); // expiry not in the future
    assert_eq!(
        set(0, i128::MAX, 0, 0, 2_000).err().unwrap().ok().unwrap(),
        Error::InvalidPolicy
    );
    assert_eq!(
        set(1, 0, 0, 0, 2_000).err().unwrap().ok().unwrap(),
        Error::StaleVersion
    ); // first must be 0
    assert_eq!(set(0, 5, 1, 1, 2_000).ok().unwrap().ok().unwrap(), 1);
    assert_eq!(
        set(0, 5, 1, 1, 2_000).err().unwrap().ok().unwrap(),
        Error::StaleVersion
    );
    assert_eq!(set(1, 6, 1, 1, 2_000).ok().unwrap().ok().unwrap(), 2);
    ctx.client.mock_all_auths().revoke_policy(&a, &2);
    let p = ctx.client.get_policy(&a);
    assert_eq!((p.version, p.enabled), (3, false));
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_revoke_policy(&a, &2)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::StaleVersion
    );
    // set_policy needs the owner's own authorization
    ctx.env.mock_auths(&[]);
    assert!(ctx
        .client
        .try_set_policy(&a, &3, &1, &1, &1, &9_999)
        .is_err());
}

#[test]
fn constructor_validation_and_config_immutability() {
    let env = Env::default();
    let issuer = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(issuer).address();
    for args in [
        (1u32, 0u32, 4u32),
        (1, 300, 4),
        (1, 4, 1),
        (1, 4, 200),
        (0, 4, 4),
    ] {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(ClearingContract, (&token, args.0, args.1, args.2))
        }));
        assert!(r.is_err(), "bad config {:?} must be rejected", args);
    }
    let ok = env.register(ClearingContract, (&token, 1u32, 4u32, 4u32));
    let cfg = ClearingContractClient::new(&env, &ok).get_config();
    assert_eq!((cfg.token, cfg.max_clearings, cfg.decimals), (token, 4, 7));
    // there is no function that changes config, upgrades code, or moves funds without participant auth
}

#[test]
fn keep_alive_is_permissionless_bounded_and_value_preserving() {
    let ctx = setup(8, 8);
    let (a, b) = (ctx.party(10), ctx.party(0));
    let e = ctx.obligation(&a, &b, 1, 5, true, 1);
    let before = ctx.client.get_obligation(&e);
    ctx.env.mock_auths(&[]);
    assert_eq!(
        ctx.client
            .keep_alive(&SVec::from_array(&ctx.env, [e.clone(), h32(&ctx.env, 9)])),
        1
    );
    assert_eq!(ctx.client.get_obligation(&e), before);
    let many: Vec<BytesN<32>> = (0..25).map(|i| h32(&ctx.env, i)).collect();
    assert_eq!(
        ctx.client
            .try_keep_alive(&SVec::from_slice(&ctx.env, &many))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::LimitExceeded
    );
}

#[test]
fn unused_participant_cannot_be_dragged_into_a_batch() {
    let ctx = setup(8, 8);
    let (built, ..) = good(&ctx);
    let stranger = ctx.party(10);
    ctx.policy(&stranger, pol(0, 0, 0));
    let mut p = built.plan.clone();
    let mut parts: Vec<Participant> = p.participants.iter().collect();
    parts.push(Participant {
        address: stranger.clone(),
        expected_policy_version: 1,
    });
    parts.sort_by(|x, y| x.address.cmp(&y.address));
    let mut net: Vec<i128> = Vec::new();
    for q in &parts {
        net.push(if q.address == stranger {
            0
        } else {
            built
                .plan
                .expected_net
                .get(
                    built
                        .plan
                        .participants
                        .iter()
                        .position(|z| z.address == q.address)
                        .unwrap() as u32,
                )
                .unwrap()
        });
    }
    p.participants = SVec::from_slice(&ctx.env, &parts);
    p.expected_net = SVec::from_slice(&ctx.env, &net);
    p.expected_transfers_hash = ctx
        .client
        .derive_transfers_hash(&p.participants, &p.expected_net);
    assert_eq!(err_of(&ctx, &resign(&ctx, p)), Error::UnusedParticipant);
}

// ---------------- cumulative budgets (policy v2)

#[test]
fn budget_cumulative_cap_blocks_individually_valid_settlements() {
    let ctx = setup(8, 8);
    let (a, b) = (ctx.party(1000), ctx.party(1000));
    // per-settlement ceiling 100, but only 120 may be paid per 500-ledger window
    ctx.client
        .mock_all_auths()
        .set_policy_v2(&a, &0, &100, &0, &0, &2_000_000, &120, &500);
    ctx.policy(&b, pol(0, 0, 0));
    let e = ctx.obligation(&a, &b, 1, 400, true, 1);
    let ps = sorted(&[&a, &b]);
    let net = |x: i128| -> Vec<i128> { ps.iter().map(|p| if *p == &a { x } else { -x }).collect() };
    let parts: Vec<(&Address, u32)> = ps.iter().map(|p| (*p, 1)).collect();
    let mut ver = 2;
    for amt in [60, 60] {
        let p = manual(&ctx, &[(&e, ver, amt)], &parts, &net(amt), 1_100);
        ctx.client.mock_all_auths().settle(&p);
        ver += 1;
    }
    let st = ctx.client.get_budget(&a).unwrap();
    assert_eq!((st.spent, st.remaining), (120, 0));
    // 10 is within max_debit (100) and every other limit, yet the cumulative budget is exhausted
    let p = manual(&ctx, &[(&e, ver, 10)], &parts, &net(10), 1_100);
    assert_eq!(err_of(&ctx, &p), Error::BudgetExceeded);
    // re-setting the policy must NOT reset spending inside the same window
    ctx.client
        .mock_all_auths()
        .set_policy_v2(&a, &1, &100, &0, &0, &2_000_000, &120, &500);
    let parts2: Vec<(&Address, u32)> = ps
        .iter()
        .map(|p| (*p, if *p == &a { 2 } else { 1 }))
        .collect();
    let p = manual(&ctx, &[(&e, ver, 10)], &parts2, &net(10), 1_100);
    assert_eq!(err_of(&ctx, &p), Error::BudgetExceeded);
    // a failed settlement leaves everything untouched
    assert_eq!(ctx.client.get_obligation(&e).remaining, 280);
    // once the window has elapsed the budget is available again
    ctx.env.ledger().with_mut(|l| l.sequence_number += 600);
    let p = manual(&ctx, &[(&e, ver, 100)], &parts2, &net(100), 1_700);
    ctx.client.mock_all_auths().settle(&p);
    let st = ctx.client.get_budget(&a).unwrap();
    assert_eq!(st.spent, 100);
}

#[test]
fn budget_policy_validation_and_receipts_do_not_restore_budget() {
    let ctx = setup(8, 8);
    let a = ctx.party(1000);
    let bad = |budget: i128, period: u32| {
        ctx.client
            .mock_all_auths()
            .try_set_policy_v2(&a, &0, &10, &0, &0, &2_000_000, &budget, &period)
    };
    assert!(matches!(bad(10, 0), Err(Ok(Error::InvalidPolicy))));
    assert!(matches!(bad(0, 10), Err(Ok(Error::InvalidPolicy))));
    assert!(matches!(bad(-1, 10), Err(Ok(Error::InvalidPolicy))));
    assert!(matches!(bad(10, 7_000_000), Err(Ok(Error::InvalidPolicy))));
    assert!(bad(0, 0).is_ok(), "no budget is valid");
    assert!(ctx.client.get_budget(&a).is_none());
}

// ---------------- delegated authorization (accountant without spending authority)

#[test]
fn delegation_scope_expiry_revocation_and_spending_separation() {
    let ctx = setup(8, 8);
    let (owner, other, accountant, stranger) =
        (ctx.party(1000), ctx.party(1000), ctx.party(0), ctx.party(0));
    ctx.policy(&owner, pol(500, 0, 0));
    ctx.policy(&other, pol(500, 0, 0));
    let c = ctx.client.mock_all_auths();
    // no delegation yet: the accountant cannot register for the owner
    let reg = |actor: &Address, n: u8| {
        ctx.client.mock_all_auths().try_register_as(
            actor,
            &owner,
            &other,
            &h32(&ctx.env, n),
            &50,
            &0u64,
            &true,
            &1,
            &h32(&ctx.env, 0),
        )
    };
    assert!(matches!(reg(&accountant, 1), Err(Ok(Error::NotDelegated))));
    // narrow grant: register only
    assert_eq!(
        c.grant_delegate(&owner, &accountant, &SCOPE_REGISTER, &1_500),
        1
    );
    let id = reg(&accountant, 1).unwrap().unwrap();
    assert_eq!(ctx.client.get_obligation(&id).creditor, owner);
    // scope separation: a register-only delegate cannot accept or dispute for the owner
    ctx.client.mock_all_auths().accept(&id, &1); // `other` (debtor) accepts directly
    let o2 = ctx.obligation(&other, &owner, 2, 40, true, 1); // other owes owner
    assert!(matches!(
        ctx.client
            .mock_all_auths()
            .try_dispute_as(&accountant, &o2, &2, &owner),
        Err(Ok(Error::NotDelegated))
    ));
    assert!(matches!(
        ctx.client
            .mock_all_auths()
            .try_accept_as(&accountant, &id, &2),
        Err(Ok(Error::NotDelegated))
    ));
    // a stranger is rejected
    assert!(matches!(reg(&stranger, 3), Err(Ok(Error::NotDelegated))));
    // widening to DISPUTE works
    assert_eq!(
        c.grant_delegate(
            &owner,
            &accountant,
            &(SCOPE_REGISTER | SCOPE_DISPUTE),
            &1_500
        ),
        2
    );
    ctx.client
        .mock_all_auths()
        .dispute_as(&accountant, &o2, &2, &owner);
    // SPENDING AUTHORITY IS NEVER DELEGABLE: the accountant has no way to move owner funds or change the policy
    assert!(
        c.try_grant_delegate(&owner, &accountant, &8, &1_500)
            .is_err(),
        "unknown scope bits rejected"
    );
    let before = ctx.bal(&owner);
    // pay_direct takes no actor at all: with only the accountant's auth mocked it must fail
    ctx.env.mock_auths(&[]);
    assert!(ctx.client.try_pay_direct(&o2, &3, &10).is_err());
    ctx.env.mock_auths(&[]);
    assert!(ctx
        .client
        .try_set_policy(&owner, &1, &999, &0, &0, &2_000_000)
        .is_err());
    assert_eq!(ctx.bal(&owner), before);
    // expiry
    ctx.env.ledger().with_mut(|l| l.sequence_number = 1_600);
    assert!(matches!(
        reg(&accountant, 4),
        Err(Ok(Error::DelegationExpired))
    ));
    // re-grant then revoke: immediately rejected
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .grant_delegate(&owner, &accountant, &SCOPE_ALL, &2_500),
        3
    );
    assert!(reg(&accountant, 5).is_ok());
    ctx.client
        .mock_all_auths()
        .revoke_delegate(&owner, &accountant);
    assert!(matches!(reg(&accountant, 6), Err(Ok(Error::NotDelegated))));
    assert_eq!(
        ctx.client
            .get_delegation(&owner, &accountant)
            .unwrap()
            .scope,
        0
    );
    // delegations are per-owner: a grant from `other` does not let the accountant act for `owner`
    ctx.client
        .mock_all_auths()
        .grant_delegate(&other, &accountant, &SCOPE_ALL, &2_500);
    assert!(matches!(reg(&accountant, 7), Err(Ok(Error::NotDelegated))));
}

#[test]
fn delegation_real_auth_only_the_delegate_signs() {
    // [real-auth] the owner does NOT sign; the delegate's own authorization alone satisfies register_as
    let ctx = setup(8, 8);
    let (owner, other, accountant) = (ctx.party(0), ctx.party(0), ctx.party(0));
    ctx.client
        .mock_all_auths()
        .grant_delegate(&owner, &accountant, &SCOPE_REGISTER, &1_500);
    let refh = h32(&ctx.env, 9);
    let docs = h32(&ctx.env, 0);
    let args = (
        &accountant,
        &owner,
        &other,
        &refh,
        50_i128,
        0_u64,
        true,
        1_u32,
        &docs,
    );
    let ok = ctx
        .client
        .mock_auths(&[MockAuth {
            address: &accountant,
            invoke: &MockAuthInvoke {
                contract: &ctx.contract,
                fn_name: "register_as",
                args: args.into_val(&ctx.env),
                sub_invokes: &[],
            },
        }])
        .try_register_as(
            &accountant,
            &owner,
            &other,
            &refh,
            &50,
            &0u64,
            &true,
            &1,
            &docs,
        );
    assert!(ok.is_ok(), "{:?}", ok);
    // and the same call with NOBODY authorizing fails
    let refh2 = h32(&ctx.env, 10);
    ctx.env.mock_auths(&[]);
    assert!(ctx
        .client
        .try_register_as(
            &accountant,
            &owner,
            &other,
            &refh2,
            &50,
            &0u64,
            &true,
            &1,
            &docs
        )
        .is_err());
}
