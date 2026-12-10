import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Maximize, Minimize } from "lucide-react";
import { Link, useParams } from "@/lib/router";
import { costsApi } from "../api/costs";
import { issuesApi } from "../api/issues";
import { PaperclipLoading } from "../components/AnimatedPaperclipIcon";
import { RunWall } from "../components/RunWall";
import { ToastViewport } from "../components/ToastViewport";
import { Button } from "../components/ui/button";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { useCompany } from "../context/CompanyContext";
import { countTasksDoneSince, msUntilNextLocalDay, startOfLocalDay } from "../lib/mission-control";
import { queryKeys } from "../lib/queryKeys";
import { formatCents, formatNumber } from "../lib/utils";
import { NotFoundPage } from "./NotFound";

/**
 * The run wall alone on a screen, for a second monitor: no sidebar and no
 * breadcrumb bar, the day's cost and finished tasks in the head. It is
 * routed outside the board's layout, so it mounts what it needs of it.
 */
export function MissionControl() {
  const { companyPrefix } = useParams<{ companyPrefix: string }>();
  const { companies, loading, selectedCompanyId, setSelectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const company = companies.find((candidate) => candidate.issuePrefix.toLowerCase() === companyPrefix?.toLowerCase());
  const companyId = company?.id;

  useEffect(() => {
    setBreadcrumbs([{ label: "Mission control" }]);
  }, [setBreadcrumbs]);

  // The live events follow the selected company, and no layout selects it here.
  useEffect(() => {
    if (companyId && companyId !== selectedCompanyId) setSelectedCompanyId(companyId, { source: "route_sync" });
  }, [companyId, selectedCompanyId, setSelectedCompanyId]);

  const fullscreen = useFullscreen();

  if (!company) {
    return loading ? <PaperclipLoading /> : <NotFoundPage scope="invalid_company_prefix" requestedPrefix={companyPrefix} />;
  }

  return (
    <div className="mission-control flex h-dvh flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-normal">Mission control</h1>
          <p className="truncate text-sm text-muted-foreground">{company.name}</p>
        </div>
        <MissionControlFigures companyId={company.id} />
        <div className="flex items-center gap-2">
          {fullscreen.supported && (
            <Button variant="outline" size="sm" onClick={fullscreen.toggle}>
              {fullscreen.active ? <Minimize /> : <Maximize />}
              {fullscreen.active ? "Leave full screen" : "Full screen"}
            </Button>
          )}
          <Button variant="ghost" size="sm" asChild>
            <Link to="/dashboard/live">
              <ArrowLeft />
              Back to the board
            </Link>
          </Button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-auto p-6">
        {selectedCompanyId === company.id && <RunWall companyId={company.id} />}
      </main>
      <ToastViewport />
    </div>
  );
}

/** The day's cost and finished tasks. Live events refresh both reads; the day turns at local midnight. */
function MissionControlFigures({ companyId }: { companyId: string }) {
  const [dayStart, setDayStart] = useState(() => startOfLocalDay(new Date()));
  useEffect(() => {
    const timer = window.setTimeout(() => setDayStart(startOfLocalDay(new Date())), msUntilNextLocalDay(new Date()));
    return () => window.clearTimeout(timer);
  }, [dayStart]);

  const from = dayStart.toISOString();
  const { data: costs } = useQuery({
    queryKey: queryKeys.costs(companyId, from),
    queryFn: () => costsApi.summary(companyId, from),
  });
  const { data: issues } = useQuery({
    queryKey: queryKeys.issues.listIndex(companyId),
    queryFn: ({ signal }) => issuesApi.listCompact(companyId, { projection: "index" }, { signal }),
  });

  const cost = costs ? formatCents(costs.spendCents) : "–";
  const done = issues ? formatNumber(countTasksDoneSince(issues, dayStart)) : "–";
  return (
    <dl className="flex items-start gap-8">
      <Figure label="Cost today" value={cost} />
      <Figure label="Done today" value={done} />
    </dl>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      {/* Keyed by its value: a new figure plays the tick once. */}
      <dd key={value} className="mission-control-figure text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function useFullscreen() {
  const [active, setActive] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const update = () => setActive(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  return {
    supported: document.fullscreenEnabled,
    active,
    // The browser may refuse (no user gesture, a policy): the button then stays as it is.
    toggle: () => void (active ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}),
  };
}
