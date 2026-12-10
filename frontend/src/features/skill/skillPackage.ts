import { formatNumber } from '@/shared/i18n/format';
import { i18n } from '@/shared/i18n';
import JSZip from 'jszip';
import type { SkillPackageFile } from './api';

export async function buildDirectoryZip(filesLike: File[] | FileList): Promise<File> {
  const files = Array.from(filesLike).filter((file) => !shouldIgnore(file));
  if (!files.length || files.length > 500 || files.reduce((total, file) => total + file.size, 0) > 100 * 1024 * 1024) {
    throw new Error(i18n.t('skill:package.directoryLimits'));
  }
  const rootName = relativePath(files[0]).split('/')[0];
  const zip = new JSZip();
  await Promise.all(files.map(async (file) => {
    const path = relativePath(file);
    if (!path.startsWith(`${rootName}/`)) throw new Error(i18n.t('skill:package.completeFolder'));
    zip.file(path.substring(rootName.length + 1), new Uint8Array(await file.arrayBuffer()), { createFolders: false });
  }));
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], `${sanitizeFileName(rootName)}.zip`, { type: 'application/zip' });
}

/** Compatible with antd Tree's DataNode structure so it can be passed directly as treeData. */
export interface SkillPackageTreeNode {
  title: string;
  key: string;
  isLeaf?: boolean;
  children?: SkillPackageTreeNode[];
}

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) {
    return '0 B';
  }
  if (size < 1024) {
    return `${formatNumber(size)} B`;
  }
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = size;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${units[unit]}`;
}

/**
 * The backend returns a flat path list; rebuild the hierarchy here by '/'.
 * Explicit DIR records and implicitly inferred directories must be deduplicated, otherwise a directory appears twice.
 */
export function buildPackageTree(files: SkillPackageFile[]): SkillPackageTreeNode[] {
  const root: SkillPackageTreeNode[] = [];
  const dirs = new Map<string, SkillPackageTreeNode[]>();
  const dirPaths = new Set<string>();
  const collectDirPath = (dirPath: string) => {
    let current = dirPath;
    // Already registered means its ancestors are registered too, so stop early
    while (current && !dirPaths.has(current)) {
      dirPaths.add(current);
      current = parentOf(current);
    }
  };
  for (const file of files) {
    if (file.dir) {
      collectDirPath(file.path);
    } else {
      collectDirPath(parentOf(file.path));
    }
  }

  const ensureDir = (dirPath: string): SkillPackageTreeNode[] => {
    const existing = dirs.get(dirPath);
    if (existing) {
      return existing;
    }
    const children: SkillPackageTreeNode[] = [];
    // Register before attaching to the parent to avoid infinite recursion from self-referencing paths
    dirs.set(dirPath, children);
    const node: SkillPackageTreeNode = { title: lastSegment(dirPath), key: dirPath, children };
    const parent = parentOf(dirPath);
    (parent ? ensureDir(parent) : root).push(node);
    return children;
  };

  for (const file of files) {
    if (file.dir) {
      ensureDir(file.path);
      continue;
    }
    // In a degenerate package where both a and a/b exist, a is already a directory; attaching a same-named leaf would give the Tree a duplicate key
    if (dirPaths.has(file.path)) {
      continue;
    }
    const parent = parentOf(file.path);
    (parent ? ensureDir(parent) : root).push({
      title: `${file.name}  ${formatBytes(file.size)}`,
      key: file.path,
      isLeaf: true,
    });
  }

  return sortTree(root);
}

function relativePath(file: File) {
  return ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, '/');
}

function shouldIgnore(file: File) {
  const path = relativePath(file);
  return path.includes('/.git/') || path.includes('/node_modules/') || path.endsWith('/.DS_Store');
}

function sanitizeFileName(name: string) {
  return name.replace(/[^A-Za-z0-9._-]/g, '-');
}

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.substring(0, index);
}

function lastSegment(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? path : path.substring(index + 1);
}

/** Directories first, then sort by the last path segment; sorting by title would include the size suffix. */
function sortTree(nodes: SkillPackageTreeNode[]): SkillPackageTreeNode[] {
  const sorted = [...nodes].sort((a, b) => {
    const aIsDir = a.children ? 1 : 0;
    const bIsDir = b.children ? 1 : 0;
    if (aIsDir !== bIsDir) {
      return bIsDir - aIsDir;
    }
    return lastSegment(a.key).localeCompare(lastSegment(b.key));
  });
  sorted.forEach((node) => {
    if (node.children) {
      node.children = sortTree(node.children);
    }
  });
  return sorted;
}
