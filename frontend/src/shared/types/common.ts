export interface ApiResult<T> {
  success: boolean;
  code: string;
  message: string;
  data: T;
  traceId: string | null;
}

export interface PageResult<T> {
  list: T[];
  total: number;
  pageNum: number;
  pageSize: number;
}

export interface UserInfo {
  id: number;
  username: string;
  nickname: string;
  email: string;
  /** Platform administrator flag (user.is_admin), a server-side fact delivered by the sign-in response. */
  isAdmin?: boolean | null;
  /** Contact info (user.phone), written via the profile center's basic info maintenance. */
  phone?: string | null;
}

export interface WorkspaceInfo {
  id: number;
  name: string;
  description: string;
  background?: string | null;
  memberCount?: number | null;
  workitemCount?: number | null;
  /** org.version, echoed so the edit modal can submit it as the optimistic-lock expectation. */
  version?: number | null;
  accessLevel?: WorkspaceAccessLevel | null;
  isOwner?: boolean | null;
  canManage?: boolean | null;
}

export type WorkspaceAccessLevel = 'READ_ONLY' | 'READ_WRITE' | 'ADMIN';

/** Feature domains in one-to-one correspondence with the backend WorkspaceDomain enum. */
export type WorkspaceDomain =
  | 'AGENT' | 'AI' | 'AIUSAGE' | 'ARTIFACT' | 'AUDIT' | 'AUTH' | 'BACKUP'
  | 'CATEGORY' | 'CLARIFICATION' | 'CONVERSATION' | 'DASHBOARD' | 'DEBUGLOG'
  | 'DISPATCH' | 'ENVIRONMENT' | 'EVOLUTION' | 'EXECUTOR' | 'INSIGHTS'
  | 'INTEGRATION' | 'MCP' | 'MEMORY' | 'PRD' | 'REPO' | 'SCHEDULEDTASK' | 'SDLC'
  | 'SETTING' | 'SKILL' | 'SQUAD' | 'STATEMACHINE' | 'TEMPLATE' | 'USER'
  | 'WORKITEM' | 'WORKSPACE';

export interface WorkspaceListItem {
  id: number;
  name: string;
  description: string;
  membershipStatus: 'MEMBER' | 'NOT_MEMBER' | 'PENDING';
  background?: string | null;
  memberCount?: number | null;
  workitemCount?: number | null;
  accessLevel: WorkspaceAccessLevel | null;
  pendingRequestId?: number | null;
  isOwner?: boolean | null;
  canManage?: boolean | null;
  /** Optimistic-lock version, sent back when the edit dialog submits (used when platform administrators edit a workspace from the discovery page). */
  version?: number | null;
}

/** One row of the workspace-only recycle bin (F4). */
export interface RecycleBinItem {
  id: number;
  name: string;
  description: string | null;
  ownerId: number | null;
  ownerName: string | null;
  deletedAt: string | null;
  deletedBy: number | null;
  deletedByName: string | null;
  /** False when an in-use workspace already holds this name, so restore needs a rename. */
  restorable: boolean | null;
}

export interface LoginResponse {
  userId: number;
  accessToken: string;
  refreshToken: string;
  user: UserInfo;
  /** Null for normal sessions; EMAIL_VERIFICATION when email verification is required first. */
  sessionPurpose?: 'EMAIL_VERIFICATION' | null;
  /** Restricted verification credential (15 minutes), usable only by the verify/change-email endpoints. */
  restrictedToken?: string | null;
  restrictedExpiresAt?: string | null;
}

export interface SwitchWorkspaceResponse {
  accessToken: string;
  accessLevel: WorkspaceAccessLevel;
}

export class ApiError extends Error {
  code: string;
  traceId: string | null;
  /** Structured payload the backend delivers with the Result on business failure (e.g. the work item's owning project); undefined when there is no payload. */
  data?: unknown;

  constructor(code: string, message: string, traceId: string | null, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.traceId = traceId;
    this.data = data;
  }
}

export const ErrorCodes = {
  PARAM_INVALID: '10001',
  UNAUTHORIZED: '10401',
  NO_PERMISSION: '10403',
  WORKSPACE_NOT_MEMBER: '11001',
  WORKSPACE_ACCESS_INSUFFICIENT: '12008',
  USER_REGISTRATION_PENDING_REVIEW: '37012',
  WORKSPACE_CREATION_PERMISSION_DENIED: '37015',
  WORKSPACE_CREATION_PERMISSION_GLOBAL_OVERRIDE: '37016',
  WORKSPACE_CREATION_PERMISSION_READONLY: '37017',
  WORKSPACE_CREATION_REQUEST_ALREADY_GRANTED: '37018',
  NOT_FOUND: '10404',
  CONFLICT: '10409',
  RATE_LIMITED: '10429',
  RETRY_LATER: '10430',
  SYSTEM_BUSY: '10431',
  ORG_VERSION_CONFLICT: '11004',
  ORG_DELETED_OR_DISABLED: '11005',
  ORG_NOT_FOUND_OR_NO_PERMISSION: '11006',
  ORG_RESTORE_NAME_CONFLICT: '11007',
  WORKITEM_VERSION_CONFLICT: '13005',
  WORKITEM_IN_OTHER_WORKSPACE: '13023',
  /** Comment not saved because the delivery is closed (whole transaction rolled back); needs dedicated copy and follow-up guidance. */
  WORKITEM_DELIVERY_CLOSED: '13024',
  EMAIL_VERIFICATION_REQUIRED: '51001',
  EMAIL_VERIFICATION_DISABLED: '51002',
  EMAIL_CODE_INVALID: '51003',
  EMAIL_CODE_RATE_LIMITED: '51004',
  EMAIL_SEND_FAILED: '51005',
  EMAIL_SUFFIX_NOT_ALLOWED: '51006',
  EMAIL_VERIFICATION_PROOF_INVALID: '51008',
  EMAIL_VERIFICATION_TOKEN_INVALID: '51017',
} as const;
