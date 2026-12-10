import { AgentIdentity } from "@/components/AgentIdentity";
import { useCombinedInboxTasksEnabled } from "@/hooks/useCombinedInboxTasksEnabled";
import { useResponsibilitiesEnabled } from "@/hooks/useResponsibilitiesEnabled";
import { canStopRun, useStopRun } from "@/hooks/useStopRun";
import { useState, useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "@/lib/router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCompany } from "../context/CompanyContext";
import { useDialogActions } from "../context/DialogContext";
import { useSidebar } from "../context/SidebarContext";
import { THEME_OPTIONS, useTheme } from "../context/ThemeContext";
import { THEME_ICONS } from "./ThemeSwitch";
import { useToastActions } from "../context/ToastContext";
import { issuesApi } from "../api/issues";
import { authApi } from "../api/auth";
import { agentsApi } from "../api/agents";
import { approvalsApi } from "../api/approvals";
import { heartbeatsApi } from "../api/heartbeats";
import { instanceSettingsApi } from "../api/instanceSettings";
import { queryKeys } from "../lib/queryKeys";
import { inboxHref } from "../lib/inbox-destination";
import { useCoordinatorPresentation } from "./coordinator/CoordinatorPresentation";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  CircleDot,
  Compass,
  Bot,
  Hexagon,
  Target,
  LayoutDashboard,
  Inbox,
  DollarSign,
  History,
  SquarePen,
  FileCode2,
  ListTodo,
  Plus,
  MonitorUp,
  RadioTower,
  Search,
  ShieldCheck,
  Square,
} from "lucide-react";
import { Identity } from "./Identity";
import { approvalLabel } from "./ApprovalPayload";
import { agentUrl, projectUrl } from "../lib/utils";
import {
  SEARCH_OPERATOR_QUICK_FILTERS,
  buildSearchPathFromQuery,
  parseSearchQuery,
  type SearchQueryParserContext,
} from "../lib/search-query-parser";
import { companyProjectsQuery } from "@/lib/company-projects-query";

const SEARCH_ALL_VALUE = "__paperclip-search-all__";

export function buildFullSearchPath(query: string, context: SearchQueryParserContext = {}) {
  return buildSearchPathFromQuery(query, context);
}

const ISSUE_DETAIL_PATH_RE = /\/issues\/[^/?#]+(?:$|\?|#|\/)/;

function isOnIssueDetail(pathname: string): boolean {
  return ISSUE_DETAIL_PATH_RE.test(pathname);
}

/** Max promoted project matches kept when typing in the palette. */
const MAX_MATCHED_PROJECTS = 5;
/** Task cap when projects are also promoted, so Tasks can't crowd them out. */
const TASK_LIMIT_WITH_PROJECTS = 6;
const TASK_LIMIT = 10;

/**
 * An operation that needs a target opens its own list in the palette: the runs
 * that can be stopped, the requests that can be approved. Choosing the
 * operation and then its target are two deliberate steps, so neither a stop
 * nor an approval is one stray Enter away.
 */
type PalettePage = "stop-run" | "approve";

const PAGE_COPY: Record<PalettePage, { heading: string; placeholder: string; empty: string }> = {
  "stop-run": { heading: "Stop a run", placeholder: "Stop which run?", empty: "No run is live." },
  approve: { heading: "Approve", placeholder: "Approve which request?", empty: "Nothing waits for approval." },
};

/** A plain board approval asks everything in its title and summary; any other carries a payload to read first. */
const APPROVABLE_IN_PLACE = "request_board_approval";

/** True when every char of `needle` appears in `haystack` in order (fuzzy). */
function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (haystack[j] === needle[i]) i += 1;
  }
  return i === needle.length;
}

/**
 * Score a project against a lowercased query. Higher is a better match;
 * `null` means no match. Prefers name hits (exact > prefix > substring) over
 * description hits, with fuzzy subsequence as a last resort.
 */
function scoreProjectMatch(name: string, description: string, q: string): number | null {
  if (name === q) return 1000;
  // Shorter names rank first, but clamp the length penalty so a prefix match can
  // never sink below the substring band (max 699) for unusually long names —
  // keeps the prefix > substring > description > fuzzy ordering invariant.
  if (name.startsWith(q)) return Math.max(700, 900 - name.length);
  const nameIdx = name.indexOf(q);
  if (nameIdx >= 0) return 700 - nameIdx;
  if (description.includes(q)) return 400;
  if (isSubsequence(q, name)) return 200;
  return null;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<PalettePage | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const { themeName, setTheme } = useTheme();
  const location = useLocation();
  const { selectedCompanyId } = useCompany();
  const { openNewIssue, openNewAgent } = useDialogActions();
  const { isMobile, setSidebarOpen } = useSidebar();
  const searchQuery = query.trim();
  const onIssueDetail = isOnIssueDetail(location.pathname);
  const { data: experimentalSettings } = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const { enabled: combinedInboxTasksEnabled } = useCombinedInboxTasksEnabled();
  const { enabled: responsibilitiesEnabled } = useResponsibilitiesEnabled();
  const coordinatorWorkspace = useCoordinatorPresentation();
  const fileViewerEnabled = experimentalSettings?.enableExperimentalFileViewer === true;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(true);
        if (isMobile) setSidebarOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isMobile, setSidebarOpen]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setPage(null);
    }
  }, [open]);

  function openPage(next: PalettePage) {
    setQuery("");
    setPage(next);
  }

  const { data: agents = [] } = useQuery({
    queryKey: queryKeys.agents.list(selectedCompanyId!),
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId && open,
  });

  const { data: allProjects = [] } = useQuery({
    ...companyProjectsQuery(selectedCompanyId!),
    enabled: !!selectedCompanyId && open,
  });
  const projects = useMemo(
    () => allProjects,
    [allProjects],
  );

  const { data: labels = [] } = useQuery({
    queryKey: queryKeys.issues.labels(selectedCompanyId!),
    queryFn: () => issuesApi.listLabels(selectedCompanyId!),
    enabled: !!selectedCompanyId && open,
  });

  const { data: session } = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
    enabled: open,
  });

  const currentUserId = session?.user?.id ?? session?.session?.userId ?? null;
  const parserContext = useMemo<SearchQueryParserContext>(() => ({
    currentUserId,
    agents,
    projects,
    labels,
  }), [agents, currentUserId, labels, projects]);
  const parsedQuery = useMemo(() => parseSearchQuery(query, parserContext), [parserContext, query]);
  const quickSearchQuery = parsedQuery.query.trim();

  const { data: issues = [] } = useQuery({
    queryKey: queryKeys.issues.list(selectedCompanyId!),
    queryFn: () => issuesApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId && open && searchQuery.length === 0,
  });

  const { data: searchedIssues = [] } = useQuery({
    queryKey: queryKeys.issues.search(selectedCompanyId!, quickSearchQuery, undefined, 10),
    queryFn: () => issuesApi.list(selectedCompanyId!, { q: quickSearchQuery, limit: 10, includeRoutineExecutions: true }),
    enabled: !!selectedCompanyId && open && quickSearchQuery.length > 0,
  });

  // Shared with the dashboard and the sidebar, and kept current by live events.
  const liveRunsQuery = useQuery({
    queryKey: queryKeys.liveRuns(selectedCompanyId!),
    queryFn: () => heartbeatsApi.liveRunsForCompany(selectedCompanyId!),
    enabled: !!selectedCompanyId && open && page === "stop-run",
  });
  const pendingApprovalsQuery = useQuery({
    queryKey: queryKeys.approvals.list(selectedCompanyId!, "pending"),
    queryFn: () => approvalsApi.list(selectedCompanyId!, "pending"),
    enabled: !!selectedCompanyId && open && page === "approve",
  });
  const pageLoading = page === "stop-run" ? liveRunsQuery.isPending : page === "approve" ? pendingApprovalsQuery.isPending : false;

  const stopRun = useStopRun(selectedCompanyId);
  const approve = useMutation({
    mutationFn: (approvalId: string) => approvalsApi.approve(approvalId),
    onSuccess: (_approval, approvalId) => {
      if (selectedCompanyId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.attention(selectedCompanyId) });
        queryClient.invalidateQueries({ queryKey: queryKeys.approvals.list(selectedCompanyId) });
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.approvals.detail(approvalId) });
      pushToast({ title: "Approved", tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not record the approval",
        body: error instanceof Error ? error.message : "Please try again.",
        tone: "error",
      });
    },
  });

  function go(path: string) {
    setOpen(false);
    navigate(path);
  }

  function goFullSearch() {
    go(buildFullSearchPath(searchQuery, parserContext));
  }

  const agentName = (id: string | null) => {
    if (!id) return null;
    return agents.find((a) => a.id === id)?.name ?? null;
  };

  const visibleIssues = useMemo(
    () => (quickSearchQuery.length > 0 ? searchedIssues : issues),
    [issues, searchedIssues, quickSearchQuery],
  );

  // Client-side typeahead ranking over the already-loaded projects. cmdk ranks
  // items by their `value` (which defaults to the rendered name) and would bury
  // or drop description-only matches, so we rank in JS and force-match below.
  const matchedProjects = useMemo(() => {
    if (quickSearchQuery.length === 0) return [];
    const q = quickSearchQuery.toLowerCase();
    return projects
      .map((project) => ({
        project,
        score: scoreProjectMatch(
          project.name.toLowerCase(),
          (project.description ?? "").toLowerCase(),
          q,
        ),
      }))
      .filter((entry): entry is { project: (typeof projects)[number]; score: number } => entry.score !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_MATCHED_PROJECTS)
      .map((entry) => entry.project);
  }, [projects, quickSearchQuery]);

  const showSearchAll = searchQuery.length > 0;
  const showPromotedProjects = showSearchAll && matchedProjects.length > 0;
  const taskLimit = showPromotedProjects ? TASK_LIMIT_WITH_PROJECTS : TASK_LIMIT;
  const showEmptyHint =
    showSearchAll && visibleIssues.length === 0 && matchedProjects.length === 0;

  return (
    <CommandDialog open={open} onOpenChange={(v) => {
        setOpen(v);
        if (v && isMobile) setSidebarOpen(false);
      }}>
      <CommandInput
        placeholder={page ? PAGE_COPY[page].placeholder : "Search tasks, agents, projects..."}
        value={query}
        onValueChange={setQuery}
        onKeyDown={(event) => {
          if (page) {
            // Backspace on an empty field steps back to the full palette.
            if (event.key === "Backspace" && query.length === 0) {
              event.preventDefault();
              setPage(null);
            }
            return;
          }
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            goFullSearch();
            return;
          }
          if (event.key === "Enter" && showEmptyHint) {
            // No task or project matches, so Enter opens the full search,
            // unless the person has moved to a command ("stop a run", "costs").
            const selected = event.currentTarget.closest("[cmdk-root]")?.querySelector('[cmdk-item][aria-selected="true"]');
            if (selected && selected.getAttribute("data-testid") !== "command-search-all") return;
            event.preventDefault();
            goFullSearch();
          }
        }}
      />
      <CommandList>
        <CommandEmpty>
          {page ? (
            pageLoading ? "Loading…" : PAGE_COPY[page].empty
          ) : showSearchAll ? (
            <span>
              No quick task matches. Press{" "}
              <kbd className="rounded border border-border bg-muted px-1 py-0.5 text-(length:--text-nano)">↵</kbd>{" "}
              to <span className="font-medium">search all</span> or keep typing to refine.
            </span>
          ) : (
            "No results found."
          )}
        </CommandEmpty>

        {page === "stop-run" && (
          <CommandGroup heading={PAGE_COPY[page].heading}>
            {(liveRunsQuery.data ?? []).filter(canStopRun).map((run) => {
              const issue = run.issueId ? issues.find((candidate) => candidate.id === run.issueId) : undefined;
              const task = issue ? `${issue.identifier ?? ""} ${issue.title}`.trim() : null;
              return (
                <CommandItem
                  key={run.id}
                  value={`${run.agentName} ${task ?? ""} ${run.id}`}
                  onSelect={() => {
                    setOpen(false);
                    stopRun.mutate(run);
                  }}
                  data-testid="command-stop-run"
                >
                  <Square className="mr-2 h-4 w-4 shrink-0" />
                  <span className="shrink-0">{run.agentName}</span>
                  <span className="ml-2 min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {task ?? (run.issueId ? "On a task" : "No task")}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        {page === "approve" && (
          <CommandGroup heading={PAGE_COPY[page].heading}>
            {(pendingApprovalsQuery.data ?? []).map((approval) => {
              const inPlace = approval.type === APPROVABLE_IN_PLACE;
              const label = approvalLabel(approval.type, approval.payload);
              const summary = typeof approval.payload?.summary === "string" ? approval.payload.summary : null;
              return (
                <CommandItem
                  key={approval.id}
                  value={`${label} ${summary ?? ""} ${approval.id}`}
                  onSelect={() => {
                    if (!inPlace) {
                      go(`/approvals/${approval.id}`);
                      return;
                    }
                    setOpen(false);
                    approve.mutate(approval.id);
                  }}
                  data-testid="command-approve"
                >
                  <ShieldCheck className="mr-2 h-4 w-4 shrink-0" />
                  <span className="min-w-0 truncate">{label}</span>
                  {summary ? (
                    <span className="ml-2 hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:inline">{summary}</span>
                  ) : null}
                  <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">{inPlace ? "approve" : "open to review"}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        {!page && <>
        {showSearchAll ? (
          <CommandGroup heading="Search">
            <CommandItem
              value={`${SEARCH_ALL_VALUE} ${searchQuery}`}
              onSelect={goFullSearch}
              className="bg-accent/40 border border-accent data-[selected=true]:bg-accent/60"
              data-testid="command-search-all"
            >
              <Search className="mr-2 h-4 w-4" />
              <span className="flex-1 truncate">
                Search all for <span className="font-semibold">&ldquo;{searchQuery}&rdquo;</span>
              </span>
              <span className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground">
                <span>open full search</span>
                <kbd className="rounded border border-border bg-background px-1 py-0.5 text-(length:--text-nano)">↵</kbd>
              </span>
            </CommandItem>
          </CommandGroup>
        ) : null}

        {showSearchAll ? <CommandSeparator /> : null}

        <CommandGroup heading="Quick filters">
          {SEARCH_OPERATOR_QUICK_FILTERS.map((chip) => (
            <CommandItem
              key={chip}
              value={`quick-filter ${chip}`}
              onSelect={() => setQuery((current) => current.trim() ? `${current.trim()} ${chip}` : chip)}
              data-testid="command-filter-chip"
            >
              <Search className="mr-2 h-4 w-4" />
              <span className="font-mono text-xs">{chip}</span>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        {showPromotedProjects && (
          <>
            <CommandGroup heading="Projects">
              {matchedProjects.map((project) => (
                <CommandItem
                  key={project.id}
                  value={`${searchQuery} ${project.name}`}
                  onSelect={() => go(projectUrl(project))}
                  data-testid="command-project-match"
                >
                  <Hexagon className="mr-2 h-4 w-4 shrink-0" />
                  <span className="min-w-0 truncate">{project.name}</span>
                  {project.description ? (
                    <span className="ml-2 hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:inline">
                      {project.description}
                    </span>
                  ) : null}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        <CommandGroup heading="Actions">
          <CommandItem
            onSelect={() => {
              setOpen(false);
              openNewIssue();
            }}
          >
            <SquarePen className="mr-2 h-4 w-4" />
            Create new task
            <span className="ml-auto text-xs text-muted-foreground">C</span>
          </CommandItem>
          {onIssueDetail && fileViewerEnabled && (
            <CommandItem
              onSelect={() => {
                setOpen(false);
                window.dispatchEvent(new CustomEvent("paperclip:open-file-viewer"));
              }}
            >
              <FileCode2 className="mr-2 h-4 w-4" />
              Open file in this issue...
              <span className="ml-auto text-xs text-muted-foreground">g f</span>
            </CommandItem>
          )}
          <CommandItem
            onSelect={() => {
              setOpen(false);
              openNewAgent();
            }}
          >
            <Plus className="mr-2 h-4 w-4" />
            Create new agent
          </CommandItem>
          <CommandItem onSelect={() => go("/projects")}>
            <Plus className="mr-2 h-4 w-4" />
            Create new project
          </CommandItem>
          <CommandItem onSelect={() => go("/dashboard/live")} keywords={["run wall", "transcripts"]}>
            <RadioTower className="mr-2 h-4 w-4" />
            Watch live runs
          </CommandItem>
          <CommandItem onSelect={() => go("/dashboard/mission-control")} keywords={["full screen", "second monitor", "wall"]}>
            <MonitorUp className="mr-2 h-4 w-4" />
            Open mission control
          </CommandItem>
          <CommandItem onSelect={() => openPage("stop-run")}>
            <Square className="mr-2 h-4 w-4" />
            Stop a run…
          </CommandItem>
          <CommandItem onSelect={() => openPage("approve")}>
            <ShieldCheck className="mr-2 h-4 w-4" />
            Approve…
          </CommandItem>
          {THEME_OPTIONS.filter((option) => option.value !== themeName).map((option) => {
            const ThemeIcon = THEME_ICONS[option.value];
            return (
              <CommandItem
                key={option.value}
                onSelect={() => {
                  setOpen(false);
                  setTheme(option.value);
                }}
              >
                <ThemeIcon className="mr-2 h-4 w-4" />
                Switch to {option.label.toLowerCase()} theme
              </CommandItem>
            );
          })}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Pages">
          {/* One Dashboard: the Responsibilities home while that experiment is on, the classic one otherwise. */}
          {responsibilitiesEnabled ? (
            <CommandItem onSelect={() => go("/responsibilities")}>
              <Compass className="mr-2 h-4 w-4" />
              Dashboard
            </CommandItem>
          ) : (
            <CommandItem onSelect={() => go("/dashboard")}>
              <LayoutDashboard className="mr-2 h-4 w-4" />
              Dashboard
            </CommandItem>
          )}
          {/* One "Inbox", the one the sidebar and `g i` lead to. Where the task
              inbox is a set of views inside Tasks, those keep their own name. */}
          {(coordinatorWorkspace || !combinedInboxTasksEnabled) && (
            <CommandItem onSelect={() => go(inboxHref(coordinatorWorkspace))}>
              <Inbox className="mr-2 h-4 w-4" />
              Inbox
              {coordinatorWorkspace && <span className="ml-auto text-xs text-muted-foreground">g i</span>}
            </CommandItem>
          )}
          {combinedInboxTasksEnabled && (
            <CommandItem onSelect={() => go("/issues?view=mine")}>
              <ListTodo className="mr-2 h-4 w-4" />
              My work
            </CommandItem>
          )}
          <CommandItem onSelect={() => go("/issues")}>
            <CircleDot className="mr-2 h-4 w-4" />
            Tasks
          </CommandItem>
          <CommandItem onSelect={() => go("/projects")}>
            <Hexagon className="mr-2 h-4 w-4" />
            Projects
          </CommandItem>
          <CommandItem onSelect={() => go("/goals")}>
            <Target className="mr-2 h-4 w-4" />
            Goals
          </CommandItem>
          <CommandItem onSelect={() => go("/agents")}>
            <Bot className="mr-2 h-4 w-4" />
            Agents
          </CommandItem>
          <CommandItem onSelect={() => go("/costs")}>
            <DollarSign className="mr-2 h-4 w-4" />
            Costs
          </CommandItem>
          <CommandItem onSelect={() => go("/activity")}>
            <History className="mr-2 h-4 w-4" />
            Activity
          </CommandItem>
        </CommandGroup>

        {visibleIssues.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Tasks">
              {visibleIssues.slice(0, taskLimit).map((issue) => (
                <CommandItem
                  key={issue.id}
                  value={
                    searchQuery.length > 0
                      ? `${searchQuery} ${issue.identifier ?? ""} ${issue.title}`
                      : undefined
                  }
                  onSelect={() => go(`/issues/${issue.identifier ?? issue.id}`)}
                >
                  <CircleDot className="mr-2 h-4 w-4" />
                  <span className="text-muted-foreground mr-2 font-mono text-xs">
                    {issue.identifier ?? issue.id.slice(0, 8)}
                  </span>
                  <span className="flex-1 truncate">{issue.title}</span>
                  {issue.assigneeAgentId && (() => {
                    const name = agentName(issue.assigneeAgentId);
                    return name ? <AgentIdentity agent={agents?.find((agent) => agent.id === issue.assigneeAgentId) ?? { id: issue.assigneeAgentId, name }} size="sm" className="ml-2 hidden sm:inline-flex" /> : null;
                  })()}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {agents.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Agents">
              {agents.slice(0, 10).map((agent) => (
                <CommandItem key={agent.id} onSelect={() => go(agentUrl(agent))}>
                  <Bot className="mr-2 h-4 w-4" />
                  {agent.name}
                  <span className="text-xs text-muted-foreground ml-2">{agent.role}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {projects.length > 0 && !showSearchAll && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Projects">
              {projects.slice(0, 10).map((project) => (
                <CommandItem key={project.id} onSelect={() => go(projectUrl(project))}>
                  <Hexagon className="mr-2 h-4 w-4" />
                  {project.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
        </>}
      </CommandList>
    </CommandDialog>
  );
}
