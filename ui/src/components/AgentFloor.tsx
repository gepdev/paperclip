import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Agent, CharacterState } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { issuesApi } from "../api/issues";
import type { LiveRunForIssue } from "../api/heartbeats";
import {
  AGENT_FLOOR_STATES,
  agentFloorChanges,
  agentFloorPose,
  layoutAgentFloor,
  projectAgentFloorPoint,
  type AgentFloorPad,
  type AgentFloorRun,
  type AgentFloorState,
} from "../lib/agent-floor";
import { queryKeys } from "../lib/queryKeys";
import { agentStatusVar } from "../lib/status-colors";
import { agentUrl, formatCents } from "../lib/utils";
import { AgentRunCard } from "./ActiveAgentsPanel";
import { AgentAvatar } from "./AgentAvatar";
import { useLiveRunTranscripts } from "./transcript/useLiveRunTranscripts";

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

// How long a character shows a finished run, and how long a task takes to change hands (see .agent-floor-handoff).
const FINISHED_POSE_MS = 6_000;
const HANDOFF_MS = 1_200;
const PEEK_MAX_CHUNKS = 40;

const stateLabel: Record<AgentFloorState, string> = { running: "Running", error: "Error", paused: "Paused", idle: "Idle" };

type FloorRun = AgentFloorRun | LiveRunForIssue;
const isLiveRun = (run: FloorRun | undefined): run is LiveRunForIssue => !!run && typeof run.id === "string" && "agentName" in run;

function padLabel(pad: AgentFloorPad, issueTitle: string | undefined): string {
  const parts = [`${pad.agent.name}: ${stateLabel[pad.state].toLowerCase()}`];
  if (pad.state === "running" && issueTitle) parts.push(`working on ${issueTitle}`);
  parts.push(`${formatCents(pad.agent.spentMonthlyCents ?? 0)} spent this month`);
  return parts.join(", ");
}

/** The live transcript of one run, in the card the dashboard already uses for runs. */
function AgentFloorPeek({ companyId, run, onClose }: { companyId: string; run: LiveRunForIssue; onClose: () => void }) {
  const runs = useMemo(() => [run], [run]);
  const { transcriptByRun, hasOutputForRun } = useLiveRunTranscripts({ runs, companyId, maxChunksPerRun: PEEK_MAX_CHUNKS });
  const issue = useQuery({
    queryKey: queryKeys.issues.detail(run.issueId ?? "none"),
    queryFn: () => issuesApi.get(run.issueId!),
    enabled: !!run.issueId,
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{run.agentName}</DialogTitle>
        <AgentRunCard
          companyId={companyId}
          run={run}
          issue={issue.data}
          transcript={transcriptByRun.get(run.id)}
          hasOutput={hasOutputForRun(run.id)}
          showTranscript
          issueLoadFailed={issue.isError}
        />
      </DialogContent>
    </Dialog>
  );
}

function FloorPad({ pad, pose, issueTitle, onPeek }: {
  pad: AgentFloorPad;
  pose: CharacterState;
  issueTitle: string | undefined;
  /** Opens the agent's live transcript; absent when it has no run to show. */
  onPeek?: () => void;
}) {
  const { agent, state } = pad;
  const style = {
    "--pad-col": pad.col,
    "--pad-row": pad.row,
    "--pad-rise": `${padRise(pad)}px`,
    "--pad-color": `var(${agentStatusVar[state]})`,
  } as CSSProperties;
  const faces = (
    <>
      <span className="agent-floor-face agent-floor-left" />
      <span className="agent-floor-face agent-floor-front" />
      <span className="agent-floor-face agent-floor-top" />
      <span className="agent-floor-figure">
        <AgentAvatar agent={agent} size={AVATAR} pose={pose} muted={state === "paused"} loading="eager" />
      </span>
    </>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {onPeek ? (
          <button type="button" className="agent-floor-pad" data-state={state} data-pose={pose} style={style} aria-label={`${padLabel(pad, issueTitle)}. Show the live transcript`} onClick={onPeek}>
            {faces}
          </button>
        ) : (
          <Link to={agentUrl(agent)} className="agent-floor-pad" data-state={state} data-pose={pose} style={style} aria-label={padLabel(pad, issueTitle)}>
            {faces}
          </Link>
        )}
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
 * Colour is the agent's state, the character's pose says what it is doing, and
 * pad height is the month's spend. A task that passes from one agent to
 * another travels between their pads, and a running agent opens its live
 * transcript. Built from CSS 3D transforms on plain elements, so every pad
 * stays a control the keyboard can reach.
 */
export function AgentFloor({ agents, liveRuns, issueTitles, companyId }: {
  agents: readonly Agent[] | undefined;
  liveRuns: readonly FloorRun[] | undefined;
  issueTitles: ReadonlyMap<string, string>;
  /** With a company, a running agent opens its live transcript instead of its page. */
  companyId?: string | null;
}) {
  const layout = useMemo(() => layoutAgentFloor(agents ?? [], liveRuns ?? []), [agents, liveRuns]);
  const [justFinished, setJustFinished] = useState<ReadonlySet<string>>(() => new Set());
  const [handoffs, setHandoffs] = useState<{ key: string; fromAgentId: string; toAgentId: string }[]>([]);
  const [peekRunId, setPeekRunId] = useState<string | null>(null);
  const previousRuns = useRef<readonly FloorRun[] | null>(null);
  const timers = useRef(new Set<number>());
  useEffect(() => () => { for (const timer of timers.current) window.clearTimeout(timer); }, []);
  useEffect(() => {
    if (!liveRuns) return;
    const previous = previousRuns.current;
    previousRuns.current = liveRuns;
    // The first read is the state of things, not a change.
    if (!previous) return;
    const later = (run: () => void, ms: number) => {
      const timer = window.setTimeout(() => { timers.current.delete(timer); run(); }, ms);
      timers.current.add(timer);
    };
    const changes = agentFloorChanges(previous, liveRuns);
    if (changes.finishedAgentIds.length) {
      setJustFinished((current) => new Set([...current, ...changes.finishedAgentIds]));
      later(() => setJustFinished((current) => new Set([...current].filter((id) => !changes.finishedAgentIds.includes(id)))), FINISHED_POSE_MS);
    }
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (changes.handoffs.length && !still) {
      const stamp = Date.now();
      const started = changes.handoffs.map((handoff) => ({ ...handoff, key: `${handoff.issueId}:${stamp}` }));
      setHandoffs((current) => [...current, ...started]);
      later(() => setHandoffs((current) => current.filter((handoff) => !started.some((entry) => entry.key === handoff.key))), HANDOFF_MS);
    }
  }, [liveRuns]);
  const peekRun = peekRunId ? liveRuns?.find((run) => run.id === peekRunId) : undefined;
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
  /** Where a pad's character stands on screen, in scene pixels: flat overlays are placed from it. */
  const figurePoint = (pad: AgentFloorPad) => {
    const offset = (PITCH - PAD) / 2;
    const point = projectAgentFloorPoint(
      pad.col * PITCH + offset + PAD * FIGURE_ANCHOR - width / 2,
      pad.row * PITCH + offset + PAD * (1 - FIGURE_ANCHOR) - depth / 2,
      padRise(pad),
      TILT_DEGREES,
    );
    return { left: sceneWidth / 2 + point.x, top: headroom + planeHeight / 2 + point.y };
  };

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
                <FloorPad
                  key={pad.agent.id}
                  pad={pad}
                  pose={agentFloorPose(pad, justFinished.has(pad.agent.id))}
                  issueTitle={pad.liveIssueId ? issueTitles.get(pad.liveIssueId) : undefined}
                  onPeek={companyId && pad.liveRunId && isLiveRun(liveRuns?.find((run) => run.id === pad.liveRunId))
                    ? () => setPeekRunId(pad.liveRunId)
                    : undefined}
                />
              ))}
            </div>
            {/* A task changing hands, flat over the scene like the labels. */}
            {handoffs.map((handoff) => {
              const from = layout.pads.find((pad) => pad.agent.id === handoff.fromAgentId);
              const to = layout.pads.find((pad) => pad.agent.id === handoff.toAgentId);
              if (!from || !to) return null;
              const start = figurePoint(from), end = figurePoint(to);
              return (
                <span
                  key={handoff.key}
                  className="agent-floor-handoff"
                  aria-hidden="true"
                  style={{
                    "--handoff-from-x": `${start.left}px`,
                    "--handoff-from-y": `${start.top - AVATAR / 2}px`,
                    "--handoff-to-x": `${end.left}px`,
                    "--handoff-to-y": `${end.top - AVATAR / 2}px`,
                  } as CSSProperties}
                />
              );
            })}
            {/* Names of the running agents, flat over the scene: text inside the 3D context renders unreliably. */}
            {layout.pads.filter((pad) => pad.state === "running").map((pad) => {
              const point = figurePoint(pad);
              return (
                <span
                  key={pad.agent.id}
                  className="agent-floor-label"
                  style={{ left: point.left, top: point.top - AVATAR - 4 }}
                  aria-hidden="true"
                >
                  {pad.agent.name}
                </span>
              );
            })}
          </div>
        </div>
      </TooltipProvider>
      {companyId && isLiveRun(peekRun) ? <AgentFloorPeek companyId={companyId} run={peekRun} onClose={() => setPeekRunId(null)} /> : null}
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
