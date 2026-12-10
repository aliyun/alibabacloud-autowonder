export type WorkType = 'REQ' | 'TASK' | 'BUG';
export type NodeCategory = 'INIT' | 'IN_PROGRESS' | 'DONE' | 'CANCELED';

export interface StatusTemplate {
  id: number;
  workType: WorkType;
  name: string;
  /** Display key for a system-seeded template; null after customization/renaming. */
  systemLabelKey?: string | null;
  isDefault: boolean;
  gmtCreate: string;
  gmtModified: string;
}

export interface StatusNode {
  id: number;
  templateId: number;
  code: string;
  name: string;
  /** Display key for a system-seeded node; null after customization/renaming. */
  systemLabelKey?: string | null;
  category: NodeCategory;
  sort: number;
  gmtCreate: string;
}

export interface StatusTransition {
  id: number;
  templateId: number;
  fromNodeId: number;
  toNodeId: number;
  name: string;
  /** Display key for a system-seeded transition; null after renaming. */
  systemLabelKey?: string | null;
  gmtCreate: string;
}

export interface TemplateDetail extends StatusTemplate {
  nodes: StatusNode[];
  transitions: StatusTransition[];
}
