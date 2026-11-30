import fs from "node:fs";
import path from "node:path";
import { paperclipConfigSchema } from "@paperclipai/shared";
import { resolveTelemetryConfig } from "@paperclipai/shared/telemetry";
import { conflict } from "./errors.js";
import { readConfigFile } from "./config-file.js";
import { resolvePaperclipConfigPath } from "./paths.js";
import { isCloudManagedInstance } from "./services/cloud-instance.js";
import { getTelemetryClient, setTelemetryEnabled } from "./telemetry.js";

/**
 * The product-telemetry switch as the instance settings page shows it.
 *
 * `telemetry.enabled` in the instance config file stays the one source of
 * truth: the server and the CLI both read it, so a switch kept anywhere else
 * would leave the CLI sending.
 */
export interface TelemetrySetting {
  /** `telemetry.enabled` in the config file (true when the key is absent). */
  enabled: boolean;
  /** Whether this server process is sending events right now. */
  active: boolean;
  /** Set when DO_NOT_TRACK, PAPERCLIP_TELEMETRY_DISABLED or a CI variable forces telemetry off. */
  lockedOffBy: "environment" | null;
  /** False where the config file cannot be changed from here (cloud-managed, or no file). */
  editable: boolean;
}

export function readTelemetrySetting(): TelemetrySetting {
  const enabled = readConfigFile()?.telemetry?.enabled ?? true;
  const lockedOffBy = resolveTelemetryConfig({ enabled: true }).enabled ? null : "environment";
  const editable = !isCloudManagedInstance() && fs.existsSync(resolvePaperclipConfigPath());
  return { enabled, active: getTelemetryClient() !== null, lockedOffBy, editable };
}

/**
 * Saves the switch in the config file and applies it to the running server.
 * Only `telemetry.enabled` changes: the file is edited as raw JSON so every
 * other key, known or not, is written back as it was read.
 */
export function writeTelemetrySetting(enabled: boolean): TelemetrySetting {
  if (isCloudManagedInstance()) {
    throw conflict("Telemetry is managed by the platform on this instance");
  }
  const configPath = resolvePaperclipConfigPath();
  if (!fs.existsSync(configPath)) {
    throw conflict("This instance has no config file to save the telemetry setting in");
  }
  const raw = JSON.parse(fs.readFileSync(configPath, "utf-8")) as Record<string, unknown>;
  const telemetry = raw.telemetry && typeof raw.telemetry === "object" && !Array.isArray(raw.telemetry)
    ? raw.telemetry as Record<string, unknown>
    : {};
  const next = { ...raw, telemetry: { ...telemetry, enabled } };
  // Never replace a config the server can start from with one it cannot.
  paperclipConfigSchema.parse(next);

  const temporaryPath = path.join(path.dirname(configPath), `.${path.basename(configPath)}.tmp-${process.pid}`);
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: "utf-8",
      mode: fs.statSync(configPath).mode & 0o777,
      flag: "wx",
    });
    fs.renameSync(temporaryPath, configPath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }

  setTelemetryEnabled(enabled);
  return readTelemetrySetting();
}
