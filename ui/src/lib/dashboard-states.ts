import type { AttentionSourceKind, AttentionSummary, CompactIssue } from "@paperclipai/shared";

/** A task as the dashboard has it loaded: a row of the compact task index. */
type Issue = Pick<CompactIssue, "id" | "identifier" | "title" | "status" | "displayStatus" | "externalConversationState" | "assigneeAgentId" | "updatedAt" | "completedAt">;

/** The states the dashboard groups the company's work by, in the order a supervisor reads them. */
export const DASHBOARD_STATE_KEYS = ["needs_you", "working", "in_review", "blocked", "done_today"] as const;
export type DashboardStateKey = (typeof DASHBOARD_STATE_KEYS)[number];

export interface DashboardStateRow {
  key: string;
  title: string;
  detail: string | null;
  href: string;
  /** The task behind the row, when there is one: it gives the row its status icon. */
  issue?: Issue;
  /** How many items of the state the row stands for, when it is more than one. */
  stands?: number;
}

export interface DashboardStateGroup {
  key: DashboardStateKey;
  label: string;
  /** Everything in the state, not only the rows shown. */
  count: number;
  rows: DashboardStateRow[];
  /** Where the whole state can be seen. */
  href: string;
  empty: string;
}

/** Rows a group has room for. A fuller group shows one fewer and says how many more there are. */
export const DASHBOARD_STATE_ROW_LIMIT = 4;

type LiveRun = { id: string; agentId: string; agentName: string; issueId?: string | null };
type AgentNames = ReadonlyMap<string, { name: string }>;

const NEEDS_YOU_KINDS: Record<AttentionSourceKind, [singular: string, plural: string]> = {
  issue_thread_interaction: ["question", "questions"],
  decision: ["decision", "decisions"],
  approval: ["approval", "approvals"],
  review: ["stalled review", "stalled reviews"],
  recovery_action: ["recovery action", "recovery actions"],
  failed_run: ["failed run", "failed runs"],
  agent_error_alert: ["agent in error", "agents in error"],
  budget_alert: ["budget alert", "budget alerts"],
  join_request: ["join request", "join requests"],
  blocker_attention: ["blocker", "blockers"],
  productivity_review: ["productivity review", "productivity reviews"],
};

const time = (value: Date | string | null | undefined) => (value ? new Date(value).getTime() : 0);
const taskHref = (issue: Pick<Issue, "id" | "identifier">) => `/issues/${issue.identifier ?? issue.id}`;

function taskRow(issue: Issue, agents: AgentNames): DashboardStateRow {
  const agent = issue.assigneeAgentId ? agents.get(issue.assigneeAgentId)?.name : null;
  return {
    key: issue.id,
    title: issue.title,
    detail: [issue.identifier, agent].filter(Boolean).join(" · ") || null,
    href: taskHref(issue),
    issue,
  };
}

/**
 * Groups what the dashboard already has loaded by state: what waits for the
 * person, what the agents work on now, what is ready for review, what is
 * blocked and what was finished today. It reads no data of its own.
 *
 * The task list the dashboard loads is capped by the server, so `blockedCount`
 * (the server's own count) wins over the rows found here when it is larger.
 */
export function buildDashboardStateGroups({ issues, liveRuns, agents, attention, blockedCount = 0, now = new Date() }: {
  issues: readonly Issue[];
  liveRuns: readonly LiveRun[];
  agents: AgentNames;
  attention: Pick<AttentionSummary, "totalCount" | "countsBySourceKind"> | null | undefined;
  blockedCount?: number;
  now?: Date;
}): DashboardStateGroup[] {
  const issueById = new Map(issues.map((issue) => [issue.id, issue]));
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const needsYou = (Object.entries(attention?.countsBySourceKind ?? {}) as [AttentionSourceKind, number][])
    .filter(([kind, count]) => count > 0 && NEEDS_YOU_KINDS[kind])
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => ({ key: kind, title: `${count} ${NEEDS_YOU_KINDS[kind][count === 1 ? 0 : 1]}`, detail: null, href: "/decisions", stands: count }));

  // One row per task with a live run; a run with no task stands for its agent.
  const working: DashboardStateRow[] = [];
  const seenTasks = new Set<string>();
  for (const run of liveRuns) {
    const issue = run.issueId ? issueById.get(run.issueId) : undefined;
    if (issue) {
      if (seenTasks.has(issue.id)) continue;
      seenTasks.add(issue.id);
      working.push({ ...taskRow(issue, agents), detail: [issue.identifier, run.agentName].filter(Boolean).join(" · ") });
    } else {
      working.push({ key: run.id, title: run.agentName, detail: run.issueId ? "On a task" : "No task", href: `/agents/${run.agentId}` });
    }
  }

  const byStatus = (status: Issue["status"], at: (issue: Issue) => number) =>
    issues.filter((issue) => issue.status === status).sort((a, b) => at(b) - at(a));
  const inReview = byStatus("in_review", (issue) => time(issue.updatedAt));
  const blocked = byStatus("blocked", (issue) => time(issue.updatedAt));
  const doneToday = byStatus("done", (issue) => time(issue.completedAt)).filter((issue) => time(issue.completedAt) >= startOfDay);

  return [
    { key: "needs_you", label: "Needs you", count: attention?.totalCount ?? 0, rows: needsYou, href: "/decisions", empty: "Nothing waits for you." },
    { key: "working", label: "Working", count: working.length, rows: working, href: "/dashboard/live", empty: "No agent is working." },
    { key: "in_review", label: "Ready for review", count: inReview.length, rows: inReview.map((issue) => taskRow(issue, agents)), href: "/issues?view=active", empty: "Nothing to review." },
    { key: "blocked", label: "Blocked", count: Math.max(blocked.length, blockedCount), rows: blocked.map((issue) => taskRow(issue, agents)), href: "/issues?view=blocked", empty: "Nothing is blocked." },
    { key: "done_today", label: "Done today", count: doneToday.length, rows: doneToday.map((issue) => taskRow(issue, agents)), href: "/issues?view=done", empty: "Nothing finished yet today." },
  ];
}

/** The rows a group shows and how many of its items stay behind the "more" link. */
export function visibleDashboardStateRows(group: Pick<DashboardStateGroup, "rows" | "count">): { rows: DashboardStateRow[]; more: number } {
  const shown = (rows: DashboardStateRow[]) => rows.reduce((sum, row) => sum + (row.stands ?? 1), 0);
  if (group.rows.length <= DASHBOARD_STATE_ROW_LIMIT && group.count <= shown(group.rows)) return { rows: group.rows, more: 0 };
  const rows = group.rows.slice(0, DASHBOARD_STATE_ROW_LIMIT - 1);
  return { rows, more: Math.max(0, group.count - shown(rows)) };
}
