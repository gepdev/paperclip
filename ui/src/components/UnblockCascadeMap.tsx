import { useMemo, useState, type CSSProperties } from "react";
import { Link } from "@/lib/router";
import { UNBLOCK_STEP_MS } from "@/hooks/useUnblockCascade";
import { resolveTaskStatusPresentation } from "@/lib/task-status-presentation";
import { blockerMapDownstream, blockerMapTopDecision, layoutBlockerMap, type BlockerMap, type BlockerMapNode } from "@/lib/unblock-cascade";
import { issueUrl } from "@/lib/utils";
import { StatusIcon } from "./StatusIcon";

// Map geometry, in CSS pixels (see .unblock-map-item).
const NODE_WIDTH = 216;
const NODE_HEIGHT = 48;
const COLUMN_GAP = 48;
const ROW_GAP = 8;

const taskCount = (count: number) => `${count} blocked task${count === 1 ? "" : "s"}`;
const nameOf = (node: BlockerMapNode) => node.identifier ?? node.title;

function nodeLabel(node: BlockerMapNode, map: BlockerMap, frees: number, top: boolean, freed: boolean): string {
  const state = freed ? "freed"
    : node.needsYou ? "needs you"
      : node.status ? resolveTaskStatusPresentation(node.status).label.toLowerCase() : null;
  const blockers = (map.blockers.get(node.id) ?? []).flatMap((id) => { const blocker = map.nodes.get(id); return blocker ? [nameOf(blocker)] : []; });
  return [
    [node.identifier, node.title].filter(Boolean).join(" ") + (state ? `: ${state}` : ""),
    blockers.length ? `waits on ${blockers.join(", ")}` : null,
    frees > 0 ? `${taskCount(frees)} wait${frees === 1 ? "s" : ""} behind it${top ? ", the most a decision of yours frees" : ""}` : null,
  ].filter(Boolean).join("; ");
}

/**
 * The blocked tasks as a map, read from left to right: what holds work up on
 * the left, what waits behind it to the right. The move by a person that frees
 * the most is marked, a task shows what waits behind it on hover or focus, and
 * tasks that were just freed light up in the order the release reaches them.
 * Every task is a link, so the keyboard reaches all of it.
 */
export default function UnblockCascadeMap({ map, freed, focusId }: {
  map: BlockerMap;
  /** Freed task → its place in the sequence, while a release plays. */
  freed?: ReadonlyMap<string, number>;
  /** Show only this blocker and what waits behind it. */
  focusId?: string;
}) {
  const layout = useMemo(() => layoutBlockerMap(map, focusId), [map, focusId]);
  const top = useMemo(() => blockerMapTopDecision(map), [map]);
  const frees = useMemo(() => new Map(layout.nodes.map((node) => [node.id, blockerMapDownstream(map, node.id).length])), [layout, map]);
  const [pointed, setPointed] = useState<string | null>(null);
  const chain = useMemo(
    () => (pointed ? new Set([pointed, ...blockerMapDownstream(map, pointed).map((entry) => entry.id)]) : null),
    [map, pointed],
  );
  if (layout.nodes.length === 0) return null;

  const width = layout.cols * NODE_WIDTH + (layout.cols - 1) * COLUMN_GAP;
  const height = layout.rows * NODE_HEIGHT + (layout.rows - 1) * ROW_GAP;
  const place = new Map(layout.nodes.map((node) => [node.id, { x: node.col * (NODE_WIDTH + COLUMN_GAP), y: node.y * (NODE_HEIGHT + ROW_GAP) }]));
  const delay = (id: string) => `${(freed?.get(id) ?? 0) * UNBLOCK_STEP_MS}ms`;
  const edges = layout.edges.map((edge) => {
    const from = place.get(edge.from)!;
    const to = place.get(edge.to)!;
    const startX = from.x + NODE_WIDTH;
    const startY = from.y + NODE_HEIGHT / 2;
    const endY = to.y + NODE_HEIGHT / 2;
    const bend = (to.x - startX) / 2;
    return { ...edge, d: `M${startX} ${startY} C${startX + bend} ${startY} ${to.x - bend} ${endY} ${to.x} ${endY}` };
  });

  return (
    <div className="unblock-map-scroll">
      <ul
        className="unblock-map"
        aria-label="Blocked tasks and what holds them up"
        style={{ width, height, "--unblock-node-width": `${NODE_WIDTH}px`, "--unblock-node-height": `${NODE_HEIGHT}px` } as CSSProperties}
      >
        <li aria-hidden="true" className="contents">
          <svg className="unblock-map-edges" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
            {edges.map((edge) => (
              <path
                key={`${edge.from}:${edge.to}`}
                d={edge.d}
                data-focus={chain ? (chain.has(edge.from) && chain.has(edge.to) ? "on" : "off") : undefined}
              />
            ))}
            {/* The release, drawn over the lines it travels along. */}
            {edges.filter((edge) => freed?.has(edge.to)).map((edge) => (
              <path key={`${edge.from}:${edge.to}`} className="unblock-map-edge-freed" d={edge.d} style={{ "--unblock-delay": delay(edge.to) } as CSSProperties} />
            ))}
          </svg>
        </li>
        {layout.nodes.map(({ id }) => {
          const node = map.nodes.get(id)!;
          const at = place.get(id)!;
          const behind = frees.get(id) ?? 0;
          const isTop = top?.node.id === id;
          const isFreed = freed?.has(id) ?? false;
          const tag = isFreed ? "Freed" : isTop ? "Frees the most" : node.needsYou ? "Needs you" : null;
          return (
            <li key={id} className="unblock-map-item" style={{ "--node-x": `${at.x}px`, "--node-y": `${at.y}px` } as CSSProperties}>
              <Link
                to={issueUrl(node)}
                className="unblock-map-node"
                data-needs-you={node.needsYou && !isFreed ? "true" : undefined}
                data-top={isTop && !isFreed ? "true" : undefined}
                data-freed={isFreed ? "true" : undefined}
                data-focus={chain ? (chain.has(id) ? "on" : "off") : undefined}
                style={isFreed ? ({ "--unblock-delay": delay(id) } as CSSProperties) : undefined}
                aria-label={nodeLabel(node, map, behind, isTop, isFreed)}
                onMouseEnter={() => setPointed(id)}
                onMouseLeave={() => setPointed(null)}
                onFocus={() => setPointed(id)}
                onBlur={() => setPointed(null)}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {/* A freed task is no longer blocked, and its new status is not known here. */}
                  {node.status && !isFreed ? <StatusIcon {...node.status} /> : null}
                  <span className="shrink-0 font-mono text-(length:--text-micro) text-muted-foreground">{node.identifier ?? "Task"}</span>
                  {tag ? <span className="unblock-map-tag">{tag}</span> : null}
                  {behind > 0 ? <span className="ml-auto shrink-0 text-(length:--text-micro) tabular-nums text-muted-foreground">+{behind}</span> : null}
                </span>
                <span className="truncate text-xs">{node.title}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
