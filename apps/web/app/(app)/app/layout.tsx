import { AppGate } from "@/components/AppGate";
export const metadata = { title: "App" };
export default function Layout({ children }: { children: React.ReactNode }) { return <AppGate>{children}</AppGate>; }
