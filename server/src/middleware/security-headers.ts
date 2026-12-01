import { createHash } from "node:crypto";
import type { RequestHandler } from "express";

/**
 * Baseline headers for every response: the board, its assets and the API.
 * They are set before any route runs, so a route that needs something
 * stricter (a sandboxed attachment, an OAuth return page) replaces them.
 *
 * - `nosniff`: a response is only ever used as the type it declares.
 * - `X-Frame-Options: SAMEORIGIN`: no other site can frame the board or an API
 *   response. Same-origin frames stay allowed: plugin launchers frame
 *   `/_plugins/...` and the design lab frames the board itself.
 * - `Referrer-Policy: same-origin`: board URLs carry task and project ids, so
 *   they are not sent to other sites. Same-origin requests keep the referrer;
 *   the board mutation guard falls back to it when a request has no Origin.
 */
export function securityHeaders(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  };
}

export const BOARD_CSP_REPORT_ONLY_HEADER = "Content-Security-Policy-Report-Only";

const INLINE_SCRIPT = /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;

function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    hashes.push(`'sha256-${createHash("sha256").update(match[1] ?? "", "utf8").digest("base64")}'`);
  }
  return hashes;
}

/**
 * The policy the board is meant to run under, for the HTML document that is
 * served. It is sent report-only: the browser logs what the policy would have
 * refused and refuses nothing.
 *
 * The document's own inline scripts (theme bootstrap, startup guard) are
 * allowed by hash, computed from the HTML as served, so no inline script that
 * is not part of the shipped document passes.
 */
export function boardContentSecurityPolicy(html: string): string {
  return [
    "default-src 'self'",
    // blob: the plugin loader imports a plugin's UI module from a blob after it
    // rewrote the module's bare imports. No 'unsafe-inline' and no 'unsafe-eval'.
    ["script-src 'self' blob:", ...inlineScriptHashes(html)].join(" "),
    // Components and their libraries set inline styles and inject style elements.
    "style-src 'self' 'unsafe-inline'",
    // Agent markdown, avatars and previews show images from other hosts; which
    // of them load is the markdown renderer's decision, not this policy's.
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
}

/** Memoizes the policy for the last document served: the HTML only changes with a new build or new branding. */
export function createBoardCspResolver(): (html: string) => string {
  let lastHtml: string | null = null;
  let lastPolicy = "";
  return (html) => {
    if (html !== lastHtml) {
      lastHtml = html;
      lastPolicy = boardContentSecurityPolicy(html);
    }
    return lastPolicy;
  };
}
