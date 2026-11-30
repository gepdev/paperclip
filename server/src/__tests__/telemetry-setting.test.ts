import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@paperclipai/shared/telemetry", async (importOriginal) => ({
  ...await importOriginal<typeof import("@paperclipai/shared/telemetry")>(),
  loadOrCreateState: () => ({
    installId: "test-install",
    salt: "test-salt",
    createdAt: "2026-01-01T00:00:00Z",
    firstSeenVersion: "0.0.0",
  }),
}));
vi.mock("../home-paths.js", () => ({ resolvePaperclipInstanceRoot: () => "/unused-test-instance" }));
vi.mock("../version.js", () => ({ serverVersion: "0.0.0-test" }));

const baseConfig = {
  $meta: { version: 1, updatedAt: "2026-01-01T00:00:00.000Z", source: "onboard" },
  database: { mode: "embedded-postgres" },
  logging: { mode: "file" },
  server: { deploymentMode: "local_trusted", exposure: "private", bind: "loopback", host: "127.0.0.1", port: 3100 },
  telemetry: { enabled: true, keptAsWritten: "yes" },
  futureSection: { unknownToThisVersion: [1, 2, 3] },
};

describe("instance telemetry setting", () => {
  let dir: string;
  let configPath: string;

  beforeEach(() => {
    vi.resetModules();
    for (const key of ["CI", "CONTINUOUS_INTEGRATION", "BUILD_NUMBER", "GITHUB_ACTIONS", "GITLAB_CI", "PAPERCLIP_TELEMETRY_DISABLED", "DO_NOT_TRACK"]) {
      vi.stubEnv(key, "");
    }
    vi.stubEnv("PAPERCLIP_TELEMETRY_ENDPOINT", "http://localhost:9999/ingest");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    dir = mkdtempSync(path.join(tmpdir(), "paperclip-telemetry-setting-"));
    configPath = path.join(dir, "config.json");
    writeFileSync(configPath, `${JSON.stringify(baseConfig, null, 2)}\n`, { mode: 0o600 });
    vi.stubEnv("PAPERCLIP_CONFIG", configPath);
  });

  afterEach(async () => {
    const { getTelemetryClient } = await import("../telemetry.js");
    getTelemetryClient()?.stop();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  it("turns a sending server off at once and drops what was queued", async () => {
    const { initTelemetry, getTelemetryClient } = await import("../telemetry.js");
    const { readTelemetrySetting, writeTelemetrySetting } = await import("../telemetry-setting.js");
    const held = initTelemetry({ enabled: true })!;
    expect(readTelemetrySetting()).toEqual({ enabled: true, active: true, lockedOffBy: null, editable: true });

    expect(writeTelemetrySetting(false)).toEqual({ enabled: false, active: false, lockedOffBy: null, editable: true });
    expect(getTelemetryClient()).toBeNull();
    // A module that still holds the old client can no longer send through it.
    held.trackDynamic("held.reference", {});
    await held.flush();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("changes only telemetry.enabled in the file and keeps its permissions", async () => {
    const { writeTelemetrySetting } = await import("../telemetry-setting.js");
    writeTelemetrySetting(false);
    expect(JSON.parse(readFileSync(configPath, "utf-8"))).toEqual({
      ...baseConfig,
      telemetry: { enabled: false, keptAsWritten: "yes" },
    });
    expect(statSync(configPath).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(["config.json"]);
  });

  it("starts sending again when turned back on, without a second server start event", async () => {
    const { getTelemetryClient } = await import("../telemetry.js");
    const { writeTelemetrySetting } = await import("../telemetry-setting.js");
    writeTelemetrySetting(false);
    expect(writeTelemetrySetting(true)).toMatchObject({ enabled: true, active: true });
    await getTelemetryClient()!.flush();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports the environment lock and stays silent when the file says on", async () => {
    vi.stubEnv("DO_NOT_TRACK", "1");
    const { writeTelemetrySetting } = await import("../telemetry-setting.js");
    expect(writeTelemetrySetting(true)).toEqual({ enabled: true, active: false, lockedOffBy: "environment", editable: true });
  });

  it("refuses to save where there is no config file", async () => {
    rmSync(configPath);
    const { readTelemetrySetting, writeTelemetrySetting } = await import("../telemetry-setting.js");
    expect(readTelemetrySetting().editable).toBe(false);
    expect(() => writeTelemetrySetting(false)).toThrow(/no config file/);
  });
});
