/**
 * Where "Inbox" leads. In the coordinator shell the Inbox is the queue of what
 * needs the person (`/decisions`), and the task inbox it replaced lives on as
 * the "My work" views of Tasks. In every other shell it is still the task inbox.
 * The sidebar, the `g i` chord and the command palette all read it from here.
 */
export function inboxHref(coordinatorWorkspaceEnabled: boolean): string {
  return coordinatorWorkspaceEnabled ? "/decisions" : "/inbox";
}
