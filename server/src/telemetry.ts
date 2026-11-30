import path from "node:path";
import {
  TelemetryClient,
  resolveTelemetryConfig,
  loadOrCreateState,
  trackServerStarted,
} from "@paperclipai/shared/telemetry";
import { resolvePaperclipInstanceRoot } from "./home-paths.js";
import { serverVersion } from "./version.js";

let client: TelemetryClient | null = null;
// The client reads this object on every enqueue and flush, so switching it off
// here also silences a client another module still holds.
let clientConfig: { enabled: boolean } | null = null;
let initializationFailed = false;

export function initTelemetry(
  fileConfig?: { enabled?: boolean },
  options: { announceServerStart?: boolean } = {},
): TelemetryClient | null {
  if (client || initializationFailed) return client;

  const config = resolveTelemetryConfig(fileConfig);
  if (!config.enabled) return null;

  let pendingClient: TelemetryClient | null = null;
  try {
    const stateDir = path.join(resolvePaperclipInstanceRoot(), "telemetry");
    pendingClient = new TelemetryClient(
      config,
      () => loadOrCreateState(stateDir, serverVersion),
      serverVersion,
    );
    if (options.announceServerStart !== false) {
      trackServerStarted(pendingClient, { os_platform: process.platform });
    }
    pendingClient.startPeriodicFlush(60_000);
    client = pendingClient;
    clientConfig = config;
    return client;
  } catch {
    pendingClient?.stop();
    initializationFailed = true;
    console.warn("[telemetry] Initialization failed; telemetry is disabled for this process.");
    return null;
  }
}

export function getTelemetryClient(): TelemetryClient | null {
  return client;
}

/**
 * Applies the instance telemetry setting to the running server.
 *
 * Off takes effect at once: events queued but not yet sent are dropped, never
 * flushed, and no retry is left scheduled. On starts a new client, still
 * subject to the environment switches (DO_NOT_TRACK and the like).
 */
export function setTelemetryEnabled(enabled: boolean): boolean {
  if (!enabled) {
    if (clientConfig) clientConfig.enabled = false;
    client?.stop();
    client = null;
    clientConfig = null;
    return false;
  }
  return initTelemetry({ enabled: true }, { announceServerStart: false }) !== null;
}
