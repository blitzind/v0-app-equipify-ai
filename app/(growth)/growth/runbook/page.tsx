"use client"

import { BookOpen } from "lucide-react"
import { GrowthLaunchRunbookPanel } from "@/components/growth/operational/growth-launch-runbook-panel"
import { GrowthAutonomyStatusBanner } from "@/components/growth/autonomy/growth-autonomy-status-banner"
import { GrowthOperatorSetupHealthPanel } from "@/components/growth/operational/growth-operator-setup-health-panel"
import { GrowthWorkspacePageHeader } from "@/components/growth/shell/growth-workspace-page-header"
import { GrowthWorkspacePageContent } from "@/components/growth/shell/growth-workspace-page-content"

export default function GrowthLaunchRunbookPage() {
  return (
    <GrowthWorkspacePageContent>
      <GrowthWorkspacePageHeader
        title="Launch Runbook"
        description="How to Launch an EQUIP:OPS Campaign — prospect search through booked demo."
        icon={BookOpen}
        iconClassName="bg-indigo-50 text-indigo-600"
      />
      <div className="space-y-8">
        <GrowthAutonomyStatusBanner />
        <GrowthOperatorSetupHealthPanel />
        <GrowthLaunchRunbookPanel embedded />
      </div>
    </GrowthWorkspacePageContent>
  )
}
