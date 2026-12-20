import { DocsShell } from "@/components/docs/DocsShell";
import { developersNav } from "@/lib/docs/content";
export default function Layout({ children }: { children: React.ReactNode }) { return <DocsShell section="developers" nav={developersNav()}>{children}</DocsShell>; }
