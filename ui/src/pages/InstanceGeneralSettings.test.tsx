// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstanceGeneralSettings } from "./InstanceGeneralSettings";

const api = vi.hoisted(() => ({ getGeneral: vi.fn(), updateGeneral: vi.fn() }));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: api }));
vi.mock("@/api/health", () => ({ healthApi: { get: async () => ({ status: "ok", deploymentMode: "local_trusted" }) } }));
vi.mock("@/components/InstanceTelemetrySetting", () => ({ InstanceTelemetrySetting: () => null }));
vi.mock("@/hooks/useSignOut", () => ({ useSignOut: () => ({ isPending: false, error: null, reset: () => undefined, mutate: () => undefined }) }));
vi.mock("../context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: () => undefined }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const general = (numberFormatLocale: string) => ({
  censorUsernameInLogs: false,
  feedbackDataSharingPreference: "prompt",
  backupRetention: { dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 },
  numberFormatLocale,
});

let root: Root, container: HTMLDivElement, client: QueryClient;
beforeEach(() => {
  api.getGeneral.mockReset().mockResolvedValue(general("en-US"));
  api.updateGeneral.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
});

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function render() {
  await act(async () => root.render(
    <QueryClientProvider client={client}><InstanceGeneralSettings /></QueryClientProvider>,
  ));
  await flush();
}
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const field = () => container.querySelector<HTMLInputElement>('[aria-label="Number format"]')!;
const save = () => [...container.querySelectorAll("button")].find((node) => node.textContent === "Save") as HTMLButtonElement;
const section = () => field().closest("section")!.textContent!.replace(/ /g, " ");

describe("the number format in the general settings", () => {
  it("shows the saved format with a sample amount, and nothing to save", async () => {
    await render();
    expect(field().value).toBe("en-US");
    expect(section()).toContain("Sample: $1,234,567.89");
    expect(save().disabled).toBe(true);
  });

  it("shows en-US for an instance that never chose a format", async () => {
    const { numberFormatLocale: _absent, ...older } = general("en-US");
    api.getGeneral.mockResolvedValue(older);
    await render();
    expect(field().value).toBe("en-US");
    expect(section()).toContain("Sample: $1,234,567.89");
  });

  it("previews a typed format and saves it", async () => {
    api.updateGeneral.mockImplementation(async () => {
      api.getGeneral.mockResolvedValue(general("de-DE"));
      return general("de-DE");
    });
    await render();
    await type("de-DE");
    expect(section()).toContain("Sample: 1.234.567,89 $");
    expect(save().disabled).toBe(false);
    await act(async () => save().click());
    await flush();
    expect(api.updateGeneral.mock.calls[0]![0]).toEqual({ numberFormatLocale: "de-DE" });
    expect(field().value).toBe("de-DE");
    expect(save().disabled).toBe(true);
  });

  it("saves the canonical form of a tag", async () => {
    api.updateGeneral.mockResolvedValue(general("it-IT"));
    await render();
    await type("it-it");
    expect(section()).toContain("Sample: 1.234.567,89 USD");
    await act(async () => save().click());
    await flush();
    expect(api.updateGeneral.mock.calls[0]![0]).toEqual({ numberFormatLocale: "it-IT" });
  });

  it("refuses a tag that is not a language tag", async () => {
    await render();
    for (const tag of ["italian", "it_IT", "zz-ZZ", ""]) {
      await type(tag);
      expect(field().getAttribute("aria-invalid")).toBe("true");
      expect(container.querySelector('[role="alert"]')!.textContent).toBe(
        "Enter a language tag that this browser can format, such as en-US, it-IT or de-DE.",
      );
      expect(section()).not.toContain("Sample:");
      expect(save().disabled).toBe(true);
      await act(async () => field().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    }
    expect(api.updateGeneral).not.toHaveBeenCalled();
  });

  it("shows the server's refusal where the page shows every other save error", async () => {
    api.updateGeneral.mockRejectedValue(new Error("numberFormatLocale is not supported by this server"));
    await render();
    await type("fr-FR");
    await act(async () => save().click());
    await flush();
    expect(container.textContent).toContain("numberFormatLocale is not supported by this server");
    expect(field().value).toBe("fr-FR");
  });
});
