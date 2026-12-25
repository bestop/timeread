// 季节工具（客户端 / 服务端共用，纯函数无依赖）
// 标注了季节的文字在当季会被优先抽到；未标注的文案四季皆可抽出
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];

export const SEASON_LABELS: Record<Season, string> = {
  spring: '春',
  summer: '夏',
  autumn: '秋',
  winter: '冬',
};

/** 表单选项：'' 表示不限季 */
export const SEASON_OPTIONS: { value: '' | Season; label: string }[] = [
  { value: '', label: '不限' },
  ...SEASONS.map((s) => ({ value: s, label: SEASON_LABELS[s] })),
];

/** 校验外部输入 → 合法季节或 null（非法/空值一律视为不限） */
export function parseSeason(v: unknown): Season | null {
  return typeof v === 'string' && (SEASONS as string[]).includes(v) ? (v as Season) : null;
}

/** 月份 → 季节（3–5 春 / 6–8 夏 / 9–11 秋 / 12–2 冬） */
export function seasonOfMonth(month: number): Season {
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 8) return 'summer';
  if (month >= 9 && month <= 11) return 'autumn';
  return 'winter';
}

/** 日期串（YYYY-MM-DD）→ 季节 */
export function seasonOfDate(dateStr: string): Season {
  const m = Number(dateStr.slice(5, 7));
  return seasonOfMonth(Number.isFinite(m) && m >= 1 && m <= 12 ? m : 1);
}

/** 当前季节（按站点时区 Asia/Shanghai） */
export function currentSeason(): Season {
  const m = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', month: '2-digit' }).format(new Date()),
  );
  return seasonOfMonth(m);
}
