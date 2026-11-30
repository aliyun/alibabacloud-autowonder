import chiefIcon from './chief-icon.svg';

export function ChiefIcon({ size = 24 }: { size?: number }) {
  return <img className="aw-chief-icon" src={chiefIcon} width={size} height={size} draggable={false} alt="" />;
}
