import type { IncomingMessage } from "node:http";
import type { Request, RequestHandler } from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const DEFAULT_DEV_ORIGINS = [
  "http://localhost:3100",
  "http://127.0.0.1:3100",
];

function parseOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Resolve the host used for same-origin checks without letting a direct client
 * promote its own X-Forwarded-Host value into the trusted-origin set. Express
 * compiles the operator's TRUST_PROXY setting into `trust proxy fn`; only a
 * trusted immediate peer may supply the forwarded host.
 */
export type TrustProxyFn = (address: string, hop: number) => boolean;

/** What the origin rule reads from a request, whether Express parsed it or not. */
type OriginSource = {
  header: (name: string) => string | undefined;
  remoteAddress: string | undefined;
  trustProxy: TrustProxyFn | undefined;
};

function requestHost(source: OriginSource): string | undefined {
  const host = source.header("host")?.trim();

  if (
    source.remoteAddress
    && typeof source.trustProxy === "function"
    && source.trustProxy(source.remoteAddress, 0)
  ) {
    return source.header("x-forwarded-host")?.split(",")[0]?.trim() || host;
  }

  return host;
}

function expressSource(req: Request): OriginSource {
  return {
    header: (name) => req.header(name),
    remoteAddress: req.socket?.remoteAddress,
    trustProxy: req.app?.get("trust proxy fn") as TrustProxyFn | undefined,
  };
}

function trustedOriginsForRequest(source: OriginSource) {
  const origins = new Set(DEFAULT_DEV_ORIGINS.map((value) => value.toLowerCase()));
  const host = requestHost(source);
  if (host) {
    origins.add(`http://${host}`.toLowerCase());
    origins.add(`https://${host}`.toLowerCase());
  }
  // Behind some reverse proxies the Host / X-Forwarded-Host header may
  // not match the public URL (for example when TLS terminates at the
  // edge and the inbound Host is an internal service name). Trust the
  // explicitly-configured PAPERCLIP_PUBLIC_URL when it's set.
  const publicUrl = parseOrigin(process.env.PAPERCLIP_PUBLIC_URL?.trim());
  if (publicUrl) origins.add(publicUrl);
  return origins;
}

/**
 * Return the browser origin only when it is the same origin Paperclip's CSRF
 * guard accepts for this request. Callers may use this as browser-reachability
 * evidence, but must still apply any protocol-specific constraints (for
 * example OAuth requiring HTTPS outside loopback).
 */
export function trustedBoardMutationOrigin(req: Request): string | null {
  const allowedOrigins = trustedOriginsForRequest(expressSource(req));
  const origin = parseOrigin(req.header("origin"));
  if (origin && allowedOrigins.has(origin)) return origin;

  const refererOrigin = parseOrigin(req.header("referer"));
  if (refererOrigin && allowedOrigins.has(refererOrigin)) return refererOrigin;

  return null;
}

/**
 * A WebSocket upgrade never reaches the middleware above, and a browser sends
 * it cross-site without a preflight. A browser always names the page's origin
 * on an upgrade, so an upgrade that carries an Origin must come from the board
 * itself. Clients that send none (the CLI, agents) are not browsers.
 */
export function isTrustedUpgradeOrigin(req: IncomingMessage, trustProxy?: TrustProxyFn): boolean {
  const header = (name: string) => {
    const value = req.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const named = header("origin");
  if (named === undefined) return true;
  const origin = parseOrigin(named);
  return origin !== null
    && trustedOriginsForRequest({ header, remoteAddress: req.socket?.remoteAddress, trustProxy }).has(origin);
}

export function boardMutationGuard(): RequestHandler {
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    if (req.actor.type !== "board") {
      next();
      return;
    }

    // The local board is ambient authority: every request to this server gets
    // it, including a "simple" cross-site one (a form or multipart post) that a
    // page on another site sends without a preflight. A browser names its
    // origin on such a request, so one that names an origin must name the
    // board's own. The CLI and agents send none and are not held to it.
    if (req.actor.source === "local_implicit") {
      if (req.header("origin") !== undefined && !trustedBoardMutationOrigin(req)) {
        res.status(403).json({ error: "Board mutation requires trusted browser origin" });
        return;
      }
      next();
      return;
    }

    // Board bearer keys, trusted Cloud tenant calls, and signed Cloud control
    // assertions are not browser-session requests.
    // In these modes, origin/referer headers can be absent; do not block those mutations.
    if (
      req.actor.source === "board_key"
      || req.actor.source === "mcp_oauth"
      || req.actor.source === "cloud_tenant"
      || req.actor.source === "cloud_control"
    ) {
      next();
      return;
    }

    if (!trustedBoardMutationOrigin(req)) {
      res.status(403).json({ error: "Board mutation requires trusted browser origin" });
      return;
    }

    next();
  };
}
