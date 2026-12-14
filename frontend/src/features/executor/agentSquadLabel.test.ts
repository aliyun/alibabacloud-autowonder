import { i18n } from '@/shared/i18n';
import { describe, it, expect } from 'vitest';
import { buildAgentSquadNameMap, formatAgentSquadLabel } from './agentSquadLabel';

describe('buildAgentSquadNameMap', () => {
  it('maps every member agent to its squad name', () => {
    const map = buildAgentSquadNameMap([
      { name: '独立开发者小队', memberAgentIds: [40169] },
      { name: '开发+评审双人组', memberAgentIds: [40170, 40171] },
    ]);

    expect(map.get(40169)).toEqual(['独立开发者小队']);
    expect(map.get(40170)).toEqual(['开发+评审双人组']);
    expect(map.get(40171)).toEqual(['开发+评审双人组']);
  });

  it('collects every squad an agent belongs to, in squad order', () => {
    const map = buildAgentSquadNameMap([
      { name: 'Squad A', memberAgentIds: [1, 2] },
      { name: 'Squad B', memberAgentIds: [2] },
      { name: 'Squad C', memberAgentIds: [2, 3] },
    ]);

    expect(map.get(2)).toEqual(['Squad A', 'Squad B', 'Squad C']);
    expect(map.get(1)).toEqual(['Squad A']);
    expect(map.get(3)).toEqual(['Squad C']);
  });

  it('ignores squads whose memberAgentIds is null as returned by the list endpoint', () => {
    const map = buildAgentSquadNameMap([
      { name: 'Squad with no members fetched', memberAgentIds: null },
      { name: 'Squad missing the field' },
      { name: 'Empty squad', memberAgentIds: [] },
      { name: 'Normal squad', memberAgentIds: [7] },
    ]);

    expect(map.size).toBe(1);
    expect(map.get(7)).toEqual(['Normal squad']);
  });

  it('returns an empty map when there is no squad', () => {
    expect(buildAgentSquadNameMap([]).size).toBe(0);
  });

  it('leaves agents that belong to no squad absent from the map', () => {
    const map = buildAgentSquadNameMap([{ name: '独立开发者小队', memberAgentIds: [40169] }]);

    expect(map.has(40999)).toBe(false);
    expect(map.get(40999)).toBeUndefined();
  });
});

describe('formatAgentSquadLabel', () => {
  it('appends a single squad name in parentheses', () => {
    expect(formatAgentSquadLabel('全栈开发', ['独立开发者小队'])).toBe('全栈开发 (独立开发者小队)');
  });

  it('joins multiple squad names with a comma', () => {
    expect(formatAgentSquadLabel('全栈开发', ['Squad A', 'Squad B'])).toBe('全栈开发 (Squad A, Squad B)');
    expect(formatAgentSquadLabel('全栈开发', ['Squad A', 'Squad B', 'Squad C']))
      .toBe('全栈开发 (Squad A, Squad B, Squad C)');
  });

  it('falls back to Unassigned when the agent has no squad', () => {
    expect(formatAgentSquadLabel('全栈开发', [])).toBe('全栈开发 (Unassigned)');
    expect(formatAgentSquadLabel('全栈开发', undefined)).toBe('全栈开发 (Unassigned)');
  });
});

describe('agent squad label for the Owning Agent dropdown', () => {
  it('distinguishes same-named agents across squads and marks unassigned ones', () => {
    const squads = [
      { name: '独立开发者小队', memberAgentIds: [40169] },
      { name: '开发+评审双人组', memberAgentIds: [40170, 40171] },
    ];
    const agents = [
      { id: 40169, name: '全栈开发' },
      { id: 40170, name: '全栈开发' },
      { id: 40171, name: '代码评审' },
      { id: 40172, name: '测试工程师' },
    ];

    const squadNameMap = buildAgentSquadNameMap(squads);
    const labels = agents.map(a => formatAgentSquadLabel(a.name, squadNameMap.get(a.id)));

    expect(labels).toEqual([
      '全栈开发 (独立开发者小队)',
      '全栈开发 (开发+评审双人组)',
      '代码评审 (开发+评审双人组)',
      '测试工程师 (Unassigned)',
    ]);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

it('localizes only the unassigned suffix and punctuation at call time', async () => {
  await i18n.changeLanguage('en-US');
  expect(formatAgentSquadLabel('<b>My Agent</b>', [])).toBe('<b>My Agent</b> (Unassigned)');
  expect(formatAgentSquadLabel('A', ['Squad A', 'Squad B'])).toBe('A (Squad A, Squad B)');
  await i18n.changeLanguage('zh-CN');
});
