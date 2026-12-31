// 每日日签服务：确定性选取 + 生成 + 入库缓存（日签图本体存于数据库）
import { db, IS_POSTGRES} from './db';
import { ensureSeeded, mulberry32, hashStr} from './seed';
import { composeCard} from './card-composer';
import { todayStr, isAllowedDailyDate} from './date-utils';
import { seasonOfDate} from './season';
import { pickIndex} from './pick';

const FALLBACK_CONTENT = '愿你眼里有光，心中有暖，~~无惧岁月漫长~~。';

export interface DailyInfo {
date: string;
variant: number;
backgroundId: string | null;
backgroundLabel: string;
backgroundPalette: string;
quoteId: string | null;
quoteContent: string;
quoteFootnote: string | null;
showDate: boolean; // 图片上是否绘制日期角标（可选显示项，默认显示）
updatedAt: number; // 记录最后变更时间（毫秒），供图片 URL 缓存失效
image: Buffer; // 已合成日签 JPEG（includeImage=false 时为空 Buffer）
}

const nowMs = () => Date.now();

/** 合成结果 → 入库快照字段（往期冻结：素材删除/编辑不改写历史卡） */
function snapshotOf(info: Pick<DailyInfo, 'quoteContent' | 'quoteFootnote' | 'backgroundLabel'>) {
return {
quoteContent: info.quoteContent,
quoteFootnote: info.quoteFootnote,
backgroundLabel: info.backgroundLabel,
};
}

/** 按 (date, variant) 确定性挑选素材并合成 */
async function pickAndCompose(date: string, variant: number, showDate: boolean): Promise<DailyInfo> {
const [bgs, quotes] = await Promise.all([
db.background.findMany({
orderBy: [{ createdAt: 'asc'}, { id: 'asc'}],
select: { id: true, label: true, palette: true},
}),
db.quote.findMany({
orderBy: [{ createdAt: 'asc'}, { id: 'asc'}],
select: { id: true, content: true, footnote: true, season: true},
}),
]);

const rnd = mulberry32(hashStr(`${date}#${variant}`));
const bg = bgs.length? bgs[pickIndex(rnd(), bgs.length)]: null;
// 文案：应季优先——当季有标注素材时 70% 从当季池抽，其余（及无标注文案）走全库随机；
// 结果仅由 (date, variant) 决定，同日重合成不变
const inSeason = quotes.filter((q) => q.season === seasonOfDate(date));
const pool = inSeason.length > 0 && rnd() < 0.7? inSeason: quotes;
const quote = pool.length? pool[pickIndex(rnd(), pool.length)]: null;

// 仅按需取选中背景的二进制
let bgData: Buffer | null = null;
if (bg) {
const row = await db.background.findUnique({ where: { id: bg.id}, select: { data: true}});
bgData = row?.data? Buffer.from(row.data): null;
}

const { buffer} = await composeCard({
backgroundBuffer: bgData,
dateStr: date,
content: quote?.content?? FALLBACK_CONTENT,
footnote: quote?.footnote?? null,
paletteKey: bg?.palette?? 'auto',
showDate,
});

return {
date,
variant,
backgroundId: bg?.id?? null,
backgroundLabel: bg?.label || (bg? '自定义背景': '素色底纹'),
backgroundPalette: bg?.palette?? 'auto',
quoteId: quote?.id?? null,
quoteContent: quote?.content?? FALLBACK_CONTENT,
quoteFootnote: quote?.footnote?? null,
showDate,
updatedAt: nowMs(),
image: buffer,
};
}

/** 日签图是否存在（只查长度，不拉图片本体） */
export async function hasDailyImage(date: string): Promise<boolean> {
const lenFn = IS_POSTGRES? 'octet_length': 'length';
const placeholder = IS_POSTGRES? '$1': '?';
const rows = await db.$queryRawUnsafe<{ len: number | bigint}[]>(
`SELECT CASE WHEN "image" IS NULL THEN 0 ELSE ${lenFn}("image") END AS "len" FROM "DailyCard" WHERE "date" = ${placeholder}`,
date,
);
return rows.length > 0 && Number(rows[0].len) > 0;
}

async function loadCardImage(date: string): Promise<Buffer> {
const row = await db.dailyCard.findUnique({ where: { date}, select: { image: true}});
return row?.image? Buffer.from(row.image): Buffer.alloc(0);
}

const CARD_SELECT = {
date: true,
backgroundId: true,
quoteId: true,
variant: true,
showDate: true,
quoteContent: true,
quoteFootnote: true,
backgroundLabel: true,
updatedAt: true,
} as const;

const inflight = new Map<string, Promise<DailyInfo>>();

/**
* 确保某天的日签存在（首次访问自动生成并入库），返回其信息。
* date 必须是允许范围内的真实日期（2020-01-01..今天），否则抛错且不落库；
* includeImage=false 时不拉图片本体（JSON 接口用），image 为空 Buffer。
*/
export async function ensureDaily(date?: string, opts?: { includeImage?: boolean}): Promise<DailyInfo> {
if (date!== undefined &&!isAllowedDailyDate(date)) {
throw new Error('日期不合法');
}
const d = date?? todayStr();
const includeImage = opts?.includeImage!== false;
const key = `${d}:${includeImage? 1: 0}`;
const running = inflight.get(key);
if (running) return running;

const task = (async (): Promise<DailyInfo> => {
await ensureSeeded();

let record = await db.dailyCard.findUnique({ where: { date: d}, select: CARD_SELECT});

if (!record) {
// 日期显隐为可选偏好：新开一天时沿用最近一天的设置（默认显示）
const last = await db.dailyCard.findFirst({ orderBy: { date: 'desc'}, select: { showDate: true}});
const showDate = last?.showDate?? true;
const picked = await pickAndCompose(d, 0, showDate);
try {
const created = await db.dailyCard.create({
data: {
date: d,
backgroundId: picked.backgroundId?? 'none',
quoteId: picked.quoteId?? 'none',
variant: 0,
showDate,
image: new Uint8Array(picked.image),
...snapshotOf(picked),
},
select: { updatedAt: true},
});
return {
...picked,
updatedAt: created.updatedAt.getTime(),
image: includeImage? picked.image: Buffer.alloc(0),
};
} catch (e) {
// 跨实例并发冷启动：另一实例已建当日记录（date 唯一约束冲突）
// → 回读记录并落入下方「记录已存在」路径，而非向用户报错
record = await db.dailyCard.findUnique({ where: { date: d}, select: CARD_SELECT});
if (!record) throw e;
}
}

const isPast = d < todayStr();
const hasImage = await hasDailyImage(d);
// 往期冻结：已有成图的往期卡不再重抽重合成，素材删除也不改写历史
const frozen = isPast && hasImage;
const hasSnapshot = record.quoteContent!= null;

// 素材现查：冻结且快照齐全时可跳过（palette 除外，冻结卡分享版需现查，缺失回退 auto）
const [bg, quote] = await Promise.all([
record.backgroundId!== 'none'
? db.background.findUnique({ where: { id: record.backgroundId}, select: { id: true, label: true, palette: true}})
: Promise.resolve(null),
record.quoteId!== 'none'
? db.quote.findUnique({ where: { id: record.quoteId}, select: { id: true, content: true, footnote: true}})
: Promise.resolve(null),
]);

if (!frozen && ((record.backgroundId!== 'none' &&!bg) || (record.quoteId!== 'none' &&!quote))) {
// 素材被删除（今日卡或尚无成图的往期卡）→ 重新挑选并覆盖入库
const picked = await pickAndCompose(d, record.variant, record.showDate);
const updated = await db.dailyCard.update({
where: { date: d},
data: {
backgroundId: picked.backgroundId?? 'none',
quoteId: picked.quoteId?? 'none',
image: new Uint8Array(picked.image),
...snapshotOf(picked),
},
select: { updatedAt: true},
});
return {
...picked,
updatedAt: updated.updatedAt.getTime(),
image: includeImage? picked.image: Buffer.alloc(0),
};
}

if (!hasImage) {
// 图片缺失（素材改动置空 / 显隐切换 / 旧数据迁移）→ 按当前素材重生成并刷新快照
const bgData = bg
? await db.background.findUnique({ where: { id: bg.id}, select: { data: true}}).then((r) => (r?.data? Buffer.from(r.data): null))
: null;
const content = quote?.content?? FALLBACK_CONTENT;
const footnote = quote?.footnote?? null;
const backgroundLabel = bg?.label || (bg? '自定义背景': '素色底纹');
const { buffer} = await composeCard({
backgroundBuffer: bgData,
dateStr: d,
content,
footnote,
paletteKey: bg?.palette?? 'auto',
showDate: record.showDate,
});
const updated = await db.dailyCard.update({
where: { date: d},
data: {
image: new Uint8Array(buffer),
quoteContent: content,
quoteFootnote: footnote,
backgroundLabel,
},
select: { updatedAt: true},
});
return {
date: d,
variant: record.variant,
backgroundId: bg?.id?? null,
backgroundLabel,
backgroundPalette: bg?.palette?? 'auto',
quoteId: quote?.id?? null,
quoteContent: content,
quoteFootnote: footnote,
showDate: record.showDate,
updatedAt: updated.updatedAt.getTime(),
image: includeImage? buffer: Buffer.alloc(0),
};
}

// 已有成图：payload 优先快照（与图片一致），快照缺失（旧数据）回退现查素材
return {
date: d,
variant: record.variant,
backgroundId: bg?.id?? null,
backgroundLabel: record.backgroundLabel?? (bg?.label || (bg? '自定义背景': '素色底纹')),
backgroundPalette: bg?.palette?? 'auto',
quoteId: quote?.id?? null,
quoteContent: hasSnapshot? record.quoteContent!: (quote?.content?? FALLBACK_CONTENT),
quoteFootnote: hasSnapshot? record.quoteFootnote: (quote?.footnote?? null),
showDate: record.showDate,
updatedAt: record.updatedAt? new Date(record.updatedAt).getTime(): nowMs(),
image: includeImage? await loadCardImage(d): Buffer.alloc(0),
};
})();

inflight.set(key, task);
try {
return await task;
} finally {
inflight.delete(key);
}
}

/** 换一换：variant+1 重新随机（仅限当日，沿用当日显隐偏好；往期冻结不可换） */
export async function regenerateDaily(date?: string): Promise<DailyInfo> {
const today = todayStr();
if (date!== undefined && date!== today) {
throw new Error('日期不合法');
}
const d = today;
// 先确保当日记录存在（若首次生成正在途中共用同一任务，避免并发竞态）
await ensureDaily(d, { includeImage: false});
const existing = await db.dailyCard.findUnique({
where: { date: d},
select: { variant: true, showDate: true},
});
const variant = (existing?.variant?? 0) + 1;
const showDate = existing?.showDate?? true;
const picked = await pickAndCompose(d, variant, showDate);
const data = {
variant,
backgroundId: picked.backgroundId?? 'none',
quoteId: picked.quoteId?? 'none',
image: new Uint8Array(picked.image),
...snapshotOf(picked),
};
const saved = existing
? await db.dailyCard.update({ where: { date: d}, data, select: { updatedAt: true}})
: await db.dailyCard.create({ data: { date: d, showDate,...data}, select: { updatedAt: true}});
return {...picked, updatedAt: saved.updatedAt.getTime()};
}

/** 素材库变动后：若当日卡片引用了被改动的素材则使其重生成（置空图片） */
export async function invalidateCardFor(date: string) {
await db.dailyCard.updateMany({ where: { date}, data: { image: null}}).catch((e) => {
console.error('[invalidateCardFor] failed:', date, e);
});
}

// 分享版进程内缓存（最多 4 条 LRU）：同日同版本重复请求不重合成
const squareCache = new Map<string, Buffer>();
const SQUARE_CACHE_MAX = 4;

/**
* 分享版卡片（1:1，微信/朋友圈比例）按需合成：
* 不入库，URL 自带 t=updatedAt 缓存键，任一变更自动换新图；
* 与日签版同底同文同配色，仅重新构图，右下角以篆书印章落款。
*/
export async function composeSquareCard(info: DailyInfo): Promise<Buffer> {
const key = `${info.date}|${info.variant}|${info.showDate? 1: 0}|${info.updatedAt}`;
const cached = squareCache.get(key);
if (cached) {
squareCache.delete(key);
squareCache.set(key, cached); // LRU 刷新
return cached;
}
const bgData =
info.backgroundId && info.backgroundId!== 'none'
? await db.background
.findUnique({ where: { id: info.backgroundId}, select: { data: true}})
.then((r) => (r?.data? Buffer.from(r.data): null))
.catch((e) => {
console.error('[composeSquareCard] background load failed:', e);
return null;
})
: null;
const { buffer} = await composeCard({
backgroundBuffer: bgData,
dateStr: info.date,
content: info.quoteContent,
footnote: info.quoteFootnote,
paletteKey: info.backgroundPalette,
showDate: info.showDate,
format: 'square',
});
squareCache.set(key, buffer);
while (squareCache.size > SQUARE_CACHE_MAX) {
const oldest = squareCache.keys().next().value;
if (oldest === undefined) break;
squareCache.delete(oldest);
}
return buffer;
}

/** 往期列表 */
export async function listHistory(limit = 60): Promise<
{ date: string; variant: number; showDate: boolean; updatedAt: number; backgroundLabel: string; quoteExcerpt: string}[]
> {
await ensureSeeded();
const today = todayStr();
const records = await db.dailyCard.findMany({
where: { date: { lt: today}},
orderBy: { date: 'desc'},
take: limit,
select: {
date: true,
variant: true,
showDate: true,
updatedAt: true,
backgroundId: true,
quoteId: true,
quoteContent: true,
backgroundLabel: true,
},
});
// 快照齐全的记录无需现查素材；仅旧数据（无快照）批量补查（各 1 次查询，避免 N+1）
const needBg = records.filter((r) => r.backgroundLabel == null && r.backgroundId!== 'none');
const needQuote = records.filter((r) => r.quoteContent == null && r.quoteId!== 'none');
const bgIds = [...new Set(needBg.map((r) => r.backgroundId))];
const quoteIds = [...new Set(needQuote.map((r) => r.quoteId))];
const [bgs, quotes] = await Promise.all([
bgIds.length
? db.background.findMany({ where: { id: { in: bgIds}}, select: { id: true, label: true}})
: Promise.resolve([] as { id: string; label: string}[]),
quoteIds.length
? db.quote.findMany({ where: { id: { in: quoteIds}}, select: { id: true, content: true}})
: Promise.resolve([] as { id: string; content: string}[]),
]);
const bgLabels = new Map(bgs.map((b) => [b.id, b.label]));
const quoteContents = new Map(quotes.map((q) => [q.id, q.content]));
return records.map((r) => ({
date: r.date,
variant: r.variant,
showDate: r.showDate,
updatedAt: r.updatedAt? new Date(r.updatedAt).getTime(): 0,
backgroundLabel: r.backgroundLabel?? bgLabels.get(r.backgroundId)?? '自定义背景',
quoteExcerpt: (r.quoteContent?? quoteContents.get(r.quoteId)?? FALLBACK_CONTENT)
.replace(/[]|~~/g, '')
.replace(/\n/g, ' ')
.slice(0, 48),
}));
}
