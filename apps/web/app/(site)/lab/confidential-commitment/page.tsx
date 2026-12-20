import Link from "next/link";
import { ConfidentialCommitmentDemo } from "@/components/ConfidentialCommitmentDemo";

export const metadata = { title: "Confidential commitment lab" };

const tx = {
  valid: "a72c5d67b429806418e88d096efa23841dafe0854d6c37a48b9e21c0a05aed4d",
  wrongCap: "a3a721d37b4ba79e176ea43fae91a623ca1bdae650533c9083e59b988568761e",
  tampered: "4c231561ae77d218ad498e4b98f55c74304e3d659d1f680581fb81d65d1f5241",
  scalar: "38f1ffde188175133434ce761183d6638537d550edccc900ad0b5614cb7747f2",
};

export default function ConfidentialCommitmentLab() {
  return (
    <div className="wrap" style={{ paddingTop: 24, paddingBottom: 48 }}>
      <p className="label"><Link href="/app/confidential">Confidential mode</Link> / Lab</p>
      <h1 className="h2" style={{ margin: "12px 0" }}>Commitment demonstration</h1>
      <p className="lede">A browser-only research demonstration of a salted digest commitment and the existing amount-cap proof receipts. Inputs remain in this page; no obligation is submitted to an API.</p>
      <div style={{ marginTop: 24 }}><ConfidentialCommitmentDemo /></div>
      <section className="card" style={{ marginTop: 24 }} aria-labelledby="testnet-proof-heading">
        <div className="row between"><div><p className="eyebrow">Live Testnet experiment</p><h2 id="testnet-proof-heading" className="h3">A narrow proof, checked on ledger</h2></div><span className="chip warn">Not a clearing proof</span></div>
        <p className="label">The stateless Soroban verifier checks that a private synthetic 64-bit amount opens a public Poseidon commitment and is below a public cap. The public ledger reveals the proof, commitment, cap, caller, and timing.</p>
        <div className="grid g2" style={{ marginTop: 16 }}>
          <div><div className="label">Verifier contract</div><code className="mono">CDLXSLGYSOBAC6WHWBHG6DEUQDBFU44VSUJE7GELSUHD4L3K23SWSVVA</code></div>
          <div><div className="label">Valid proof</div><a href={`https://stellar.expert/explorer/testnet/tx/${tx.valid}`} target="_blank" rel="noopener noreferrer">Succeeded on Testnet ↗</a></div>
          <div><div className="label">Wrong public cap</div><a href={`https://stellar.expert/explorer/testnet/tx/${tx.wrongCap}`} target="_blank" rel="noopener noreferrer">Rejected ↗</a></div>
          <div><div className="label">Tampered proof</div><a href={`https://stellar.expert/explorer/testnet/tx/${tx.tampered}`} target="_blank" rel="noopener noreferrer">Rejected ↗</a></div>
          <div><div className="label">Non-canonical public scalar</div><a href={`https://stellar.expert/explorer/testnet/tx/${tx.scalar}`} target="_blank" rel="noopener noreferrer">Rejected ↗</a></div>
        </div>
        <p className="label" style={{ marginBottom: 0 }}>The proof key came from a local single-operator setup without independent ceremony review. This contract does not register obligations, prove a clearing optimum, authorize participants, or move assets. See the <Link href="/proof/latest">confidential proof status</Link>.</p>
      </section>
    </div>
  );
}
