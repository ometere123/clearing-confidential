import Link from "next/link";
import deployment from "@/features/private-round/deployment.json";

export default async function Proof({ params }: { params: Promise<{ batchId: string }> }) {
  const { batchId } = await params;
  const latest = batchId === "latest";
  return (
    <div className="wrap" style={{ paddingTop: 32, paddingBottom: 56 }}>
      <p className="label">Stellar Testnet · {latest ? "latest proof" : "proof record"}</p>
      <h1 className="h2" style={{ margin: "12px 0" }}>{latest ? "A private round settled on Testnet" : "This record is not published here"}</h1>
      {latest ? <p className="lede">One transaction checked the proof and all three signatures, then moved the payments. The amounts of the debts are not in it. This round used the public example numbers.</p>
        : <p className="lede">Open a private round with its link, or see the latest recorded settlement.</p>}
      <div className="row" style={{ marginTop: 22 }}>
        {latest && <a className="btn btn-primary" href={`https://stellar.expert/explorer/testnet/tx/${deployment.exampleTransaction}`} target="_blank" rel="noreferrer">See the transaction</a>}
        <Link className="btn" href="/private">Try a private round</Link>
        <a className="btn" href="https://github.com/ometere123/clearing-confidential/blob/work/EVIDENCE.md">Read the evidence</a>
      </div>
    </div>
  );
}
