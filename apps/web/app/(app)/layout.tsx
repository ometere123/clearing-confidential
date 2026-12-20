import "./ws.css";
/** Application environment: a persistent workspace shell (sidebar + slim header), rendered by AppGate once the wallet session exists. No marketing footer. */
export default function AppGroupLayout({ children }: { children: React.ReactNode }) { return <div className="ws">{children}</div>; }
