import Link from "next/link";
import { PageHeader, Panel } from "@/components/app/ui";

export const metadata = { title: "Confidential mode" };

export default function ConfidentialWorkspace() {
  return (
    <div className="stack" style={{ ["--gap" as any]: "16px" }}>
      <PageHeader title="Confidential mode" sub="Research capabilities inside the Clearing workspace. The current application does not submit confidential financial data or settle confidential rounds." actions={<span className="chip warn">Experimental</span>} />
      <div className="banner warn" role="status">
        <b>This application has no interactive confidential clearing round yet.</b> A separate Testnet research harness has registered and accepted synthetic encrypted obligations, but the product UI does not run private multilateral optimization or settlement. This page does not silently switch to Standard mode.
      </div>
      <div className="grid g2">
        <Panel title="What is implemented" sub="Evidence-backed experiments, with their scope stated precisely.">
          <ul>
            <li>A local salted commitment demonstration. It binds a value to a digest; it is not an authenticated obligation and does not hide data from whoever creates the commitment.</li>
            <li>An experimental Testnet inventory contract with debtor-authorized registration, creditor acceptance, and all-participant sealing. Four three-wallet rounds are recorded in the public deployment manifest.</li>
            <li>A separate research harness encrypts synthetic obligation payloads to creditor-authorized X25519 keys, authenticates the debtor envelope, and records only commitment and ciphertext digests on chain. The operator sees the synthetic plaintext in process; real data must not be used.</li>
            <li>A Groth16 Soroban verifier experiment for a bounded amount-cap statement. The prover knows the witness; this does not prove a clearing result or conceal settlement transfers.</li>
          </ul>
        </Panel>
        <Panel title="What is not implemented" sub="These remain required before institutional use.">
          <ul>
            <li>A participant workflow in this application, production key lifecycle, or proof of completeness for obligations outside the registered round.</li>
            <li>Private policy-constrained multilateral optimization and an independently checkable optimality proof.</li>
            <li>Proof-bound multi-party settlement authorization, nullifiers, selective disclosure, and financial recovery receipts.</li>
            <li>An operator-private computation architecture or confidential Stellar payment flow.</li>
          </ul>
        </Panel>
      </div>
      <Panel title="Research lab" sub="The demonstrations use synthetic inputs. Do not enter confidential or real financial data.">
        <div className="row">
          <Link className="btn btn-primary" href="/lab/confidential-commitment">Open the commitment demonstration</Link>
          <Link className="btn" href="/lab">Open the Clearing math and verifier lab</Link>
          <Link className="btn" href="/docs/research">Read the research notes</Link>
        </div>
      </Panel>
      <p className="label">Standard mode keeps its existing application architecture. An independent hosted API is not provisioned yet; the workspace will not connect to the original Clearing service.</p>
    </div>
  );
}
