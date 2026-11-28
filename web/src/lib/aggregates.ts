export interface Aggregates {
  count: number;
  min: number;
  max: number;
  avg: number;
}

/** min, max and mean of the selection, or null when it is empty. */
export function computeAggregates(readings: readonly { value: number }[]): Aggregates | null {
  if (readings.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const { value } of readings) {
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  return { count: readings.length, min, max, avg: sum / readings.length };
}

export const formatValue = (v: number) => v.toFixed(2);
