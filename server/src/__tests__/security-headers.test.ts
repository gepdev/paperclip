import express from "express";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BOARD_CSP_REPORT_ONLY_HEADER,
  boardContentSecurityPolicy,
  createBoardCspResolver,
  securityHeaders,
} from "../middleware/security-headers.js";

const THEME_SCRIPT = `(() => { document.documentElement.classList.add("dark"); })();`;
const GUARD_SCRIPT = `\n      // startup guard\n      (() => { window.addEventListener("error", () => {}); })();\n    `;
const html = `<!doctype html><html><head><script>${THEME_SCRIPT}</script></head><body><div id="root"></div>` +
  `<script>${GUARD_SCRIPT}</script><script type="module" crossorigin src="/assets/index-abc.js"></script></body></html>`;

function sha256(source: string) {
  return `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;
}

function directives(policy: string) {
  return new Map(policy.split("; ").map((directive) => {
    const [name, ...sources] = directive.split(" ");
    return [name!, sources] as const;
  }));
}

describe("securityHeaders", () => {
  let server: ReturnType<typeof createServer>;
  let port: number;

  beforeAll(async () => {
    const app = express();
    app.use(securityHeaders());
    app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
    app.get("/api/attachments/1/content", (_req, res) => {
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
      res.type("html").send("<p>attachment</p>");
    });
    app.get("/", (_req, res) => res.type("html").set(BOARD_CSP_REPORT_ONLY_HEADER, boardContentSecurityPolicy(html)).send(html));
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  });

  function get(url: string) {
    return new Promise<{ status: number; headers: import("node:http").IncomingHttpHeaders }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: url }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers }));
      });
      req.on("error", reject);
      req.end();
    });
  }

  it.each(["/", "/api/health", "/api/missing"])("sets the baseline on %s", async (url) => {
    const res = await get(url);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(res.headers["referrer-policy"]).toBe("same-origin");
  });

  it("lets a route replace a header with a stricter one", async () => {
    const res = await get("/api/attachments/1/content");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
  });

  it("reports on the board document and enforces no policy on it", async () => {
    const res = await get("/");
    expect(res.headers["content-security-policy-report-only"]).toBe(boardContentSecurityPolicy(html));
    expect(res.headers["content-security-policy"]).toBeUndefined();
    expect((await get("/api/health")).headers["content-security-policy-report-only"]).toBeUndefined();
  });
});

describe("boardContentSecurityPolicy", () => {
  it("allows the document's inline scripts by hash and nothing else inline", () => {
    const script = directives(boardContentSecurityPolicy(html)).get("script-src")!;
    expect(script).toContain(sha256(THEME_SCRIPT));
    expect(script).toContain(sha256(GUARD_SCRIPT));
    expect(script.filter((source) => source.startsWith("'sha256-"))).toHaveLength(2);
    expect(script).toContain("'self'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
  });

  it("keeps the board out of other sites' frames and closes the fallbacks", () => {
    const policy = directives(boardContentSecurityPolicy(html));
    expect(policy.get("default-src")).toEqual(["'self'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'self'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'self'"]);
    expect(policy.get("form-action")).toEqual(["'self'"]);
    expect(policy.get("connect-src")).toEqual(["'self'"]);
  });

  it("follows the document when it changes", () => {
    const resolve = createBoardCspResolver();
    const first = resolve(html);
    expect(resolve(html)).toBe(first);
    const branded = html.replace("</head>", `<script>window.__brand = "x";</script></head>`);
    expect(resolve(branded)).toContain(sha256(`window.__brand = "x";`));
    expect(resolve(html)).toBe(first);
  });
});

describe("app wiring", () => {
  const source = readFileSync(new URL("../app.ts", import.meta.url), "utf8");

  it("sets the baseline before any other middleware", () => {
    const first = source.indexOf("app.use(");
    expect(source.slice(first, first + 40)).toContain("app.use(securityHeaders())");
  });

  it("sends the report-only policy with both static HTML responses", () => {
    expect(source.match(/\.set\(BOARD_CSP_REPORT_ONLY_HEADER, boardCsp\(html\)\)/g)).toHaveLength(2);
    expect(source).not.toMatch(/["']Content-Security-Policy["'], boardCsp/);
  });
});
