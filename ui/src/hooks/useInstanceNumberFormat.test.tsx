// @vitest-environment jsdom
import { act, memo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setNumberFormatLocale } from "@/lib/number-format";
import { queryKeys } from "@/lib/queryKeys";
import { formatCents } from "@/lib/utils";
import { useInstanceNumberFormat } from "./useInstanceNumberFormat";

const api = vi.hoisted(() => ({ getGeneral: vi.fn() }));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: api }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A figure that never renders again by itself, like a memoized row of a list. */
const Amount = memo(function Amount() {
  return <output>{formatCents(123456)}</output>;
});
/** The way App uses the hook: the tag keys what is on screen. */
function Board() {
  const numberFormat = useInstanceNumberFormat();
  return <Amount key={numberFormat} />;
}

let root: Root, container: HTMLDivElement, client: QueryClient;
beforeEach(() => {
  api.getGeneral.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  setNumberFormatLocale("en-US");
});

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function render() {
  await act(async () => root.render(<QueryClientProvider client={client}><Board /></QueryClientProvider>));
}
const amount = () => container.textContent!.replace(/ /g, " ");

describe("useInstanceNumberFormat", () => {
  it("writes en-US until the general settings are read, then the instance's format", async () => {
    let resolve!: (value: unknown) => void;
    api.getGeneral.mockReturnValue(new Promise((done) => { resolve = done; }));
    await render();
    expect(amount()).toBe("$1,234.56");
    await act(async () => resolve({ numberFormatLocale: "it-IT" }));
    await flush();
    expect(amount()).toBe("1.234,56 USD");
    expect(api.getGeneral).toHaveBeenCalledTimes(1);
  });

  it("starts in the instance's format when the general settings are already in the cache", async () => {
    client.setQueryData(queryKeys.instance.generalSettings, { numberFormatLocale: "de-DE" });
    api.getGeneral.mockResolvedValue({ numberFormatLocale: "de-DE" });
    await render();
    expect(amount()).toBe("1.234,56 $");
  });

  it("follows a format saved while the board is open", async () => {
    api.getGeneral.mockResolvedValue({ numberFormatLocale: "it-IT" });
    await render();
    await flush();
    expect(amount()).toBe("1.234,56 USD");
    await act(async () => client.setQueryData(queryKeys.instance.generalSettings, { numberFormatLocale: "en-US" }));
    await flush();
    expect(amount()).toBe("$1,234.56");
  });

  it("stays en-US when the read fails, when the server is older, and for a tag the browser cannot format", async () => {
    api.getGeneral.mockRejectedValue(new Error("403"));
    await render();
    await flush();
    expect(amount()).toBe("$1,234.56");
    for (const settings of [{ censorUsernameInLogs: false }, { numberFormatLocale: "zz-ZZ" }]) {
      await act(async () => client.setQueryData(queryKeys.instance.generalSettings, settings));
      await flush();
      expect(amount()).toBe("$1,234.56");
    }
  });

  it("makes no request without a query client", async () => {
    await act(async () => root.render(<Board />));
    await flush();
    expect(amount()).toBe("$1,234.56");
    expect(api.getGeneral).not.toHaveBeenCalled();
  });
});
