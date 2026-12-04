export type WorkspaceSortBy = "last_activity" | "created_at" | "name";
export type WorkspaceSortOrder = "asc" | "desc";

export function normalizeWorkspaceSort(
  sortBy?: string | null,
  sortOrder?: string | null
): { sortBy: WorkspaceSortBy; sortOrder: WorkspaceSortOrder } {
  const normalizedSortBy: WorkspaceSortBy =
    sortBy === "created_at" || sortBy === "name" || sortBy === "last_activity"
      ? sortBy
      : "last_activity";
  const normalizedSortOrder: WorkspaceSortOrder = sortOrder === "asc" ? "asc" : "desc";
  return { sortBy: normalizedSortBy, sortOrder: normalizedSortOrder };
}

export interface SortableWorkspaceItem {
  id: number | null;
  name: string;
  createdAt?: string | Date | null;
  lastActivityAt?: string | Date | null;
}

/**
 * Compares two workspace entries for the admin Workspaces list, keeping
 * entries with no recorded activity last when sorting by last_activity.
 */
export function compareWorkspaces(
  a: SortableWorkspaceItem,
  b: SortableWorkspaceItem,
  sortBy: WorkspaceSortBy,
  sortOrder: WorkspaceSortOrder
): number {
  const direction = sortOrder === "asc" ? 1 : -1;

  if (sortBy === "name") {
    return direction * a.name.localeCompare(b.name);
  }

  if (sortBy === "created_at") {
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return direction * (timeA - timeB);
  }

  const actA = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : null;
  const actB = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : null;

  if (actA === null && actB === null) {
    const createdA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const createdB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return createdB - createdA;
  }
  if (actA === null) return 1;
  if (actB === null) return -1;
  if (actA !== actB) return direction * (actA - actB);
  return (Number(b.id) || 0) - (Number(a.id) || 0);
}
