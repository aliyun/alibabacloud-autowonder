const NUMBER = /^([\d,]+(?:\.\d+)?)\s*([^\d\s].*)$/;

export function splitStatValue(value: string): [string, string] {
  const match = NUMBER.exec(value);
  return match ? [match[1], match[2]] : [value, ''];
}

/** Stat card value: the number is enlarged and the unit follows in small text (prototype .stat-v / .stat-v small). */
export function StatValue({ value }: { value: string }) {
  const [num, unit] = splitStatValue(value);
  return <>{num}{unit && <small>{unit}</small>}</>;
}
