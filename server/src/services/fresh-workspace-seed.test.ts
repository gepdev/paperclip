import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { materializeFreshWorkspaceSeed, runUntilSilent } from "./fresh-workspace-seed.js";

const execFile = promisify(execFileCallback);
const node = (script: string) => ["-e", script];

describe("runUntilSilent", () => {
  it("lets a command that keeps reporting progress run past the silence limit", async () => {
    // 10 reports, 60 ms apart: 600 ms in total against a 300 ms limit on silence.
    const reporting = "let n = 0; const t = setInterval(() => { process.stderr.write('progress ' + n + '\\r'); if (++n === 10) clearInterval(t); }, 60);";
    await expect(runUntilSilent(process.execPath, node(reporting), { idleMs: 300, maxMs: 10_000 })).resolves.toBeUndefined();
  });

  it("stops a command that reports nothing for the silence limit", async () => {
    const startedAt = Date.now();
    await expect(runUntilSilent(process.execPath, node("process.stderr.write('started\\n'); setInterval(() => {}, 1_000);"),
      { idleMs: 200, maxMs: 10_000 })).rejects.toThrow(/reported no progress for 200 ms[\s\S]*started/);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it("stops a command that still reports progress at the overall limit", async () => {
    await expect(runUntilSilent(process.execPath, node("setInterval(() => process.stderr.write('.'), 20);"),
      { idleMs: 5_000, maxMs: 300 })).rejects.toThrow(/ran longer than 300 ms/);
  });

  it("reports a failed command with what it wrote", async () => {
    const failure = runUntilSilent(process.execPath, node("process.stderr.write('fatal: no such repository\\n'); process.exit(128);"),
      { idleMs: 5_000, maxMs: 10_000 });
    await expect(failure).rejects.toThrow(/^Command failed: .*\n[\s\S]*fatal: no such repository/);
    await expect(failure).rejects.toMatchObject({ code: 128, stderr: expect.stringContaining("fatal: no such repository") });
  });
});

describe("materializeFreshWorkspaceSeed", () => {
  const roots: string[] = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
  });

  it("seeds the committed files of the source at its head, detached and without the source as a remote", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "fresh-seed-"));
    roots.push(root);
    vi.stubEnv("PAPERCLIP_HOME", path.join(root, "home"));
    const source = path.join(root, "source");
    const git = (...args: string[]) => execFile("git", ["-C", source, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args]);
    await execFile("git", ["init", "--quiet", "--initial-branch=main", source]);
    await writeFile(path.join(source, "committed.txt"), "committed\n");
    await git("add", "committed.txt");
    await git("commit", "--quiet", "-m", "first");
    const head = (await git("rev-parse", "HEAD")).stdout.trim();
    await writeFile(path.join(source, "uncommitted.txt"), "not part of the seed\n");

    const destination = await materializeFreshWorkspaceSeed({ companyId: "company", issueId: "issue", runId: "run",
      sourceCwd: source, repoUrl: "https://example.invalid/repository.git" });

    expect(await readFile(path.join(destination, "committed.txt"), "utf8")).toBe("committed\n");
    await expect(readFile(path.join(destination, "uncommitted.txt"), "utf8")).rejects.toThrow();
    expect((await execFile("git", ["-C", destination, "rev-parse", "HEAD"])).stdout.trim()).toBe(head);
    // Detached: the seed is not on a branch of the old directory.
    await expect(execFile("git", ["-C", destination, "symbolic-ref", "--quiet", "HEAD"])).rejects.toThrow();
    expect((await execFile("git", ["-C", destination, "remote", "get-url", "origin"])).stdout.trim())
      .toBe("https://example.invalid/repository.git");
  });
});
