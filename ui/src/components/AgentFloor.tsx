import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Agent, CharacterState } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Card } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AGENT_FLOOR_STATES, layoutAgentFloor, projectAgentFloorPoint, type AgentFloorPad, type AgentFloorState } from "../lib/agent-floor";
import { agentStatusVar } from "../lib/status-colors";
import { agentUrl, formatCents } from "../lib/utils";
import { AgentAvatar } from "./AgentAvatar";

// Scene geometry, in CSS pixels at full size. The floor is tilted and turned
// 45°, so the scene is (width + depth) / √2 wide on screen.
const PITCH = 88;
const PAD = 64;
const TILT_DEGREES = 58;
const MIN_RISE = 4;
const MAX_RISE = 44;
const AVATAR = 48;
const TILT = (TILT_DEGREES * Math.PI) / 180;
// The character stands a little toward the viewer from the pad's centre (see .agent-floor-figure).
const FIGURE_ANCHOR = 0.42;

function padRise(pad: AgentFloorPad): number {
  return Math.round(MIN_RISE + pad.rise * (MAX_RISE - MIN_RISE));
}

const stateLabel: Record<AgentFloorState, string> = { running: "Running", error: "Error", paused: "Paused", idle: "Idle" };
const statePose: Record<AgentFloorState, CharacterState> = { running: "working", error: "confused", paused: "sleepy", idle: "rest" };

function padLabel(pad: AgentFloorPad, issueTitle: string | undefined): string {
  const parts = [`${pad.agent.name}: ${stateLabel[pad.state].toLowerCase()}`];
  if (pad.state === "running" && issueTitle) parts.push(`working on ${issueTitle}`);
  parts.push(`${formatCents(pad.agent.spentMonthlyCents ?? 0)} spent this month`);
  return parts.join(", ");
}

function FloorPad({ pad, issueTitle }: { pad: AgentFloorPad; issueTitle: string | undefined }) {
  const { agent, state } = pad;
  const style = {
    "--pad-col": pad.col,
    "--pad-row": pad.row,
    "--pad-rise": `${padRise(pad)}px`,
    "--pad-color": `var(${agentStatusVar[state]})`,
  } as CSSProperties;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link to={agentUrl(agent)} className="agent-floor-pad" data-state={state} style={style} aria-label={padLabel(pad, issueTitle)}>
          <span className="agent-floor-face agent-floor-left" />
          <span className="agent-floor-face agent-floor-front" />
          <span className="agent-floor-face agent-floor-top" />
          <span className="agent-floor-figure">
            <AgentAvatar agent={agent} size={AVATAR} pose={statePose[state]} muted={state === "paused"} loading="eager" />
          </span>
        </Link>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        <div className="space-y-0.5 text-left">
          <div className="font-semibold">{agent.name}</div>
          {agent.title ? <div className="opacity-70">{agent.title}</div> : null}
          <div className="flex items-center gap-1.5">
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: `var(${agentStatusVar[state]})` }} />
            {stateLabel[state]}
            {state === "running" && issueTitle ? <span className="max-w-56 truncate opacity-70">· {issueTitle}</span> : null}
          </div>
          <div>
            <span className="font-semibold tabular-nums">{formatCents(agent.spentMonthlyCents ?? 0)}</span>
            <span className="opacity-70"> spent this month</span>
          </div>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The agents as an isometric floor: one pad each, running agents at the front.
 * Colour is the agent's state, the character's pose repeats it, and pad height
 * is the month's spend. Built from CSS 3D transforms on plain elements, so
 * every pad stays a link the keyboard can reach.
 */
export function AgentFloor({ agents, liveRuns, issueTitles }: {
  agents: readonly Agent[] | undefined;
  liveRuns: readonly { agentId: string; issueId?: string | null }[] | undefined;
  issueTitles: ReadonlyMap<string, string>;
}) {
  const layout = useMemo(() => layoutAgentFloor(agents ?? [], liveRuns ?? []), [agents, liveRuns]);
  const frameRef = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setFrameWidth(frame.clientWidth));
    observer.observe(frame);
    setFrameWidth(frame.clientWidth);
    return () => observer.disconnect();
  }, []);

  if (layout.pads.length === 0) return null;

  const width = layout.cols * PITCH;
  const depth = layout.rows * PITCH;
  const sceneWidth = (width + depth) / Math.SQRT2;
  const planeHeight = sceneWidth * Math.cos(TILT);
  // Room above the back corner for the tallest pad there, its character and a name label.
  // The centre of the back pad already sits below that corner by half a cell's screen depth.
  const headroom = MAX_RISE * Math.sin(TILT) + AVATAR + 24 - (PITCH / Math.SQRT2) * Math.cos(TILT);
  const sceneHeight = planeHeight + headroom + 8;
  const scale = frameWidth ? Math.min(1, frameWidth / sceneWidth) : 1;
  const counts = AGENT_FLOOR_STATES
    .map((state) => ({ state, count: layout.pads.filter((pad) => pad.state === state).length }))
    .filter((entry) => entry.count > 0);

  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Agent floor</h3>
        <Link to="/agents/all" className="text-xs text-muted-foreground underline-offset-2 hover:underline">
          {counts.map((entry) => `${entry.count} ${stateLabel[entry.state].toLowerCase()}`).join(" · ")}
        </Link>
      </div>
      <Card className="block p-4">
      <TooltipProvider>
        <div ref={frameRef} className="relative overflow-hidden" style={{ height: sceneHeight * scale }}>
          <div
            className="agent-floor-scene"
            style={{ width: sceneWidth, height: sceneHeight, marginLeft: -sceneWidth / 2, transform: `scale(${scale})` }}
          >
            <div
              className="agent-floor-stage"
              style={{
                "--agent-floor-pitch": `${PITCH}px`,
                "--agent-floor-pad": `${PAD}px`,
                "--agent-floor-tilt": `${TILT_DEGREES}deg`,
                width,
                height: depth,
                left: (sceneWidth - width) / 2,
                top: headroom + (planeHeight - depth) / 2,
              } as CSSProperties}
            >
              {layout.pads.map((pad) => (
                <FloorPad key={pad.agent.id} pad={pad} issueTitle={pad.liveIssueId ? issueTitles.get(pad.liveIssueId) : undefined} />
              ))}
            </div>
            {/* Names of the running agents, flat over the scene: text inside the 3D context renders unreliably. */}
            {layout.pads.filter((pad) => pad.state === "running").map((pad) => {
              const offset = (PITCH - PAD) / 2;
              const point = projectAgentFloorPoint(
                pad.col * PITCH + offset + PAD * FIGURE_ANCHOR - width / 2,
                pad.row * PITCH + offset + PAD * (1 - FIGURE_ANCHOR) - depth / 2,
                padRise(pad),
                TILT_DEGREES,
              );
              return (
                <span
                  key={pad.agent.id}
                  className="agent-floor-label"
                  style={{ left: sceneWidth / 2 + point.x, top: headroom + planeHeight / 2 + point.y - AVATAR - 4 }}
                  aria-hidden="true"
                >
                  {pad.agent.name}
                </span>
              );
            })}
          </div>
        </div>
      </TooltipProvider>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-(length:--text-nano) text-muted-foreground">
        {counts.map((entry) => (
          <span key={entry.state} className="flex items-center gap-1">
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: `var(${agentStatusVar[entry.state]})` }} />
            {stateLabel[entry.state]}
          </span>
        ))}
        <span>Pad height: spend this month (square-root scale)</span>
      </div>
      </Card>
    </div>
  );
}
