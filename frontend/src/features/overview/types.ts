/** Delivery overview recent stats and the current user's pending work items (backend /api/insights/delivery-overview). */

export interface DeliveryOverviewDailyCount {
  date: string;
  count: number;
}

export interface DeliveryOverviewPeriod {
  startDate: string;
  endDate: string;
  count: number;
}

export interface DeliveryOverviewCreated {
  count: number;
  daily: DeliveryOverviewDailyCount[];
}

export interface DeliveryOverviewDelivered {
  count: number;
  /** Completion counts zero-filled by the backend per Asia/Shanghai calendar day; same source as count and sums match. */
  daily: DeliveryOverviewDailyCount[];
  dailyAverage: number;
  previous: DeliveryOverviewPeriod;
  /** Null when the previous period is 0 and there is no comparable base. */
  changePercent: number | null;
}

export interface DeliveryOverview {
  startDate: string;
  endDate: string;
  timezone: string;
  dataThrough: string;
  daysInRange: number;
  created: DeliveryOverviewCreated;
  delivered: DeliveryOverviewDelivered;
}

export interface PendingWorkitem {
  id: number;
  title: string;
  statusName: string | null;
  /** Display key for system-seeded status nodes; null for user-created/renamed nodes. */
  statusLabelKey?: string | null;
  statusCategory: string;
  priority: number;
  /** AWAITING_DECISION / AWAITING_HANDLING / IN_PROGRESS。 */
  reason: string;
  gmtModified: string;
}

export interface PendingWorkitemPage {
  list: PendingWorkitem[];
  total: number;
  pageNum: number;
  pageSize: number;
}

export interface CreatedWorkitem {
  id: number;
  title: string;
  statusName: string | null;
  /** Display key for system-seeded status nodes; null for user-created/renamed nodes. */
  statusLabelKey?: string | null;
  /** Current status node category: INIT / IN_PROGRESS / DONE / CANCELED, used for status tag coloring. */
  statusCategory: string | null;
  priority: number;
  createdAt: string;
}

export interface CreatedWorkitemPage {
  list: CreatedWorkitem[];
  total: number;
  pageNum: number;
  pageSize: number;
}
