import { describe, expect, it } from "vitest";
import { lostProcessOwnerStamp, type RunProcessIdentity } from "./run-process-owner.js";

const hostBoot = { machine: "machine-a", kernelBoot: "kernel-1" };
const controller = { bootId: "boot-1", pid: 100, hostHash: "space-a", processStartedAt: "2026-11-07T09:00:00.000Z", hostBoot };

function run(overrides: Partial<RunProcessIdentity> = {}): RunProcessIdentity {
  return { processPid: 4242, processGroupId: 4242, processStartedAt: new Date("2026-11-07T10:00:00.000Z"),
    processHostHash: "space-a", controllerProcess: controller, ...overrides };
}

describe("lostProcessOwnerStamp", () => {
  it("records the machine and kernel boot of the server boot that launched the child", () => {
    expect(lostProcessOwnerStamp(run(), "test")).toMatchObject({
      pid: 4242, processGroupId: 4242, processSpace: "space-a",
      hostBoot: { ...hostBoot, controllerBootId: "boot-1" },
    });
  });

  it("never names the server boot as the child's own boot", () => {
    // `bootId` equal to the running server's would read as this process: alive, whatever the child did.
    expect(lostProcessOwnerStamp(run(), "test")?.bootId).toBeNull();
  });

  it.each([
    ["a controller that ran in another PID space", { controllerProcess: { ...controller, hostHash: "space-b" } }],
    ["a controller stamp without a machine identity", { controllerProcess: { ...controller, hostBoot: undefined } }],
    ["no controller stamp", { controllerProcess: null }],
    ["a row read without its controller stamp", { controllerProcess: undefined }],
  ])("records no machine for %s", (_name, overrides) => {
    expect(lostProcessOwnerStamp(run(overrides), "test")?.hostBoot).toBeUndefined();
  });

  it("returns null when the run recorded no process", () => {
    expect(lostProcessOwnerStamp(run({ processPid: null, processGroupId: null }), "test")).toBeNull();
  });
});
