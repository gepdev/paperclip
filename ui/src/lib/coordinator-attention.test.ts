import { describe, expect, it } from "vitest";
import { attentionReceiptText, type AttentionItem, type DecisionHistoryItem } from "@paperclipai/shared";
import {
  COORDINATOR_RECENT_DECISION_MS,
  DECISION_HISTORY_OUTCOME_OPTIONS,
  DEFAULT_NEEDS_YOU_TOOLBAR,
  coordinatorAudienceKey,
  coordinatorAssignee,
  coordinatorAssigneeNeedsEveryone,
  coordinatorAssigneeTarget,
  coordinatorCardDetail,
  coordinatorCardTitle,
  decisionHistoryContext,
  decisionHistoryHeadline,
  deleteNeedsYouSavedFilter,
  loadNeedsYouSavedFilters,
  loadNeedsYouToolbar,
  needsYouSavedFiltersStorageKey,
  needsYouToolbarStorageKey,
  openingCoordinatorAssignee,
  pendingDecisionTaskIds,
  recentDecisionReceipts,
  sameNeedsYouToolbar,
  saveNeedsYouSavedFilter,
  saveNeedsYouToolbar,
} from "./coordinator-attention";

describe("Coordinator attention projections", () => {
  it("lists one task for two pending decisions and removes it only after the last decision leaves", () => {
    const first = { subject: { id: "question", kind: "interaction" }, relatedIssue: { id: "task" } } as AttentionItem;
    const second = { subject: { id: "approval", kind: "interaction" }, relatedIssue: { id: "task" } } as AttentionItem;
    expect([...pendingDecisionTaskIds([first, second])]).toEqual(["task"]);
    expect([...pendingDecisionTaskIds([second])]).toEqual(["task"]);
    expect([...pendingDecisionTaskIds([])]).toEqual([]);
  });
  it("decays recent presentation while preserving the source decision history", () => {
    const now = Date.parse("2026-10-26T12:00:00Z");
    const history = [{ id: "question", resolvedAt: new Date(now).toISOString() }, { id: "old", resolvedAt: new Date(now - COORDINATOR_RECENT_DECISION_MS).toISOString() }] as DecisionHistoryItem[];
    expect(recentDecisionReceipts(history, now).map((item) => item.id)).toEqual(["question"]);
    expect(history).toHaveLength(2);
    expect(recentDecisionReceipts(history, now + COORDINATOR_RECENT_DECISION_MS)).toEqual([]);
  });
  it("keeps a task needing a separate stalled-review decision in the same attention projection", () => {
    const review = { sourceKind: "review", subject: { id: "task", kind: "issue", metadata: { reviewAttentionState: "stalled" } } } as unknown as AttentionItem;
    expect([...pendingDecisionTaskIds([review])]).toEqual(["task"]);
    expect([...pendingDecisionTaskIds([])]).toEqual([]);
  });
});

describe("Decision history presentation (PAP-749 task 2e)", () => {
  const entry = (overrides: Partial<DecisionHistoryItem>) => ({
    id: "issue_thread_interaction:a", sourceKind: "issue_thread_interaction", sourceId: "a", issueId: "task-1", issueIdentifier: "PAP-1",
    issueTitle: "Launch copy", title: "Copy review", label: "Withdrawn by user", outcome: "cancelled", resultOutcome: "withdrawn",
    resolvedAt: "2026-10-30T12:00:00.000Z", resolvedByUserId: "scott", resolvedByAgentId: null, agentId: null, agentName: null,
    projectId: null, projectName: null, href: "/PAP/issues/PAP-1#interaction-a", target: null, ...overrides,
  }) as DecisionHistoryItem;

  it("offers Withdrawn, Expired and Closed with task as separate outcome filters", () => {
    expect(DECISION_HISTORY_OUTCOME_OPTIONS.map((option) => option.label)).toEqual(expect.arrayContaining(["Withdrawn", "Expired", "Closed with task"]));
    expect(DECISION_HISTORY_OUTCOME_OPTIONS.find((option) => option.label === "Closed with task")?.value).toBe("issue_closed");
  });

  it("names who withdrew a card and keeps every other label", () => {
    const labels = new Map([["scott", "Scott"]]);
    expect(decisionHistoryHeadline(entry({}), labels)).toBe("Withdrawn by @Scott");
    expect(decisionHistoryHeadline(entry({ resolvedByUserId: null, label: "Withdrawn" }), labels)).toBe("Withdrawn");
    expect(decisionHistoryHeadline(entry({ resultOutcome: null, label: "Approved", outcome: "accepted" }), labels)).toBe("Approved");
  });

  it("names who acted with the receipt's verb for the same action (PAP-767)", () => {
    const labels = new Map([["scott", "Scott"], ["dotta", "Dotta"]]);
    const approved = entry({ resultOutcome: null, label: "Approved", outcome: "accepted", action: { outcome: "approved", detail: null } });
    expect(decisionHistoryHeadline(approved, labels)).toBe("Approved by @Scott");
    expect(decisionHistoryHeadline(approved, labels)).toBe(attentionReceiptText({ outcome: "approved", actorLabel: "Scott" }));
    const keptPaused = entry({ sourceKind: "approval", resultOutcome: null, label: "Kept paused", outcome: "rejected",
      resolvedByUserId: "dotta", action: { outcome: "kept_paused", detail: null } });
    expect(decisionHistoryHeadline(keptPaused, labels)).toBe("Kept paused by @Dotta");
    const decided = entry({ sourceKind: "decision", resultOutcome: null, label: "Ship it", outcome: "decided", action: { outcome: "decided", detail: "Ship it" } });
    expect(decisionHistoryHeadline(decided, labels)).toBe("Decided by @Scott: Ship it");
    // An expired card has no actor: the label stays.
    expect(decisionHistoryHeadline(entry({ resultOutcome: null, label: "Expired", outcome: "expired", resolvedByUserId: null, action: null }), labels)).toBe("Expired");
  });

  it("titles a card the way Needs You shows it, for the Withdraw all stale list (PAP-767)", () => {
    const base = {
      id: "c", sourceKind: "issue_thread_interaction", inlineResolvable: true,
      subject: { id: "i", kind: "interaction", title: "Lingering on a done task", metadata: {} },
      relatedIssue: { id: "t", identifier: "PAP-19", title: "Confirmation on a done task" }, whyNow: "Why",
    } as unknown as AttentionItem;
    // An inline interaction card is named by its task link.
    expect(coordinatorCardTitle(base)).toBe("Confirmation on a done task");
    // Every other card leads with its heading.
    expect(coordinatorCardTitle({ ...base, sourceKind: "approval", subject: { ...base.subject, kind: "approval", title: "Approve the plan" } } as AttentionItem))
      .toBe("Approve the plan");
    expect(coordinatorCardTitle({ ...base, inlineResolvable: false } as AttentionItem)).toBe("Lingering on a done task");
  });

  it("gives a card titled with its bare task or agent name an ask, and explains a stuck task (PAP-770)", () => {
    const blocker = {
      id: "b", sourceKind: "blocker_attention", inlineResolvable: false, whyNow: "Blocks 0 tasks and needs human attention.",
      subject: { id: "t", kind: "issue", title: "Today's weather forecast", metadata: {} }, relatedIssue: null,
      detail: { kind: "blocker", blockingIssue: null, blockedTaskCount: 0, images: [] },
    } as unknown as AttentionItem;
    expect(coordinatorCardTitle(blocker)).toBe("Get “Today's weather forecast” moving again");
    expect(coordinatorCardDetail(blocker, null)).toBe("No one is working on it. Unblock it, reassign it, or nudge its owner.");
    const holding = { ...blocker, detail: { kind: "blocker", blockingIssue: null, blockedTaskCount: 2, images: [] } } as unknown as AttentionItem;
    expect(coordinatorCardDetail(holding, null)).toBe("It's holding up 2 tasks, and no one is working on it. Unblock it, reassign it, or nudge its owner.");
    const agentError = { ...blocker, sourceKind: "agent_error_alert", subject: { id: "a", kind: "agent", title: "Chief of Staff" },
      detail: { kind: "agent_error", agentName: "Chief of Staff", failureReasonExcerpt: null, images: [] } } as unknown as AttentionItem;
    expect(coordinatorCardTitle(agentError)).toBe("Chief of Staff hit an error and needs help");
  });

  it("shows the task, or names an approval that has no task", () => {
    expect(decisionHistoryContext(entry({}))).toBe("PAP-1 · Launch copy");
    expect(decisionHistoryContext(entry({ sourceKind: "approval", issueId: null, issueIdentifier: null, issueTitle: null, title: "Hire a designer" })))
      .toBe("Approval · Hire a designer");
  });
});

describe("who a card is for (PAP-775)", () => {
  const card = (audience: unknown) => ({ audience }) as Pick<AttentionItem, "audience">;
  it("keys a card by its person, No owner yet or Company", () => {
    expect(coordinatorAudienceKey(card({ kind: "user", userId: "dotta", reason: "addressee" }))).toBe("user:dotta");
    expect(coordinatorAudienceKey(card({ kind: "pool", userId: null, reason: "none" }))).toBe("unassigned");
    expect(coordinatorAudienceKey(card({ kind: "company", userId: null, reason: "none" }))).toBe("company");
  });

  it("maps the assignee filter to a view and back", () => {
    expect(coordinatorAssignee("mine", null)).toBe("me");
    expect(coordinatorAssignee("all", null)).toBe("all");
    expect(coordinatorAssignee("all", "dotta")).toBe("user:dotta");
    expect(coordinatorAssignee("archived", null)).toBeNull();
    expect(coordinatorAssigneeTarget("user:dotta", "scott")).toEqual({ view: "all", forUserId: "dotta" });
    expect(coordinatorAssigneeTarget("user:scott", "scott")).toEqual({ view: "mine", forUserId: null });
    expect(coordinatorAssigneeTarget("unassigned", "scott")).toEqual({ view: "unassigned", forUserId: null });
  });

  it("opens on Assigned to you without a kept choice, and honors kept choices the person can open", () => {
    expect(coordinatorAssigneeNeedsEveryone("all")).toBe(true);
    expect(coordinatorAssigneeNeedsEveryone("user:dotta")).toBe(true);
    expect(coordinatorAssigneeNeedsEveryone("me")).toBe(false);
    expect(coordinatorAssigneeNeedsEveryone("unassigned")).toBe(false);
    expect(coordinatorAssigneeNeedsEveryone("company")).toBe(false);

    expect(openingCoordinatorAssignee(null, true)).toBe("me");
    expect(openingCoordinatorAssignee("all", true)).toBe("all");
    expect(openingCoordinatorAssignee(null, false)).toBe("me");
    expect(openingCoordinatorAssignee("me", true)).toBe("me");
    expect(openingCoordinatorAssignee("user:dotta", true)).toBe("user:dotta");
    expect(openingCoordinatorAssignee("user:dotta", false)).toBe("me");
    expect(openingCoordinatorAssignee("all", false)).toBe("me");
    expect(openingCoordinatorAssignee("company", false)).toBe("company");
  });

  const memoryStorage = () => {
    const values = new Map<string, string>();
    return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  };

  it("saves and restores Needs You toolbar state per company and user", () => {
    const storage = memoryStorage();
    const mine = needsYouToolbarStorageKey("company", "scott");
    const kept = { assignee: "user:dotta" as const, agentId: "agent-cos", project: { id: "project-web", name: "Website" }, groupBy: "project" as const };
    saveNeedsYouToolbar(mine, kept, storage);
    expect(loadNeedsYouToolbar(mine, storage)).toEqual(kept);
    expect(loadNeedsYouToolbar(needsYouToolbarStorageKey("company", "dotta"), storage)).toEqual(DEFAULT_NEEDS_YOU_TOOLBAR);
    expect(loadNeedsYouToolbar(needsYouToolbarStorageKey("other-company", "scott"), storage)).toEqual(DEFAULT_NEEDS_YOU_TOOLBAR);
    saveNeedsYouToolbar(null, kept, storage);
    expect(storage.values.size).toBe(1);
  });

  it("reads anything unreadable as its default, field by field", () => {
    const storage = memoryStorage();
    const key = needsYouToolbarStorageKey("company", "scott");
    storage.setItem(key!, JSON.stringify({ assignee: "user:", agentId: 7, project: { id: "", name: "Gone" }, groupBy: "severity" }));
    expect(loadNeedsYouToolbar(key, storage)).toEqual(DEFAULT_NEEDS_YOU_TOOLBAR);
    storage.setItem(key!, JSON.stringify({ assignee: "company", project: { id: "project-web" }, groupBy: "agent" }));
    expect(loadNeedsYouToolbar(key, storage)).toEqual({ ...DEFAULT_NEEDS_YOU_TOOLBAR, assignee: "company", groupBy: "agent" });
    storage.setItem(key!, "{not json");
    expect(loadNeedsYouToolbar(key, storage)).toEqual(DEFAULT_NEEDS_YOU_TOOLBAR);
    const denied = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(loadNeedsYouToolbar(key, denied)).toEqual(DEFAULT_NEEDS_YOU_TOOLBAR);
    expect(() => saveNeedsYouToolbar(key, DEFAULT_NEEDS_YOU_TOOLBAR, denied)).not.toThrow();
  });

  const website = { assignee: "all" as const, agentId: "agent-cos", project: { id: "project-web", name: "Website" }, groupBy: "project" as const };
  const alerts = { ...DEFAULT_NEEDS_YOU_TOOLBAR, assignee: "company" as const, groupBy: "none" as const };

  it("saves named filters per company and user, next to the toolbar and without touching it", () => {
    const storage = memoryStorage();
    const mine = needsYouSavedFiltersStorageKey("company", "scott");
    expect(mine).not.toBe(needsYouToolbarStorageKey("company", "scott"));
    expect(needsYouSavedFiltersStorageKey(null, "scott")).toBeNull();
    expect(needsYouSavedFiltersStorageKey("company", null)).toBeNull();
    expect(loadNeedsYouSavedFilters(mine, storage)).toEqual([]);

    expect(saveNeedsYouSavedFilter(mine, "  Website for everyone ", website, storage)).toEqual([{ name: "Website for everyone", toolbar: website }]);
    expect(saveNeedsYouSavedFilter(mine, "Alerts", alerts, storage)).toEqual([{ name: "Website for everyone", toolbar: website }, { name: "Alerts", toolbar: alerts }]);
    expect(loadNeedsYouSavedFilters(mine, storage)).toEqual([{ name: "Website for everyone", toolbar: website }, { name: "Alerts", toolbar: alerts }]);
    expect(loadNeedsYouSavedFilters(needsYouSavedFiltersStorageKey("company", "dotta"), storage)).toEqual([]);
    expect(loadNeedsYouSavedFilters(needsYouSavedFiltersStorageKey("other-company", "scott"), storage)).toEqual([]);
    expect(loadNeedsYouToolbar(needsYouToolbarStorageKey("company", "scott"), storage)).toEqual(DEFAULT_NEEDS_YOU_TOOLBAR);

    expect(saveNeedsYouSavedFilter(null, "Nowhere", alerts, storage)).toEqual([]);
    expect(storage.values.size).toBe(1);
  });

  it("replaces a saved filter of the same name in place, and saves nothing under an empty name", () => {
    const storage = memoryStorage();
    const key = needsYouSavedFiltersStorageKey("company", "scott");
    saveNeedsYouSavedFilter(key, "First", website, storage);
    saveNeedsYouSavedFilter(key, "Second", alerts, storage);
    expect(saveNeedsYouSavedFilter(key, " First ", alerts, storage)).toEqual([{ name: "First", toolbar: alerts }, { name: "Second", toolbar: alerts }]);
    expect(saveNeedsYouSavedFilter(key, "   ", website, storage)).toHaveLength(2);
    expect(saveNeedsYouSavedFilter(key, "x".repeat(200), website, storage)[2]!.name).toHaveLength(60);
    expect(loadNeedsYouSavedFilters(key, storage)).toHaveLength(3);
  });

  it("deletes one saved filter by name and leaves the others", () => {
    const storage = memoryStorage();
    const key = needsYouSavedFiltersStorageKey("company", "scott");
    saveNeedsYouSavedFilter(key, "First", website, storage);
    saveNeedsYouSavedFilter(key, "Second", alerts, storage);
    expect(deleteNeedsYouSavedFilter(key, "Missing", storage)).toHaveLength(2);
    expect(deleteNeedsYouSavedFilter(key, "First", storage)).toEqual([{ name: "Second", toolbar: alerts }]);
    expect(loadNeedsYouSavedFilters(key, storage)).toEqual([{ name: "Second", toolbar: alerts }]);
    expect(deleteNeedsYouSavedFilter(key, "Second", storage)).toEqual([]);
    expect(loadNeedsYouSavedFilters(key, storage)).toEqual([]);
    expect(deleteNeedsYouSavedFilter(null, "Second", storage)).toEqual([]);
  });

  it("reads unreadable saved filters as none, drops a broken entry and reads each toolbar field by field", () => {
    const storage = memoryStorage();
    const key = needsYouSavedFiltersStorageKey("company", "scott");
    for (const broken of ["{not json", "null", "7", JSON.stringify({ name: "Not a list", toolbar: website }), JSON.stringify("text")]) {
      storage.setItem(key!, broken);
      expect(loadNeedsYouSavedFilters(key, storage)).toEqual([]);
    }
    storage.setItem(key!, JSON.stringify([
      null, "text", 7, [], { name: "No toolbar" }, { name: "Toolbar is text", toolbar: "all" }, { toolbar: website }, { name: 7, toolbar: website }, { name: "  ", toolbar: website },
      { name: " Kept ", toolbar: website, extra: true },
      { name: "Kept", toolbar: alerts },
      { name: "Unknown values", toolbar: { assignee: "user:", agentId: 7, project: { id: "", name: "Gone" }, groupBy: "severity" } },
      { name: "Partly known", toolbar: { assignee: "company", project: { id: "project-web" }, groupBy: "agent" } },
    ]));
    expect(loadNeedsYouSavedFilters(key, storage)).toEqual([
      { name: "Kept", toolbar: website },
      { name: "Unknown values", toolbar: DEFAULT_NEEDS_YOU_TOOLBAR },
      { name: "Partly known", toolbar: { ...DEFAULT_NEEDS_YOU_TOOLBAR, assignee: "company", groupBy: "agent" } },
    ]);
    // A save rewrites the list without the entries that could not be read.
    expect(saveNeedsYouSavedFilter(key, "New", alerts, storage)).toHaveLength(4);
    expect(JSON.parse(storage.values.get(key!)!)).toHaveLength(4);

    const denied = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(loadNeedsYouSavedFilters(key, denied)).toEqual([]);
    expect(saveNeedsYouSavedFilter(key, "Kept for this visit", website, denied)).toEqual([{ name: "Kept for this visit", toolbar: website }]);
    expect(() => deleteNeedsYouSavedFilter(key, "Kept", denied)).not.toThrow();
    expect(loadNeedsYouSavedFilters(key, null)).toEqual([]);
  });

  it("matches a toolbar to a saved one by assignee, agent, project id and grouping", () => {
    expect(sameNeedsYouToolbar(website, { ...website, project: { id: "project-web", name: "Renamed" } })).toBe(true);
    expect(sameNeedsYouToolbar(DEFAULT_NEEDS_YOU_TOOLBAR, { ...DEFAULT_NEEDS_YOU_TOOLBAR, assignee: "me" })).toBe(true);
    expect(sameNeedsYouToolbar(website, { ...website, assignee: "me" })).toBe(false);
    expect(sameNeedsYouToolbar(website, { ...website, agentId: "" })).toBe(false);
    expect(sameNeedsYouToolbar(website, { ...website, project: null })).toBe(false);
    expect(sameNeedsYouToolbar(website, { ...website, project: { id: "project-app", name: "Website" } })).toBe(false);
    expect(sameNeedsYouToolbar(website, { ...website, groupBy: "type" })).toBe(false);
  });
});
