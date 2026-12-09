import { Gauge, type IconNode } from 'lucide';

/**
 * Copied from Hot Sheet 2 (GB2-04KFSP): keep Lucide's gauge arc and move only its needle. An effort name
 * a tool defines beyond these keeps the stock icon instead of implying an order Glassbox does not know.
 */
const needleByEffort: Readonly<Record<string, string>> = {
  low: 'M12 14 8 10',
  medium: 'M12 14 10 9',
  high: 'M12 14 12 8',
  xhigh: 'M12 14 14 9',
  max: 'm12 14 4-4',
};

export function effortGaugeIcon(effort: string): IconNode {
  const needle = needleByEffort[effort];
  const arc = Gauge[1];
  return needle === undefined || arc === undefined ? Gauge : [['path', { d: needle }], arc];
}
