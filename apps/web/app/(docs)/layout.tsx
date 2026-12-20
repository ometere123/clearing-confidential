/** Documentation environment: no global site header or footer; each portal supplies its own shell. */
export default function DocsGroupLayout({ children }: { children: React.ReactNode }) { return <main id="main">{children}</main>; }
