import { Tag } from 'antd';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export interface SquadTagsProps {
  squadIds?: readonly number[] | null;
  squadNames?: readonly string[] | null;
}

/** Renders every squad a resource belongs to; clicking one opens that squad's detail. */
export function SquadTags({ squadIds, squadNames }: SquadTagsProps) {
  const { t } = useTranslation('squad');
  const ids = squadIds ?? [];
  if (ids.length === 0) {
    return <Tag color="default">{t('ungrouped')}</Tag>;
  }
  return (
    // Row gap 4px: with many squads the tags wrap vertically; without row spacing they would stick together (reused by work item/SDLC lists)
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 4px' }}>
      {ids.map((squadId, index) => (
        <Tag key={squadId} color="blue" style={{ marginInlineEnd: 0 }}>
          <Link to={`/squads?squadId=${squadId}`}>{squadNames?.[index] ?? t('squadFallback', { id: squadId })}</Link>
        </Tag>
      ))}
    </div>
  );
}
