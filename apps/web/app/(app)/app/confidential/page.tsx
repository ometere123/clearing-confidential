import Link from "next/link";
import { PageHeader, Panel } from "@/components/app/ui";

export const metadata = { title: "Confidential mode" };

export default function ConfidentialWorkspace() {
  return (
    <div className="stack" style={{ ["--gap" as any]: "16px" }}>
      <PageHeader title="Confidential mode" sub="Three parties clear a circle of debts on Stellar Testnet. The amounts stay out of the public record." actions={<span className="chip warn">Testnet demo</span>} />
      <div className="banner" role="status"><b>Private rounds run on their own page.</b> They do not use this workspace, its invoices or its API. A public invoice never becomes private.</div>
      <div className="row"><Link className="btn btn-primary" href="/private">Open a private round</Link><Link className="btn" href="/docs/private-rounds">How it works</Link></div>
      <div className="grid g2">
        <Panel title="Hidden from the public">
          <ul><li>Each debt, and how much of it cleared or stays open</li><li>Every party&apos;s limits</li><li>The totals</li></ul>
        </Panel>
        <Panel title="Not hidden">
          <ul><li>Who takes part and who owes whom</li><li>The final payments, which also show the differences between cleared amounts</li><li>Everything, from the coordinator: that browser makes the proof and sees all amounts</li></ul>
        </Panel>
      </div>
    </div>
  );
}
