import Link from "next/link";
import { WorkedExample } from "@/components/WorkedExample";

export default function Home() {
  return (
    <div className="wrap">
      <section className="hero dark" aria-labelledby="h">
        <div className="grid g2" style={{ alignItems: "center", gap: 40 }}>
          <div className="stack" style={{ ["--gap" as any]: "24px" }}>
            <span className="eyebrow">Obligation clearing · Stellar Soroban</span>
            <h1 id="h" className="h1"><span className="hl" style={{ backgroundImage: "linear-gradient(transparent 64%, #b88a50 64% 90%, transparent 90%)" }}>Settle more.</span> Keep your business running.</h1>
            <p className="lede">Companies owe each other in circles. Clearing finds the payments that cancel out, discharges as much as your own limits allow, and moves only the cash that is left. Nothing executes unless every party signs and the contract re-checks every limit.</p>
            <div className="row"><Link className="btn btn-bronze" href="/demo">Try the demo</Link><Link className="btn btn-ghost" href="/app">Connect wallet</Link></div>
            <p className="mono" style={{ fontSize: 12, letterSpacing: ".1em", color: "#b9c4e3", textTransform: "uppercase" }}>Testnet only · Non-custodial · No real funds</p>
          </div>
          <WorkedExample />
        </div>
      </section>

      <section className="block" aria-labelledby="fl">
        <span className="eyebrow">Synthetic optimizer example</span>
        <h2 id="fl" className="h2" style={{ marginTop: 12, maxWidth: "24ch" }}>210 discharged. 20 moved. 30 left open.</h2>
        <p className="lede" style={{ marginTop: 12, maxWidth: "62ch" }}>In this sample, A owes B 100, B owes C 80, and C owes A 60. A can spend at most 20; B and C each require at least 10 in receipts. The inherited Standard-mode optimizer finds a plan that discharges 210 of 240 in the model. This is an off-chain mathematical example, not a Clearing Confidential settlement or proof of a Testnet transaction.</p>
        <div className="row" style={{ marginTop: 16 }}>
          <Link className="btn btn-ghost" href="/developers/downloads">Download the sample input and result</Link>
          <Link className="btn btn-ghost" href="/lab">Explore the optimizer lab</Link>
          <Link className="btn btn-ghost" href="/app/confidential">Confidential mode status</Link>
        </div>
        <p className="label" style={{ marginTop: 8, fontSize: 13 }}>The sample certificate is checked locally against its synthetic input. It does not establish a real settlement, confidential computation, or hidden on-chain transfers.</p>
      </section>

      <section className="block" aria-labelledby="mr">
        <span className="eyebrow">Measured result · synthetic benchmark</span>
        <h2 id="mr" className="h2" style={{ marginTop: 12, maxWidth: "26ch" }}>When limits bind, plain netting discharges less.</h2>
        <p className="lede" style={{ marginTop: 12, maxWidth: "66ch" }}>On 718 synthetic networks with per-party spend caps, protected reserves and receipt floors, plain multilateral netting, held to the same limits, reached a strictly lower priority-weighted discharge than Clearing in 307 and tied in 411. It was never higher, because that is the objective Clearing maximizes. Where the outcome is equal, the cash moved is the same. Every optimal plan carries a certificate anyone can check, and the contract re-enforces every limit on-chain.</p>
        <div className="row" style={{ marginTop: 16 }}><Link className="btn btn-ghost" href="/docs/benchmarks">Read the benchmark</Link><Link className="btn btn-ghost" href="/lab">Compare in the lab</Link></div>
      </section>

      <section className="block" aria-labelledby="p">
        <span className="eyebrow">The business problem</span>
        <h2 id="p" className="h2" style={{ marginTop: 12, maxWidth: "20ch" }}>Everyone is owed money. Nobody has the cash to go first.</h2>
        <div className="grid g3" style={{ marginTop: 32 }}>
          <div className="card accent"><h3 className="h3">Paying gross is wasteful</h3><p className="lede" style={{ fontSize: 16, marginTop: 8 }}>If A pays B, B pays C and C pays A, each needs full cash before anyone is paid. The cycle itself needs none.</p></div>
          <div className="card accent"><h3 className="h3">Limits stay yours</h3><p className="lede" style={{ fontSize: 16, marginTop: 8 }}>Set a spend cap, a protected balance and a minimum receipt. The plan never exceeds them, and the contract enforces them again at settlement.</p></div>
          <div className="card accent"><h3 className="h3">What cannot clear stays open</h3><p className="lede" style={{ fontSize: 16, marginTop: 8 }}>Invoices that would break a limit are left alone, shown as open, and never silently written off.</p></div>
        </div>
      </section>

      <section className="block ivory" style={{ borderRadius: 24, padding: "clamp(28px,5vw,64px)" }} aria-labelledby="t">
        <span className="eyebrow">Trust boundary</span>
        <h2 id="t" className="h2" style={{ marginTop: 12, maxWidth: "22ch" }}>Optimal off-chain. Enforced on-chain. Checkable by anyone.</h2>
        <div className="grid g3" style={{ marginTop: 32 }}>
          <div className="card"><span className="chip info">Off-chain</span><h3 className="h3" style={{ marginTop: 10 }}>The optimizer proves its answer</h3><p className="label" style={{ marginTop: 8, fontSize: 15 }}>An exact integer solver returns a plan plus a certificate. A second, independent implementation re-checks the certificate before the interface will call it verified.</p></div>
          <div className="card"><span className="chip ok">On-chain</span><h3 className="h3" style={{ marginTop: 10 }}>The contract enforces feasibility</h3><p className="label" style={{ marginTop: 8, fontSize: 15 }}>Every party signs the exact plan. The contract rechecks live balances, caps, reserves and receipt floors and settles all-or-nothing. It does not verify optimality on-chain, and we say so.</p></div>
          <div className="card"><span className="chip warn">Authority</span><h3 className="h3" style={{ marginTop: 10 }}>Soroban decides what happened</h3><p className="label" style={{ marginTop: 8, fontSize: 15 }}>Our database only coordinates. A settlement is shown as confirmed only after the receipt is read back from the chain.</p></div>
        </div>
      </section>

      <section className="block" aria-labelledby="pr">
        <span className="eyebrow">Proof, not promises</span>
        <h2 id="pr" className="h2" style={{ marginTop: 12, maxWidth: "22ch" }}>Check the work yourself.</h2>
        <div className="grid g3" style={{ marginTop: 32 }}>
          <Link href="/lab" className="card" style={{ textDecoration: "none", color: "inherit" }}><h3 className="h3">Lab →</h3><p className="label" style={{ marginTop: 8, fontSize: 15 }}>Compare against fair baselines, sweep a spend cap, and paste any certificate into the checker.</p></Link>
          <Link href="/app/confidential" className="card" style={{ textDecoration: "none", color: "inherit" }}><h3 className="h3">Confidential mode status →</h3><p className="label" style={{ marginTop: 8, fontSize: 15 }}>See which privacy capabilities are implemented, experimental, or still unavailable.</p></Link>
          <Link href="/developers" className="card" style={{ textDecoration: "none", color: "inherit" }}><h3 className="h3">API, SDK and CLI →</h3><p className="label" style={{ marginTop: 8, fontSize: 15 }}>Solve and verify from your own code, offline, with the same engine.</p></Link>
        </div>
      </section>
    </div>
  );
}
