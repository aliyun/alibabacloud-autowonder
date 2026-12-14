import { i18n, normalizeLocale } from '@/shared/i18n';
import { apiClient } from '@/shared/api/client';
import { useAuthStore } from '@/shared/auth/store';
import type { PageResult } from '@/shared/types/common';

export interface Skill {
  id: number;
  type: 'MCP' | 'SKILL' | 'PLUGIN' | 'HOOK';
  name: string;
  installSpec: string;
  description: string;
  categoryId?: number | null;
  categoryPath?: string | null;
  sourceType?: 'INSTALL_SPEC' | 'OSS_ZIP';
  packageOssRef?: string;
  packageFileName?: string;
  packageSize?: number;
  packageMd5?: string;
  version: number;
  gmtCreate: string;
  gmtModified?: string;
  modifierId?: number;
  modifierName?: string;
  modifierNameKind?: 'USER_ID_FALLBACK';
}

export interface Category {
  id: number;
  parentId: number | null;
  name: string;
  description: string | null;
  /** Full path (e.g. "Coding → Frontend → Vue"), for display only; categorization always uses the stable ID. */
  path: string;
  version: number;
  gmtCreate: string;
  gmtModified?: string;
}

export interface BatchSkillCategoryResult {
  skillId: number;
  success: boolean;
  message?: string;
}

export interface SkillPackageInspectResult {
  name: string;
  description: string;
  fileName: string;
  packageSize: number;
}

export interface SkillConnectionTestResult {
  success: boolean;
  message: string;
  durationMs?: number;
  ownedFailureCode?: 'SELECT_RUNTIME' | 'RUNTIME_UNAVAILABLE' | 'EMPTY_CONFIG' | 'INVALID_CONFIG_JSON'
    | 'SECRET_CRYPTO_UNAVAILABLE' | 'CONNECTION_TIMEOUT' | 'CONNECTION_FAILED'
    | 'LEGACY_RESULT_INCOMPATIBLE' | 'TEST_INTERRUPTED' | 'RUNTIME_WAIT_TIMEOUT'
    | 'INVALID_RESULT' | 'REQUEST_CREATE_FAILED' | 'DISPATCH_FAILED';
  ownedFailureArgs?: { seconds?: number };
  tools?: Array<{ name?: string; description?: string; inputSchema?: unknown }>;
}

export type SkillPackageEntryKind = 'DIR' | 'TEXT' | 'IMAGE' | 'BINARY';

export interface SkillPackageFile {
  path: string;
  name: string;
  dir: boolean;
  size: number;
  kind: SkillPackageEntryKind;
}

export interface SkillPackageFilesResult {
  files: SkillPackageFile[];
  format: 'zip' | 'tar.gz';
}

export interface SkillPackageFileContent {
  path: string;
  fileName: string;
  content: string;
  binary: boolean;
}

export async function getSkillPackageFiles(id: number): Promise<SkillPackageFilesResult> {
  const resp = await apiClient.get<SkillPackageFilesResult>(`/api/skills/${id}/package/files`);
  return resp.data;
}

export async function getSkillPackageFile(id: number, path: string): Promise<SkillPackageFileContent> {
  const resp = await apiClient.get<SkillPackageFileContent>(`/api/skills/${id}/package/file`, {
    params: { path },
  });
  return resp.data;
}

// The download endpoint returns raw bytes instead of a Result envelope, so apiClient's response interceptor would treat it as a failure;
// window.open is not an option either — workspace permission checks rely on the Authorization header.
export async function downloadSkillPackage(id: number, fileName?: string): Promise<void> {
  const token = useAuthStore.getState().accessToken;
  const response = await fetch(`/api/skills/${id}/package/download`, {
    headers: { 'Accept-Language': normalizeLocale(i18n.language), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!response.ok) {
    throw new Error(await downloadErrorMessage(response));
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName || `skill-package-${id}`;
  link.rel = 'noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking synchronously would invalidate the URL in Safari/Firefox before the browser takes over the blob, aborting the download.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function downloadErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string };
    if (body?.message) {
      return body.message;
    }
  } catch {
    // Fall back to the status-code copy when the error body is not JSON
  }
  return i18n.t('skill:package.downloadFailed', { status: response.status });
}

export async function listSkills(params: {
  page: number;
  size: number;
  type?: string;
  categoryId?: number;
  includeDescendants?: boolean;
  uncategorized?: boolean;
}): Promise<PageResult<Skill>> {
  const resp = await apiClient.get<PageResult<Skill>>('/api/skills', { params });
  return resp.data;
}

// The grouped view must count each category over the full filtered result, not just the current page;
// the server caps a page at 100, so page through everything here (capped at 5000 rows to guard against anomalous data).
export async function listAllSkills(type?: string): Promise<Skill[]> {
  const size = 100;
  const first = await listSkills({ page: 1, size, type });
  const all = [...first.list];
  const maxPage = Math.ceil(first.total / size);
  for (let page = 2; page <= maxPage; page += 1) {
    const next = await listSkills({ page, size, type });
    all.push(...next.list);
  }
  return all;
}

export async function listCategories(): Promise<Category[]> {
  const resp = await apiClient.get<Category[]>('/api/categories');
  return resp.data;
}

export async function getCategory(id: number): Promise<Category> {
  const resp = await apiClient.get<Category>(`/api/categories/${id}`);
  return resp.data;
}

export async function createCategory(data: {
  name: string;
  parentId?: number | null;
  description?: string | null;
}): Promise<Category> {
  const resp = await apiClient.post<Category>('/api/categories', data);
  return resp.data;
}

export async function updateCategory(id: number, data: {
  name?: string;
  parentId?: number | null;
  description?: string | null;
}): Promise<Category> {
  const resp = await apiClient.put<Category>(`/api/categories/${id}`, data);
  return resp.data;
}

export async function deleteCategory(id: number): Promise<void> {
  await apiClient.delete(`/api/categories/${id}`);
}

// A categorization request must carry categoryId explicitly: null means uncategorize (the backend treats a missing field as a parameter error).
export async function setSkillCategory(id: number, categoryId: number | null): Promise<void> {
  await apiClient.put(`/api/skills/${id}/category`, { categoryId });
}

export async function batchSetSkillCategory(
  skillIds: number[],
  categoryId: number | null,
): Promise<BatchSkillCategoryResult[]> {
  const resp = await apiClient.post<BatchSkillCategoryResult[]>('/api/skills/category/batch', {
    skillIds,
    categoryId,
  });
  return resp.data;
}

export async function getSkill(id: number): Promise<Skill> {
  const resp = await apiClient.get<Skill>(`/api/skills/${id}`);
  return resp.data;
}

export async function testSkillConnection(id: number, executorId?: number): Promise<SkillConnectionTestResult> {
  const resp = await apiClient.post<SkillConnectionTestResult>(`/api/skills/${id}/connection-test`, undefined, {
    params: executorId ? { executorId } : undefined,
  });
  return resp.data;
}

export async function createSkill(data: {
  type: string;
  name: string;
  installSpec: string;
  description?: string;
}): Promise<Skill> {
  const resp = await apiClient.post<Skill>('/api/skills', data);
  return resp.data;
}

export async function inspectSkillPackage(file: File): Promise<SkillPackageInspectResult> {
  const formData = new FormData();
  formData.append('file', file);
  const resp = await apiClient.post<SkillPackageInspectResult>('/api/skills/package/inspect', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return resp.data;
}

export async function createSkillFromPackage(file: File, metadata?: { type?: string; name?: string; description?: string; providers?: string[] }): Promise<Skill> {
  const formData = new FormData();
  formData.append('file', file);
  if (metadata?.type) formData.append('type', metadata.type);
  if (metadata?.name) formData.append('name', metadata.name);
  if (metadata?.description) formData.append('description', metadata.description);
  metadata?.providers?.forEach((provider) => formData.append('providers', provider));
  const resp = await apiClient.post<Skill>('/api/skills/package', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return resp.data;
}

export async function updateSkillPackage(id: number, file: File, metadata?: { name?: string; description?: string; providers?: string[] }): Promise<Skill> {
  const formData = new FormData();
  formData.append('file', file);
  if (metadata?.name) formData.append('name', metadata.name);
  if (metadata?.description) formData.append('description', metadata.description);
  metadata?.providers?.forEach((provider) => formData.append('providers', provider));
  const resp = await apiClient.put<Skill>(`/api/skills/${id}/package`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return resp.data;
}

export async function updateSkill(id: number, data: {
  name?: string;
  installSpec?: string;
  description?: string;
}): Promise<Skill> {
  const resp = await apiClient.put<Skill>(`/api/skills/${id}`, data);
  return resp.data;
}

export async function deleteSkill(id: number): Promise<void> {
  await apiClient.delete(`/api/skills/${id}`);
}
