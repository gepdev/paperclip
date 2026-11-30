// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstanceTelemetrySetting } from "./InstanceTelemetrySetting";

const api = vi.hoisted(() => ({ getTelemetry: vi.fn(), setTelemetry: vi.fn() }));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: api }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const on = { enabled: true, active: true, lockedOffBy: null, editable: true };
const off = { enabled: false, active: false, lockedOffBy: null, editable: true };

let root: Root, container: HTMLDivElement, client: QueryClient;
beforeEach(() => {
  api.getTelemetry.mockReset();
  api.setTelemetry.mockReset();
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
async function render(disabled = false) {
  await act(async () => root.render(
    <QueryClientProvider client={client}><InstanceTelemetrySetting disabled={disabled} /></QueryClientProvider>,
  ));
  await flush();
}
const toggle = () => container.querySelector<HTMLButtonElement>('[aria-label="Toggle product telemetry"]')!;
const status = () => container.querySelector('[role="status"]')!.textContent;

describe("InstanceTelemetrySetting", () => {
  it("shows the heading at once and the switch once the setting is read", async () => {
    let resolve!: (value: typeof on) => void;
    api.getTelemetry.mockReturnValue(new Promise((done) => { resolve = done; }));
    await render();
    expect(container.querySelector("h2")!.textContent).toBe("Product telemetry");
    expect(status()).toBe("Reading the setting…");
    expect(toggle().disabled).toBe(true);
    await act(async () => resolve(on));
    await flush();
    expect(status()).toBe("On: this server is sending usage events.");
    expect(toggle().disabled).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("turns telemetry off and shows what the server answered", async () => {
    api.getTelemetry.mockResolvedValue(on);
    api.setTelemetry.mockResolvedValue(off);
    await render();
    await act(async () => toggle().click());
    await flush();
    expect(api.setTelemetry).toHaveBeenCalledWith(false);
    expect(status()).toBe("Off: this server sends no usage events.");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("explains an environment lock", async () => {
    api.getTelemetry.mockResolvedValue({ enabled: true, active: false, lockedOffBy: "environment", editable: true });
    await render();
    expect(status()).toContain("the server environment forbids it");
    expect(status()).toContain("The saved setting is on.");
  });

  it("keeps the switch locked where the config file cannot be changed", async () => {
    api.getTelemetry.mockResolvedValue({ ...off, editable: false });
    await render();
    expect(toggle().disabled).toBe(true);
    expect(container.textContent).toContain("no config file that can be changed from here");
  });

  it("shows a failed save and keeps the previous state", async () => {
    api.getTelemetry.mockResolvedValue(on);
    api.setTelemetry.mockRejectedValue(new Error("Instance admin access required"));
    await render();
    await act(async () => toggle().click());
    await flush();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("Instance admin access required");
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });
});
