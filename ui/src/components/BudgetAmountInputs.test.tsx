// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttentionItem, BudgetIncident, BudgetPolicySummary } from "@paperclipai/shared";
import { setNumberFormatLocale } from "@/lib/number-format";
import { BudgetAlertActions } from "./AttentionInlineVerbs";
import { BudgetIncidentCard } from "./BudgetIncidentCard";
import { BudgetPolicyCard } from "./BudgetPolicyCard";

const budgets = vi.hoisted(() => ({ resolveIncident: vi.fn() }));
vi.mock("../api/budgets", () => ({ budgetsApi: budgets }));
vi.mock("@/lib/router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary: BudgetPolicySummary = {
  policyId: "policy-1", companyId: "company-1", scopeType: "company", scopeId: "company-1", scopeName: "Acme",
  metric: "billed_cents", windowKind: "calendar_month_utc", amount: 500000, reservationCents: "25.0000000",
  observedAmount: 209450, unpricedEventCount: 0, pendingRunCount: 0, remainingAmount: 290550,
  utilizationPercent: 41.89, warnPercent: 80, hardStopEnabled: true, unpricedUsagePolicy: "block",
  notifyEnabled: true, isActive: true, status: "ok", paused: false, pauseReason: null,
  windowStart: new Date("2026-12-01T00:00:00Z"), windowEnd: new Date("2027-01-01T00:00:00Z"),
};
const incident: BudgetIncident = {
  id: "incident-1", companyId: "company-1", policyId: "policy-1", scopeType: "agent", scopeId: "agent-1",
  scopeName: "Builder", metric: "billed_cents", windowKind: "calendar_month_utc",
  windowStart: new Date("2026-12-01T00:00:00Z"), windowEnd: new Date("2027-01-01T00:00:00Z"),
  thresholdType: "hard", amountLimit: 100000, amountObserved: 100500, status: "open",
  approvalId: null, approvalStatus: null, resolvedAt: null,
  createdAt: new Date("2026-12-05T00:00:00Z"), updatedAt: new Date("2026-12-05T00:00:00Z"),
};
const alertItem = {
  id: "attention-1", companyId: "company-1",
  subject: { id: "incident-1", title: "Builder reached its budget", metadata: { amountObserved: 100500, amountLimit: 100000, thresholdType: "hard", observedPercent: 100.5, scopeType: "agent" } },
} as unknown as AttentionItem;

let root: Root, container: HTMLDivElement, client: QueryClient;
beforeEach(() => {
  budgets.resolveIncident.mockReset().mockResolvedValue({});
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  setNumberFormatLocale("en-US");
});

async function render(node: React.ReactNode) {
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const button = (label: string) => [...container.querySelectorAll("button")].find((node) => node.textContent?.includes(label))!;
const inputs = () => [...container.querySelectorAll<HTMLInputElement>("input:not([type=checkbox])")];
const text = () => container.textContent!.replace(/ /g, " ");

describe("the budget field of a policy", () => {
  const onSave = vi.fn();
  const onReservationChange = vi.fn();
  beforeEach(() => { onSave.mockReset(); onReservationChange.mockReset(); });
  const card = () => <BudgetPolicyCard summary={summary} onSave={onSave} onReservationChange={onReservationChange} />;
  /** Types an amount, presses the button if it is enabled, and returns the cents handed to onSave. */
  async function save(value: string) {
    onSave.mockReset();
    await type(inputs()[0]!, value);
    const update = button("Update budget") as HTMLButtonElement;
    if (!update.disabled) await act(async () => update.click());
    return onSave.mock.calls[0]?.[0] as number | undefined;
  }

  it("reads en-US amounts exactly as before", async () => {
    await render(card());
    expect(inputs()[0]!.value).toBe("5000.00");
    expect(inputs()[0]!.placeholder).toBe("0.00");
    expect(text()).toContain("$2,094.50");
    expect(text()).toContain("41.89% of limit");
    expect(await save("1250.50")).toBe(125050);
    expect(await save("1.000")).toBe(100);
    expect(await save("1e3")).toBe(100000);
    expect(await save(" 7 ")).toBe(700);
    expect(await save("")).toBe(0);
    expect(text()).not.toContain("Enter a valid non-negative dollar amount.");
    for (const refused of ["1,000", "1,250.50", "1250,50", "abc", "-5"]) {
      expect(await save(refused)).toBeUndefined();
      expect(text()).toContain("Enter a valid non-negative dollar amount.");
      expect(text()).not.toContain("Write it like");
    }
  });

  it("reads it-IT amounts with a comma and never saves 1.000 as 1", async () => {
    setNumberFormatLocale("it-IT");
    await render(card());
    expect(inputs()[0]!.value).toBe("5000,00");
    expect(inputs()[0]!.placeholder).toBe("0,00");
    expect(text()).toContain("2.094,50 USD");
    expect(text()).toContain("41,89% of limit");
    expect(await save("1250,5")).toBe(125050);
    expect(await save("1250,50")).toBe(125050);
    expect(await save("1250")).toBe(125000);
    for (const refused of ["1.000", "1.250,50", "1250.50", "1,250,50", "abc", "-5"]) {
      expect(await save(refused)).toBeUndefined();
      expect(text()).toContain("Enter a valid non-negative dollar amount. Write it like 1250,50, without a thousands separator.");
    }
  });

  it("reads the per-run reservation the same way", async () => {
    await render(card());
    const reservation = () => container.querySelector<HTMLInputElement>('[aria-label="Reserve per run (USD)"]')!;
    expect(reservation().value).toBe("0.250000000");
    await type(reservation(), "0.75");
    await act(async () => button("Update reservation").click());
    expect(onReservationChange).toHaveBeenLastCalledWith("75.0000000");
    await type(reservation(), "0,75");
    expect((button("Update reservation") as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain("Enter a valid amount of zero or more.");
    expect(text()).not.toContain("Write it like");

    await act(async () => root.unmount());
    root = createRoot(container);
    setNumberFormatLocale("it-IT");
    onReservationChange.mockReset();
    await render(card());
    expect(reservation().value).toBe("0,250000000");
    await type(reservation(), "0,75");
    await act(async () => button("Update reservation").click());
    expect(onReservationChange).toHaveBeenLastCalledWith("75.0000000");
    await type(reservation(), "1.000");
    expect((button("Update reservation") as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain("Enter a valid amount of zero or more. Write it like 1250,50, without a thousands separator.");
  });
});

describe("the new budget of a budget incident", () => {
  const onRaise = vi.fn();
  beforeEach(() => onRaise.mockReset());
  const card = () => <BudgetIncidentCard incident={incident} onRaiseAndResume={onRaise} onKeepPaused={() => undefined} />;
  async function raise(value: string) {
    onRaise.mockReset();
    await type(inputs()[0]!, value);
    const submit = button("Raise budget") as HTMLButtonElement;
    if (!submit.disabled) await act(async () => submit.click());
    return onRaise.mock.calls[0]?.[0] as number | undefined;
  }

  it("reads en-US amounts exactly as before", async () => {
    await render(card());
    expect(inputs()[0]!.value).toBe("1015.00");
    expect(await raise("1250.50")).toBe(125050);
    expect(await raise("1,250.50")).toBeUndefined();
    expect(await raise("1250,50")).toBeUndefined();
    expect(text()).not.toContain("Enter a valid");
  });

  it("reads it-IT amounts with a comma and says why a point is refused", async () => {
    setNumberFormatLocale("it-IT");
    await render(card());
    expect(inputs()[0]!.value).toBe("1015,00");
    expect(await raise("1250,5")).toBe(125050);
    // 2.000 would be read as 2 dollars, below the spend: it is refused, not compared.
    expect(await raise("2.000")).toBeUndefined();
    expect(text()).toContain("Enter a valid non-negative dollar amount. Write it like 1250,50, without a thousands separator.");
    expect(text()).not.toContain("The new budget must exceed current observed spend.");
  });
});

describe("the new limit of a budget alert", () => {
  const actions = () => <BudgetAlertActions item={alertItem} companyId="company-1" />;
  async function raise(value: string) {
    budgets.resolveIncident.mockClear();
    await type(inputs()[0]!, value);
    const submit = button("Raise limit") as HTMLButtonElement;
    if (!submit.disabled) await act(async () => submit.click());
    return budgets.resolveIncident.mock.calls[0]?.[2] as { amount?: number } | undefined;
  }

  it("reads en-US amounts exactly as before", async () => {
    await render(actions());
    expect(inputs()[0]!.value).toBe("1015.00");
    expect(await raise("1250.50")).toEqual({ action: "raise_budget_and_resume", amount: 125050 });
    expect(await raise("1,250.50")).toBeUndefined();
    expect(text()).not.toContain("Enter a valid");
  });

  it("reads it-IT amounts with a comma and refuses a point", async () => {
    setNumberFormatLocale("it-IT");
    await render(actions());
    expect(inputs()[0]!.value).toBe("1015,00");
    expect(await raise("1250,5")).toEqual({ action: "raise_budget_and_resume", amount: 125050 });
    expect(await raise("2.000")).toBeUndefined();
    expect(text()).toContain("Write it like 1250,50, without a thousands separator.");
  });
});
