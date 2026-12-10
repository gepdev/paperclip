import { useMutation, useQueryClient } from "@tanstack/react-query";
import { heartbeatsApi, type LiveRunForIssue } from "../api/heartbeats";
import { useToastActions } from "../context/ToastContext";
import { queryKeys } from "../lib/queryKeys";

/** A run the board can stop: live, and not redacted (the server does not let this person reach a redacted run). */
export function canStopRun(run: Pick<LiveRunForIssue, "status" | "redacted">): boolean {
  return (run.status === "running" || run.status === "queued") && !run.redacted;
}

/** One stop for every place that lists live runs: the command palette and the run wall. */
export function useStopRun(companyId: string | null | undefined) {
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  return useMutation({
    mutationFn: (run: LiveRunForIssue) => heartbeatsApi.cancel(run.id),
    onSuccess: (_run, run) => {
      if (companyId) queryClient.invalidateQueries({ queryKey: queryKeys.liveRuns(companyId) });
      pushToast({ title: "Run stopped", body: run.agentName, tone: "success" });
    },
    onError: (error, run) => {
      pushToast({
        title: `Could not stop the run of ${run.agentName}`,
        body: error instanceof Error ? error.message : "Please try again.",
        tone: "error",
      });
    },
  });
}
