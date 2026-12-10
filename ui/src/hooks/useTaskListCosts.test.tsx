// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useTaskListCosts } from "./useTaskListCosts";

const listTreeCosts = vi.hoisted(() => vi.fn());
vi.mock("@/api/issues", () => ({ issuesApi: { listTreeCosts } }));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
const root = createRoot(host);
let costs: ReturnType<typeof useTaskListCosts>;
function Probe({ ids, enabled }: { ids: string[]; enabled: boolean }) {
  costs = useTaskListCosts("company", ids, enabled);
  return null;
}
const render = async (ids: string[], enabled: boolean, client: QueryClient) => {
  await act(() => root.render(<QueryClientProvider client={client}><Probe ids={ids} enabled={enabled} /></QueryClientProvider>));
  // react-query reports a result on a timer: a flushed promise is not enough.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
};
afterEach(async () => { await act(() => root.render(null)); listTreeCosts.mockReset(); });

it("reads nothing until the column is shown, then one request for a page of tasks", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  listTreeCosts.mockResolvedValue([{ issueId: "a", costCents: 1250 }]);
  await render(["b", "a"], false, client);
  expect(listTreeCosts).not.toHaveBeenCalled();
  expect(costs.byId.size).toBe(0);
  await render(["b", "a"], true, client);
  expect(listTreeCosts).toHaveBeenCalledTimes(1);
  expect(listTreeCosts.mock.calls[0].slice(0, 2)).toEqual(["company", ["a", "b"]]);
  expect([...costs.byId]).toEqual([["a", 1250]]);
  await render(["a", "b"], true, client);
  expect(listTreeCosts).toHaveBeenCalledTimes(1);
});

it("reads a long list in chunks and reports a failed read", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  listTreeCosts.mockImplementation(async (_company: string, ids: string[]) => {
    if (ids.length < 100) throw new Error("Costs unavailable");
    return [{ issueId: ids[0], costCents: 5 }];
  });
  await render(Array.from({ length: 150 }, (_, index) => `task-${String(index).padStart(3, "0")}`), true, client);
  expect(listTreeCosts.mock.calls.map(call => call[1].length)).toEqual([100, 50]);
  expect([...costs.byId]).toEqual([["task-000", 5]]);
  expect(costs.error).toBeInstanceOf(Error);
});
