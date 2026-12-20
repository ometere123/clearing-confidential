use super::*;

/// Golden cycle (docs/spec/02): A->B 100, B->C 80, C->A 60; A cap 20; B and C require >= 10 receipt.
fn cycle(ctx: &Ctx, a_cap: i128, floor: i128) -> (Address, Address, Address, [BytesN<32>; 3]) {
    let (a, b, c) = (ctx.party(1000), ctx.party(1000), ctx.party(1000));
    ctx.policy(&a, pol(a_cap, 0, 0));
    ctx.policy(&b, pol(0, 0, floor));
    ctx.policy(&c, pol(0, 0, floor));
    let e1 = ctx.obligation(&a, &b, 1, 100, true, 1);
    let e2 = ctx.obligation(&b, &c, 2, 80, true, 1);
    let e3 = ctx.obligation(&c, &a, 3, 60, true, 1);
    (a, b, c, [e1, e2, e3])
}

#[test]
fn golden_cycle_with_receipt_floors_settles_exactly() {
    let ctx = setup(8, 8);
    let (a, b, c, [e1, e2, e3]) = cycle(&ctx, 20, 10);
    let built = build_plan(&ctx, &[&a, &b, &c], &[&e1, &e2, &e3], 1_100);
    assert_eq!(built.plan.expected_net.iter().collect::<Vec<_>>().len(), 3);
    // explicit auth trees (NOT mock_all_auths): three distinct signers
    settle_with_auths(&ctx, &built, &[]).expect("settle");
    // 210 discharged, 20 cash moved: A pays 10 to B and 10 to C
    assert_eq!((ctx.bal(&a), ctx.bal(&b), ctx.bal(&c)), (980, 1010, 1010));
    let (o1, o2, o3) = (
        ctx.client.get_obligation(&e1),
        ctx.client.get_obligation(&e2),
        ctx.client.get_obligation(&e3),
    );
    assert_eq!((o1.remaining, o2.remaining, o3.remaining), (20, 10, 0));
    assert_eq!((o1.version, o2.version, o3.version), (3, 3, 3));
    assert_eq!(o3.state, State::Settled);
    assert_eq!(o1.state, State::Accepted);
    let r = ctx.client.get_receipt(&built.plan.batch_id);
    assert_eq!((r.gross_discharge, r.cash_moved), (210, 20));
    // token conservation
    assert_eq!(ctx.bal(&a) + ctx.bal(&b) + ctx.bal(&c), 3000);
    // replay rejected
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

#[test]
fn zero_cash_cycle_needs_all_signatures_and_moves_nothing() {
    let ctx = setup(8, 8);
    let (a, b, c, [e1, e2, e3]) = cycle(&ctx, 0, 0);
    let built = build_plan(&ctx, &[&a, &b, &c], &[&e1, &e2, &e3], 1_100);
    assert!(built.transfers.is_empty());
    // missing the zero-net signer B => fails even though B pays/receives nothing (I12)
    assert!(settle_with_auths(&ctx, &built, &[1]).is_err());
    assert_eq!(
        (
            ctx.client.get_obligation(&e1).remaining,
            ctx.client.get_obligation(&e1).version
        ),
        (100, 2)
    );
    settle_with_auths(&ctx, &built, &[]).expect("zero-cash settle");
    assert_eq!((ctx.bal(&a), ctx.bal(&b), ctx.bal(&c)), (1000, 1000, 1000));
    assert_eq!(ctx.client.get_obligation(&e1).remaining, 40);
    assert_eq!(ctx.client.get_obligation(&e2).remaining, 20);
    assert_eq!(ctx.client.get_obligation(&e3).remaining, 0);
}

#[test]
fn non_circular_path_exact_net_payment() {
    let ctx = setup(8, 8);
    let p: Vec<Address> = (0..5).map(|_| ctx.party(1000)).collect();
    ctx.policy(&p[0], pol(25, 0, 0));
    for a in p.iter().skip(1) {
        ctx.policy(a, pol(0, 0, 0));
    }
    let ids: Vec<BytesN<32>> = (0..4)
        .map(|i| ctx.obligation(&p[i], &p[i + 1], i as u8 + 1, 100, true, 1))
        .collect();
    let refs: Vec<&Address> = p.iter().collect();
    let idr: Vec<&BytesN<32>> = ids.iter().collect();
    let built = build_plan(&ctx, &refs, &idr, 1_100);
    assert_eq!(built.transfers.len(), 1);
    settle_with_auths(&ctx, &built, &[]).expect("path settle");
    assert_eq!((ctx.bal(&p[0]), ctx.bal(&p[4])), (975, 1025));
    for id in &ids {
        assert_eq!(ctx.client.get_obligation(id).remaining, 75);
    }
}

#[test]
fn partial_settlement_then_second_batch_conserves_residuals() {
    // I21
    let ctx = setup(8, 8);
    let (a, b, c, [e1, e2, e3]) = cycle(&ctx, 20, 10);
    let b1 = build_plan(&ctx, &[&a, &b, &c], &[&e1, &e2, &e3], 1_100);
    settle_with_auths(&ctx, &b1, &[]).unwrap();
    // raise A's cap and resolve the rest: residual 20/10/0 -> A->B 20, B->C 10
    ctx.client
        .mock_all_auths()
        .set_policy(&a, &1, &100, &0, &0, &2_000_000);
    ctx.client
        .mock_all_auths()
        .set_policy(&b, &1, &0, &0, &0, &2_000_000);
    ctx.client
        .mock_all_auths()
        .set_policy(&c, &1, &0, &0, &0, &2_000_000);
    let b2 = build_plan(&ctx, &[&a, &b, &c], &[&e1, &e2], 1_100);
    settle_with_auths(&ctx, &b2, &[]).unwrap();
    assert_eq!(
        (
            ctx.client.get_obligation(&e1).remaining,
            ctx.client.get_obligation(&e2).remaining
        ),
        (0, 0)
    );
    assert_eq!(ctx.client.get_obligation(&e1).version, 4); // register=1, accept=2, batch1=3, batch2=4
    assert_eq!(ctx.bal(&a) + ctx.bal(&b) + ctx.bal(&c), 3000);
    // total paid over both batches = total discharged minus netting: A paid 10+10+ (20-... ) conservation holds
    assert_eq!(
        ctx.client.get_receipt(&b2.plan.batch_id).gross_discharge,
        30
    );
}

#[test]
fn reserve_restoration_allows_below_reserve_receiver() {
    // I24: B starts below its reserve (0 < 10); a receipt of 15 restores it.
    let ctx = setup(8, 8);
    let (a, b) = (ctx.party(20), ctx.party(0));
    ctx.policy(&a, pol(20, 5, 0));
    ctx.policy(&b, pol(0, 10, 0));
    let e = ctx.obligation(&a, &b, 1, 20, true, 1);
    let built = build_plan(&ctx, &[&a, &b], &[&e], 1_100);
    settle_with_auths(&ctx, &built, &[]).unwrap();
    assert_eq!((ctx.bal(&a), ctx.bal(&b)), (5, 15));
    assert_eq!(ctx.client.get_obligation(&e).remaining, 5);
}
