export interface EnvironmentVariable {
  id: number;
  name: string;
  value: '**';
  description: string | null;
  /** Display key of the preset description; null once the user edits the description or renames the variable. */
  descriptionLabelKey?: string | null;
  gmtCreate: string;
  gmtModified: string;
  version: number;
  onlineMountCount?: number;
  draftMountCount?: number;
}

export interface CreateEnvironmentVariableInput {
  name: string;
  value: string;
  description?: string;
  /** Selected preset key; the description source is recorded only after the server validates it against the finite registry. */
  presetKey?: 'qoder' | 'qodercn';
}

export interface UpdateEnvironmentVariableInput {
  name: string;
  description?: string;
  updateValue: boolean;
  value?: string;
}
