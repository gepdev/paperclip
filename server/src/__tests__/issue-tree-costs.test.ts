import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { ISSUE_COST_SUMMARIES_MAX_IDS } from "@paperclipai/shared";
import { agents, companies, costEvents, createDb, issues } from "@paperclipai/db";
import { costService } from "../services/costs.ts";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { hoistModuleGraph } from "./helpers/hoist-module-graph.js";

const mockCostService = vi.hoisted(() => ({
  issueTreeCostRoots: vi.fn(),
  issueTreeCosts: vi.fn(),
}));
const mockAccessService = vi.hoisted(() => ({
  decide: vi.fn(),
  decideReads: vi.fn(),
}));

function registerModuleMocks() {
  vi.doMock("../services/index.js", () => ({
    accessService: () => mockAccessService,
    budgetService: () => ({}),
    costService: () => mockCostService,
    financeService: () => ({}),
    companyService: () => ({}),
    agentService: () => ({}),
    issueService: () => ({}),
    heartbeatService: () => ({ cancelBudgetScopeWork: vi.fn() }),
    logActivity: vi.fn(),
  }));
  vi.doMock("../services/quota-windows.js", () => ({ fetchAllQuotaWindows: vi.fn() }));
}

const root = (id: string, patch: Record<string, unknown> = {}) => ({
  id, companyId: "company-1", projectId: null, parentId: null, assigneeAgentId: null, assigneeUserId: null,
  status: "todo", originKind: "manual", originId: null, responsibleUserId: null, ...patch,
});

describe("issue cost summaries route", () => {
  const routeModules = hoistModuleGraph(registerModuleMocks, async () => {
    const [costsRouteModule, middlewareModule] = await Promise.all([
      vi.importActual<typeof import("../routes/costs.js")>("../routes/costs.js"),
      vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
    ]);
    return { ...costsRouteModule, errorHandler: middlewareModule.errorHandler };
  });

  function createApp(actor: Record<string, unknown> = { type: "board", userId: "board-user", source: "local_implicit" }) {
    const { costRoutes, errorHandler } = routeModules.value;
    const app = express();
    app.use((req, _res, next) => { (req as any).actor = actor; next(); });
    app.use("/api", costRoutes({} as any));
    app.use(errorHandler);
    return app;
  }

  const first = randomUUID();
  const second = randomUUID();
  const path = "/api/companies/company-1/issues/cost-summaries";

  beforeEach(() => {
    vi.clearAllMocks();
    mockCostService.issueTreeCostRoots.mockImplementation(async (_companyId: string, ids: string[]) => ids.map(id => root(id)));
    mockCostService.issueTreeCosts.mockImplementation(async (_companyId: string, ids: string[]) => ids.map(id => ({ issueId: id, costCents: 125 })));
    mockAccessService.decideReads.mockImplementation(async (_actor: unknown, resources: unknown[]) => resources.map(() => ({ allowed: true })));
  });

  it("answers for every requested task in one read of the ledger", async () => {
    const res = await request(createApp()).get(path).query({ ids: `${first},${second.toUpperCase()},${first}` });

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ issueId: first, costCents: 125 }, { issueId: second, costCents: 125 }]);
    expect(mockCostService.issueTreeCostRoots).toHaveBeenCalledWith("company-1", [first, second]);
    expect(mockCostService.issueTreeCosts).toHaveBeenCalledTimes(1);
    expect(mockAccessService.decideReads.mock.calls[0][1]).toEqual([
      { type: "issue", companyId: "company-1", issueId: first, projectId: null, parentIssueId: null, assigneeAgentId: null, assigneeUserId: null, status: "todo" },
      { type: "issue", companyId: "company-1", issueId: second, projectId: null, parentIssueId: null, assigneeAgentId: null, assigneeUserId: null, status: "todo" },
    ]);
  });

  it("leaves out a task the caller may not read", async () => {
    mockAccessService.decideReads.mockImplementation(async (_actor: unknown, resources: Array<{ issueId: string }>) =>
      resources.map(resource => ({ allowed: resource.issueId !== second })));

    const res = await request(createApp()).get(path).query({ ids: `${first},${second}` });

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ issueId: first, costCents: 125 }]);
    expect(mockCostService.issueTreeCosts).toHaveBeenCalledWith("company-1", [first]);
  });

  it("leaves out another person's dashboard conversation and a task of another company", async () => {
    mockCostService.issueTreeCostRoots.mockResolvedValue([root(first, { originKind: "responsibility_dashboard", originId: "someone-else" })]);

    const res = await request(createApp()).get(path).query({ ids: `${first},${second}` });

    expect(res.status).toBe(200);
    expect(mockAccessService.decideReads.mock.calls[0][1]).toEqual([]);
    expect(mockCostService.issueTreeCosts).toHaveBeenCalledWith("company-1", []);
  });

  it("answers an empty list without ids", async () => {
    mockCostService.issueTreeCosts.mockResolvedValue([]);
    for (const query of [{}, { ids: "" }]) {
      const res = await request(createApp()).get(path).query(query);
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    }
    expect(mockCostService.issueTreeCostRoots).toHaveBeenCalledWith("company-1", []);
  });

  it("caps the number of ids and rejects malformed ones", async () => {
    const ids = Array.from({ length: ISSUE_COST_SUMMARIES_MAX_IDS + 1 }, () => randomUUID());
    expect((await request(createApp()).get(path).query({ ids: ids.slice(1).join(",") })).status).toBe(200);
    for (const query of [{ ids: ids.join(",") }, { ids: "not-a-uuid" }, { ids: [first, second] }]) {
      const res = await request(createApp()).get(path).query(query);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain(`at most ${ISSUE_COST_SUMMARIES_MAX_IDS}`);
    }
    expect(mockCostService.issueTreeCosts).toHaveBeenCalledTimes(1);
  });

  it("refuses a caller from another company", async () => {
    const res = await request(createApp({ type: "board", userId: "board-user", source: "session", companyIds: ["company-2"], memberships: [] }))
      .get(path).query({ ids: first });

    expect(res.status).toBe(403);
    expect(mockCostService.issueTreeCostRoots).not.toHaveBeenCalled();
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("issue tree costs", () => {
  let db!: ReturnType<typeof createDb>;
  let costs!: ReturnType<typeof costService>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-issue-tree-costs-");
    db = createDb(tempDb.connectionString);
    costs = costService(db);
  }, 20_000);

  afterEach(async () => {
    await db.delete(costEvents);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  it("sums each task with its visible subtasks, like the single task's summary", async () => {
    const [companyId, otherCompanyId, agentId] = [randomUUID(), randomUUID(), randomUUID()];
    const [rootId, childId, grandchildId, harnessId, siblingId, quietId, foreignId] = Array.from({ length: 7 }, () => randomUUID());
    const company = (id: string) => ({ id, name: "Paperclip", issuePrefix: `T${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`, requireBoardApprovalForNewAgents: false });
    await db.insert(companies).values([company(companyId), company(otherCompanyId)]);
    await db.insert(agents).values({ id: agentId, companyId, name: "Cost Agent", role: "engineer", status: "active", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {} });
    const issue = (id: string, issueNumber: number, patch: Record<string, unknown> = {}) => ({
      id, companyId, title: `Task ${issueNumber}`, status: "todo", priority: "medium", issueNumber, identifier: `TST-${issueNumber}`, ...patch,
    });
    await db.insert(issues).values([
      issue(rootId, 1),
      issue(childId, 2, { parentId: rootId }),
      issue(grandchildId, 3, { parentId: childId }),
      issue(harnessId, 4, { parentId: rootId, workMode: "skill_test", harnessKind: "skill_test" }),
      issue(siblingId, 5),
      issue(quietId, 6),
      issue(foreignId, 7, { companyId: otherCompanyId, identifier: "OTH-7" }),
    ]);
    const event = (issueId: string, costCents: number) => ({
      companyId, agentId, issueId, provider: "openai", biller: "openai", billingType: "metered_api", model: "gpt-5",
      inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, costCents, occurredAt: new Date("2026-04-10T00:00:00.000Z"),
    });
    await db.insert(costEvents).values([
      event(rootId, 100), event(childId, 200), event(childId, 0.5), event(grandchildId, 300),
      event(harnessId, 1000), event(siblingId, 400),
    ]);

    const rows = await costs.issueTreeCosts(companyId, [rootId, childId, siblingId, quietId, foreignId]);

    expect(new Map(rows.map(row => [row.issueId, row.costCents]))).toEqual(new Map([[rootId, 600.5], [childId, 500.5], [siblingId, 400]]));
    for (const row of rows) expect(row.costCents).toBe((await costs.issueTreeSummary(companyId, row.issueId)).costCents);
    expect(await costs.issueTreeCosts(companyId, [])).toEqual([]);
    expect((await costs.issueTreeCostRoots(companyId, [rootId, foreignId])).map(row => row.id)).toEqual([rootId]);
    expect(await costs.issueTreeCostRoots(companyId, [])).toEqual([]);
  });
});
