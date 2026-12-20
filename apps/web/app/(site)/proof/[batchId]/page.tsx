import Link from "next/link";

export default async function Proof({ params }: { params: Promise<{ batchId: string }> }) {
  const { batchId } = await params;
  return (
    <div className="wrap" style={{ paddingTop: 32, paddingBottom: 56 }}>
      <p className="label">Stellar Testnet · {batchId === "latest" ? "latest proof" : "proof record"}</p>
      <h1 className="h2" style={{ margin: "12px 0" }}>No confidential settlement proof is published</h1>
      <p className="lede">Clearing Confidential has not completed a private multilateral clearing round or a confidential asset settlement. The upstream Clearing application has public settlement evidence, but it is not evidence for this confidential extension.</p>
      <div className="banner warn" role="note" style={{ margin: "22px 0" }}><b>Current proof scope.</b> A separate stateless Groth16 verifier experiment checks an amount-cap statement on Testnet. It does not prove the completeness or optimality of a clearing result, authorize participants, or settle assets.</div>
      <div className="row">
        <Link className="btn btn-primary" href="/app/confidential">Confidential mode status</Link>
        <Link className="btn" href="/lab/confidential-commitment">Open the research demonstration</Link>
        <a className="btn" href="https://github.com/ometere123/clearing-confidential/blob/work/EVIDENCE_INDEX.md">View the evidence index</a>
      </div>
    </div>
  );
}
