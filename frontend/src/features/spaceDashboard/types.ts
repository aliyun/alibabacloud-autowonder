/** Workspace-level dashboard response (backend /api/space-dashboard/overview). */

export interface SpaceDashboardWorkspace {
  id: number;
  name: string;
}

export interface SpaceDashboardWindow {
  start: string;
  end: string;
}

export interface SpaceDashboardDeliveryWindow extends SpaceDashboardWindow {
  /** Effective work item types; when unfiltered, the full REQ / BUG / TASK set. */
  workTypes: string[];
}

export interface SpaceDashboardCompletedRank {
  workspaceId: number;
  workspaceName: string;
  value: number;
}

export interface SpaceDashboardCreditsRank {
  workspaceId: number;
  workspaceName: string;
  value: number;
}

export interface SpaceDashboardAgents {
  workspaceCount: number;
  agentCount: number;
  humanCount: number;
  squadCount: number;
}

export interface SpaceDashboardDelivery {
  window: SpaceDashboardDeliveryWindow;
  /** Created within the window (including canceled and completed). */
  workitemCount: number;
  /** Completed within the window (most recent entry into a DONE node). */
  completedCount: number;
  /** Created within the window and not currently finished. */
  inProgressCount: number;
  topCompleted: SpaceDashboardCompletedRank[];
  topCompletedTotal: number;
  bottomCompleted: SpaceDashboardCompletedRank[];
  bottomCompletedTotal: number;
}

export interface SpaceDashboardCost {
  window: SpaceDashboardWindow;
  totalCredits: number;
  dailyAverage: number;
  /** Completed count across all types within the delivery window (denominator for per-task Credits, independent of the type filter). */
  completedWorkitemCount: number;
  /** Null when the completed count across all types within the delivery window is 0. */
  perCompletedWorkitem: number | null;
  topCredits: SpaceDashboardCreditsRank[];
  topCreditsTotal: number;
  bottomCredits: SpaceDashboardCreditsRank[];
  bottomCreditsTotal: number;
}

export interface SpaceDashboardOverview {
  platformAdmin: boolean;
  workspaceCount: number;
  workspaces: SpaceDashboardWorkspace[];
  agents: SpaceDashboardAgents;
  delivery: SpaceDashboardDelivery;
  cost: SpaceDashboardCost;
}
