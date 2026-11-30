// @vitest-environment jsdom

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { HeartbeatRun } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IssueStatusChart, niceCeiling, RunActivityChart, SuccessRateChart, summarizeRunActivity } from "./ActivityCharts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-20T12:00:00.000Z"));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function render(ui: ReactNode) {
  flushSync(() => {
    root.render(ui);
  });
}

function createRun(overrides: Partial<HeartbeatRun> = {}): HeartbeatRun {
  return {
    id: "run-1",
    companyId: "company-1",
    agentId: "agent-1",
    issueId: null,
    responsibleUserId: null,
    invocationSource: "on_demand",
    triggerDetail: "manual",
    status: "succeeded",
    startedAt: new Date("2026-04-20T11:58:00.000Z"),
    finishedAt: new Date("2026-04-20T11:59:00.000Z"),
    error: null,
    wakeupRequestId: null,
    exitCode: 0,
    signal: null,
    usageJson: null,
    resultJson: null,
    sessionIdBefore: null,
    sessionIdAfter: null,
    logStore: null,
    logRef: null,
    logBytes: null,
    logSha256: null,
    logCompressed: false,
    lastOutputAt: null,
    lastOutputSeq: 0,
    lastOutputStream: null,
    lastOutputBytes: null,
    stdoutExcerpt: null,
    stderrExcerpt: null,
    errorCode: null,
    externalRunId: null,
    processPid: null,
    processGroupId: null,
    processStartedAt: null,
    retryOfRunId: null,
    processLossRetryCount: 0,
    scheduledRetryAt: null,
    scheduledRetryAttempt: 0,
    scheduledRetryReason: null,
    livenessState: null,
    livenessReason: null,
    continuationAttempt: 0,
    lastUsefulActionAt: null,
    nextAction: null,
    contextSnapshot: null,
    createdAt: new Date("2026-04-20T11:58:00.000Z"),
    updatedAt: new Date("2026-04-20T11:59:00.000Z"),
    ...overrides,
    scopeKind: overrides.scopeKind ?? "company",
  };
}

describe("ActivityCharts", () => {
  it("renders empty run charts when dashboard aggregate data is temporarily missing", () => {
    render(<RunActivityChart activity={undefined} />);
    expect(container.textContent).toContain("No runs yet");

    render(<SuccessRateChart activity={undefined} />);
    expect(container.textContent).toContain("No runs yet");
  });

  it("still aggregates raw agent runs for detail charts", () => {
    render(
      <RunActivityChart
        runs={[
          createRun({ id: "run-success", status: "succeeded" }),
          createRun({ id: "run-failed", status: "failed", errorCode: "provider_quota" }),
        ]}
      />,
    );

    expect(container.textContent).not.toContain("No runs yet");
    // Tooltip now carries the per-day breakdown (incl. failure error codes).
    const dayCell = container.querySelector("[aria-label^='2026-04-20: 2 runs']");
    expect(dayCell).not.toBeNull();
    expect(dayCell?.getAttribute("aria-label")).toContain("provider_quota: 1");
  });

  it("renders a distinct recovered segment and legend for recovered restart kills", () => {
    render(
      <RunActivityChart
        activity={[
          {
            date: "2026-04-20",
            succeeded: 3,
            failed: 1,
            recovered: 4,
            other: 0,
            total: 8,
            failedByErrorCode: { process_lost: 1 },
          },
        ]}
      />,
    );

    expect(container.textContent).toContain("Recovered");
    const dayCell = container.querySelector("[aria-label*='recovered: 4']");
    expect(dayCell).not.toBeNull();
  });

  it("picks an even axis top that the tallest bar nearly reaches", () => {
    expect([0, 1, 2, 3, 5, 9, 10, 11, 47, 102, 340, 1000, 1001].map(niceCeiling))
      .toEqual([2, 2, 2, 4, 6, 10, 10, 12, 50, 120, 400, 1000, 1200]);
    for (let value = 1; value <= 5000; value += 7) {
      const top = niceCeiling(value);
      expect(top).toBeGreaterThanOrEqual(value);
      expect(top % 2).toBe(0);
      if (value >= 10) expect(top).toBeLessThanOrEqual(value * 1.4);
    }
  });

  it("summarises a run window, counting recovered runs as successes", () => {
    const day = { date: "2026-04-20", succeeded: 6, failed: 2, recovered: 2, other: 0, total: 10, failedByErrorCode: {} };
    expect(summarizeRunActivity([day, { ...day, date: "2026-04-21" }])).toEqual({ total: 20, successRate: 0.8 });
    expect(summarizeRunActivity([])).toEqual({ total: 0, successRate: null });
    expect(summarizeRunActivity(undefined)).toEqual({ total: 0, successRate: null });
  });

  it("gives every chart a table twin with the same numbers", () => {
    render(
      <RunActivityChart
        activity={[{ date: "2026-04-20", succeeded: 3, failed: 1, recovered: 0, other: 2, total: 6, failedByErrorCode: { process_lost: 1 } }]}
      />,
    );
    const runRow = [...container.querySelectorAll("table tbody tr")].map((row) => row.textContent);
    expect(container.querySelector("caption")?.textContent).toBe("Runs per day by outcome");
    expect([...container.querySelectorAll("table thead th")].map((cell) => cell.textContent)).toEqual(["Day", "Succeeded", "Failed", "Other"]);
    expect(runRow).toEqual(["2026-04-20312"]);

    render(<SuccessRateChart activity={[{ date: "2026-04-20", succeeded: 3, failed: 1, recovered: 0, other: 0, total: 4, failedByErrorCode: {} }]} />);
    expect([...container.querySelectorAll("table tbody td")].map((cell) => cell.textContent)).toEqual(["3", "4", "75%"]);
    expect(container.querySelector("[role='img']")?.getAttribute("aria-label")).toBe("2026-04-20: 75% (3/4)");
  });

  it("draws one segment per status present and keeps unknown statuses", () => {
    const createdAt = new Date("2026-04-20T09:00:00.000Z");
    render(<IssueStatusChart issues={[{ status: "done", createdAt }, { status: "done", createdAt }, { status: "blocked", createdAt }, { status: "triage", createdAt }]} />);
    expect(container.querySelector("[aria-label='2026-04-20: 4 tasks']")).not.toBeNull();
    expect([...container.querySelectorAll("table thead th")].map((cell) => cell.textContent)).toEqual(["Day", "Done", "Blocked", "triage"]);
    expect(container.querySelector("[aria-label='2026-04-20: 4 tasks'] > div")?.children).toHaveLength(3);
  });
});
