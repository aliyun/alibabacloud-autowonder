import type { Category, Skill } from './api';

export interface CategoryNode extends Category {
  children: CategoryNode[];
}

/** Builds the project-level category tree from flat categories; orphan nodes (missing parent category) are treated as top level. */
export function buildCategoryTree(categories: Category[]): CategoryNode[] {
  const byId = new Map<number, CategoryNode>();
  for (const category of categories) {
    byId.set(category.id, { ...category, children: [] });
  }
  const roots: CategoryNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId != null ? byId.get(node.parentId) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  // Keep the server's name/ID ordering; browser and database character collation rules differ.
  return roots;
}

/** When editing a category, parent options must exclude itself and its descendants to prevent moving it under its own subtree and forming a cycle. */
export function categoryMoveExclusions(categories: Category[], id: number): Set<number> {
  const blocked = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (category.parentId != null && blocked.has(category.parentId) && !blocked.has(category.id)) {
        blocked.add(category.id);
        changed = true;
      }
    }
  }
  return blocked;
}

export interface CategorySkillGroup {
  category: CategoryNode;
  /** Capabilities directly under this category (a parent only aggregates counts; it does not re-display child categories' capabilities). */
  direct: Skill[];
  /** Total number of matching capabilities in this category and its descendant categories. */
  totalCount: number;
  children: CategorySkillGroup[];
}

export interface CategorySkillGrouping {
  groups: CategorySkillGroup[];
  uncategorized: Skill[];
}

/**
 * Group by the category tree: prune whole branches of categories with no matching capabilities
 * (their ancestors survive naturally because totalCount > 0); uncategorized capabilities form their own group, rendered last.
 */
export function buildCategorySkillGroups(tree: CategoryNode[], skills: Skill[]): CategorySkillGrouping {
  const knownCategoryIds = new Set<number>();
  const collectCategoryIds = (nodes: CategoryNode[]) => {
    for (const node of nodes) {
      knownCategoryIds.add(node.id);
      collectCategoryIds(node.children);
    }
  };
  collectCategoryIds(tree);
  const byCategory = new Map<number, Skill[]>();
  const uncategorized: Skill[] = [];
  for (const skill of skills) {
    // When categoryId points to a category that no longer exists (concurrent deletion, etc.), fall back to uncategorized; it must not disappear from the grouped view
    if (skill.categoryId != null && knownCategoryIds.has(skill.categoryId)) {
      const list = byCategory.get(skill.categoryId);
      if (list) {
        list.push(skill);
      } else {
        byCategory.set(skill.categoryId, [skill]);
      }
    } else {
      uncategorized.push(skill);
    }
  }
  function build(nodes: CategoryNode[]): CategorySkillGroup[] {
    const groups: CategorySkillGroup[] = [];
    for (const node of nodes) {
      const children = build(node.children);
      const direct = byCategory.get(node.id) ?? [];
      const totalCount = direct.length + children.reduce((sum, child) => sum + child.totalCount, 0);
      if (totalCount > 0) {
        groups.push({ category: node, direct, totalCount, children });
      }
    }
    return groups;
  }
  return { groups: build(tree), uncategorized };
}
