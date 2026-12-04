import { Suspense } from "react";
import { BrandSide } from "@/components/shell/brand-side";
import { SideSkeleton } from "@/components/shell/parts";
import { AgentDock } from "@/components/agent-dock";

export default function BrandLayout({ children, params }: LayoutProps<"/brands/[slug]">) {
  return (
    <div className="frame dark">
      <Suspense fallback={<SideSkeleton />}>
        <BrandSide params={params} />
      </Suspense>
      <main className="sheet">{children}</main>
      <AgentDock />
    </div>
  );
}
