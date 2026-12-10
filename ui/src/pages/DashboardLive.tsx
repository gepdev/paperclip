import { useEffect } from "react";
import { ArrowLeft, MonitorUp, RadioTower } from "lucide-react";
import { Link } from "@/lib/router";
import { EmptyState } from "../components/EmptyState";
import { RUN_WALL_RUN_LIMIT, RunWall } from "../components/RunWall";
import { Button } from "../components/ui/button";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { useCompany } from "../context/CompanyContext";

export function DashboardLive() {
  const { selectedCompanyId, companies } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();

  useEffect(() => {
    setBreadcrumbs([
      { label: "Dashboard", href: "/dashboard" },
      { label: "Live runs" },
    ]);
  }, [setBreadcrumbs]);

  if (!selectedCompanyId) {
    return (
      <EmptyState
        icon={RadioTower}
        message={companies.length === 0 ? "Create an organization to view live runs." : "Select an organization to view live runs."}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Dashboard
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-normal text-foreground">Live agent runs</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Runs in progress with their live output, followed by the most recent finished runs.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <span>Showing up to {RUN_WALL_RUN_LIMIT}</span>
          {/* A new tab: the page is made for a window of its own on another screen. */}
          <Button variant="outline" size="sm" asChild>
            <Link to="/dashboard/mission-control" target="_blank" rel="noopener">
              <MonitorUp />
              Mission control
            </Link>
          </Button>
        </div>
      </div>

      <RunWall companyId={selectedCompanyId} />
    </div>
  );
}
