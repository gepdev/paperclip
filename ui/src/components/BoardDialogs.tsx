import { lazy, useEffect, useState } from "react";
import { useDialogActions, useDialogState } from "../context/DialogContext";
import { DeferredOverlay } from "./DeferredOverlay";
import { GitHubStarPrompt } from "./GitHubStarPrompt";

// The new-task dialog brings the Markdown editor with it, so it stays out of
// the startup bundle of every board page. It is loaded once the page has
// settled, and from then on it opens in the same frame as the request.
type NewIssueModule = typeof import("./NewIssueDialog");
const NEW_ISSUE_WARM_DELAY_MS = 3_000;
let newIssueModule: NewIssueModule | null = null;
let newIssueLoad: Promise<NewIssueModule> | null = null;
export function loadNewIssueDialog(): Promise<NewIssueModule> {
  return newIssueLoad ??= import("./NewIssueDialog").then((module) => {
    newIssueModule = module;
    return module;
  }, (error) => {
    newIssueLoad = null;
    throw error;
  });
}
const LazyNewIssueDialog = lazy(() => loadNewIssueDialog().then((module) => ({ default: module.NewIssueDialog })));
function NewIssueDialog() {
  // Chosen once per mount: swapping the component later would drop the draft.
  const [Dialog] = useState(() => newIssueModule?.NewIssueDialog ?? LazyNewIssueDialog);
  return <Dialog />;
}
const NewProjectDialog = lazy(() => import("./NewProjectDialog").then((module) => ({ default: module.NewProjectDialog })));
const NewGoalDialog = lazy(() => import("./NewGoalDialog").then((module) => ({ default: module.NewGoalDialog })));
const NewAgentDialog = lazy(() => import("./NewAgentDialog").then((module) => ({ default: module.NewAgentDialog })));

export function BoardDialogs() {
  const { newIssueOpen, newProjectOpen, newGoalOpen, newAgentOpen } = useDialogState();
  const { closeNewIssue, closeNewProject, closeNewGoal, closeNewAgent } = useDialogActions();
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadNewIssueDialog().catch(() => {}); }, NEW_ISSUE_WARM_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return <>
    <DeferredOverlay requested={newIssueOpen} title="New task" onClose={closeNewIssue}><NewIssueDialog /></DeferredOverlay>
    <DeferredOverlay requested={newProjectOpen} title="New project" onClose={closeNewProject}><NewProjectDialog /></DeferredOverlay>
    <DeferredOverlay requested={newGoalOpen} title="New goal" onClose={closeNewGoal}><NewGoalDialog /></DeferredOverlay>
    <DeferredOverlay requested={newAgentOpen} title="New agent" onClose={closeNewAgent}><NewAgentDialog /></DeferredOverlay>
    <GitHubStarPrompt />
  </>;
}
