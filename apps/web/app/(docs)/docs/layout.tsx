import { DocsShell } from "@/components/docs/DocsShell";
import { docsNav } from "@/lib/docs/content";
export default function Layout({ children }: { children: React.ReactNode }) { return <DocsShell section="docs" nav={docsNav()}>{children}</DocsShell>; }
