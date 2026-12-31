// 统一 API 入口（catch-all）：所有接口收敛到同一个 Serverless 函数。
// 持久化说明：背景图与日签图本体均存于数据库（Vercel Postgres / Neon），
// 跨实例、跨冷启动持久有效，无临时文件依赖。
// 鉴权：GET 公开（分享）；POST/PATCH/DELETE 需 Authorization: Bearer <ADMIN_TOKEN>。
import { createHash, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
import { db } from '@/lib/db';
import { ensureSeeded } from '@/lib/seed';
import { ensureDaily, regenerateDaily, listHistory, invalidateCardFor, composeSquareCard, hasDailyImage } from '@/lib/daily';
import { todayStr, isAllowedDailyDate } from '@/lib/date-utils';
import { plainLength } from '@/lib/text-parser';
import { parseSeason } from '@/lib/season';
import { PALETTES } from '@/lib/palettes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path?: string[] }> };

const MAX_SIZE = 12 * 1024 * 1024; // 前端会先行压缩，此为服务端兜底
const MAX_BACKGROUNDS = 200;
const MAX_QUOTES = 1000;
const THUMB_TIERS = [240, 480, 720, 1080];

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

function imageResponse(buf: Buffer, cacheControl: string, etag?: string) {
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': cacheControl,
      ...(etag ? { ETag: etag } : {}),
    },
  });
}

// ---------- 鉴权 ----------
function tokenMatches(provided: string, expected: string): boolean {
  // 先哈希再定长比较，避免长度差异泄漏与 timingSafeEqual 长度不等抛错
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** 写接口鉴权：通过返回 null，否则返回错误响应 */
function requireAdmin(req: NextRequest): NextResponse | null {
  const configured = (process.env.ADMIN_TOKEN || '').trim();
  if (!configured) {
    if (process.env.NODE_ENV === 'development') return null; // 本地开发免口令
    return json({ error: '管理口令未配置，写操作已禁用', code: 'ADMIN_NOT_CONFIGURED' }, 503);
  }
  const header = req.headers.get('authorization') || '';
  const provided = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!provided || !tokenMatches(provided, configured)) {
    return json({ error: '需要管理口令', code: 'ADMIN_REQUIRED' }, 401);
  }
  return null;
}

// ---------- 通用校验 ----------
function isValidId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id);
}

function isP2025(e: unknown): boolean {
  return (e as { code?: string })?.code === 'P2025';
}

interface QuoteInput {
  content: string;
  footnote: string | null;
  season: ReturnType<typeof parseSeason>;
  seasonProvided: boolean;
}

/** 文案入参校验：类型/长度严格校验，失败返回错误文案 */
function parseQuoteInput(body: unknown): { ok: true; value: QuoteInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: '参数错误' };
  const b = body as Record<string, unknown>;
  if (typeof b.content !== 'string') return { ok: false, error: '正文不能为空' };
  if (b.content.length > 2000) return { ok: false, error: '正文过长（原文请控制在 2000 字内）' };
  if (b.footnote !== undefined && b.footnote !== null && typeof b.footnote !== 'string') {
    return { ok: false, error: '英文注脚格式错误' };
  }
  const content = normalizeContent(b.content);
  const footnote = typeof b.footnote === 'string' ? b.footnote.trim() || null : null;
  const plain = plainLength(content);
  if (plain < 1) return { ok: false, error: '正文不能为空' };
  if (plain > 500) return { ok: false, error: '正文过长（纯文字请控制在 500 字内）' };
  if (footnote && footnote.length > 200) return { ok: false, error: '英文注脚过长' };
  return {
    ok: true,
    value: { content, footnote, season: parseSeason(b.season), seasonProvided: b.season !== undefined },
  };
}

/** 保存前保守规范化：去除首尾空白字符（空格/制表符），保留换行——
 *  作者刻意留的首尾空行属于排版语义，不属多余空白 */
function normalizeContent(raw: string): string {
  return raw.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
}

function sanitizeLabel(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, ' ').trim();
  return base.slice(0, 24) || '自定义背景';
}

function cardImageUrl(info: { date: string; variant: number; showDate: boolean; updatedAt: number }): string {
  // s=日期显隐，t=记录变更时间（毫秒）：任一变化即生成新 URL，天然避开浏览器缓存
  return `/api/card-image?date=${info.date}&v=${info.variant}&s=${info.showDate ? 1 : 0}&t=${info.updatedAt}`;
}

async function dailyPayload(date?: string) {
  // 先 ensureDaily（内含建表+播种），计数才能在空库首访时不撞表不存在
  const info = await ensureDaily(date, { includeImage: false });
  const [quoteCount, backgroundCount] = await Promise.all([
    db.quote.count(),
    db.background.count(),
  ]);
  return {
    date: info.date,
    variant: info.variant,
    backgroundId: info.backgroundId,
    backgroundLabel: info.backgroundLabel,
    backgroundPalette: info.backgroundPalette,
    quoteId: info.quoteId,
    quoteContent: info.quoteContent,
    quoteFootnote: info.quoteFootnote,
    showDate: info.showDate,
    imageUrl: cardImageUrl(info),
    quoteCount,
    backgroundCount,
  };
}

// ---------- 缩略图 ----------
/** w 参数吸附到档位：缺省/非法 → null（原图）；>1080 按 1080 */
function parseThumbWidth(raw: string | null): number | null {
  if (raw === null) return null;
  const w = Number(raw);
  if (!Number.isFinite(w) || w <= 0) return null;
  return THUMB_TIERS.find((tier) => tier >= w) ?? 1080;
}

async function resizeToWidth(buf: Buffer, width: number): Promise<Buffer> {
  return sharp(buf, { limitInputPixels: 25_000_000 })
    .resize({ width, withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
}

function etagMatches(req: NextRequest, etag: string): boolean {
  const inm = req.headers.get('if-none-match');
  if (!inm) return false;
  return inm
    .split(',')
    .map((s) => s.trim())
    .some((s) => s === '*' || s === etag || s === `W/${etag}`);
}

// regenerate 限流：进程内滑动窗口，每分钟最多 10 次
const regenerateHits: number[] = [];
function regenerateRateLimited(): boolean {
  const now = Date.now();
  while (regenerateHits.length && regenerateHits[0] <= now - 60_000) regenerateHits.shift();
  if (regenerateHits.length >= 10) return true;
  regenerateHits.push(now);
  return false;
}

// ---------- GET ----------
async function handleGet(req: NextRequest, ctx: Ctx) {
  const { path: segs = [] } = await ctx.params;

  // 健康检查
  if (segs.length === 0) {
    return json({ message: 'Hello, world!' });
  }

  // 文字素材列表
  if (segs[0] === 'quotes' && segs.length === 1) {
    await ensureSeeded();
    const items = await db.quote.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { id: true, content: true, footnote: true, season: true, createdAt: true },
    });
    return json({ items });
  }

  // 背景素材列表
  if (segs[0] === 'backgrounds' && segs.length === 1) {
    await ensureSeeded();
    const items = await db.background.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, label: true, origin: true, palette: true, createdAt: true },
    });
    return json({ items });
  }

  // 背景图片流（图片本体存于数据库）；?w= 缩略图档位
  if (segs[0] === 'backgrounds' && segs.length === 3 && segs[2] === 'image') {
    await ensureSeeded();
    const id = segs[1];
    if (!isValidId(id)) return json({ error: '参数错误' }, 400);
    const row = await db.background.findUnique({ where: { id }, select: { data: true } });
    if (!row?.data) return new NextResponse('Not Found', { status: 404 });
    const original = Buffer.from(row.data);
    const width = parseThumbWidth(req.nextUrl.searchParams.get('w'));
    const buf = width ? await resizeToWidth(original, width) : original;
    return imageResponse(buf, 'public, max-age=31536000, immutable');
  }

  // 当日（或指定日期）日签信息
  if (segs[0] === 'daily' && segs.length === 1) {
    const date = req.nextUrl.searchParams.get('date') ?? undefined;
    if (date !== undefined && !isAllowedDailyDate(date)) return json({ error: '日期不合法' }, 400);
    return json(await dailyPayload(date));
  }

  // 往期列表（120 条，足够按月分组回溯一年）
  if (segs[0] === 'daily' && segs[1] === 'history') {
    const items = await listHistory(120);
    return json({ items: items.map((it) => ({ ...it, imageUrl: cardImageUrl(it) })) });
  }

  // 日签图片（首次访问自动生成并入库）；f=square 出 1:1 分享版（按需合成，不入库）；?w= 缩略图
  if (segs[0] === 'card-image' && segs.length === 1) {
    const q = req.nextUrl.searchParams;
    const date = q.get('date') ?? undefined;
    if (date !== undefined && !isAllowedDailyDate(date)) return json({ error: '日期不合法' }, 400);
    const square = q.get('f') === 'square';
    const width = parseThumbWidth(q.get('w'));
    const info = await ensureDaily(date, { includeImage: !square });
    const etag = `"${info.date}-${info.variant}-${info.showDate ? 1 : 0}-${info.updatedAt}-${width ?? 'orig'}-${square ? 'square' : 'classic'}"`;
    if (etagMatches(req, etag)) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: etag, 'Cache-Control': 'public, max-age=86400' },
      });
    }
    const full = square ? await composeSquareCard(info) : info.image;
    const buf = width ? await resizeToWidth(full, width) : full;
    return imageResponse(buf, 'public, max-age=86400', etag);
  }

  return json({ error: 'Not Found' }, 404);
}

// ---------- POST ----------
async function handlePost(req: NextRequest, ctx: Ctx) {
  const { path: segs = [] } = await ctx.params;

  // 新增文字素材
  if (segs[0] === 'quotes' && segs.length === 1) {
    await ensureSeeded();
    const body: unknown = await req.json().catch(() => ({}));
    const parsed = parseQuoteInput(body);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    if ((await db.quote.count()) >= MAX_QUOTES) return json({ error: '文案库已满' }, 409);
    const { content, footnote, season } = parsed.value;
    const row = await db.quote.create({ data: { content, footnote, season } });
    // 新素材入池不改动今日卡片：当日选取已定，点「再取一签」或「选为今日」即可用上新素材
    return json({ item: row });
  }

  // 上传背景（前端逐张压缩后上传；本端点单次只接受一张，图片入库）
  if (segs[0] === 'backgrounds' && segs.length === 1) {
    await ensureSeeded();
    const form = await req.formData();
    const files = form.getAll('files').filter((f): f is File => f instanceof File);
    if (files.length === 0) return json({ error: '未收到图片文件' }, 400);
    if (files.length > 1) return json({ error: '一次只能上传一张图片' }, 400);
    if ((await db.background.count()) >= MAX_BACKGROUNDS) return json({ error: '背景库已满' }, 409);
    const created: { id: string; label: string }[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      try {
        if (file.size > MAX_SIZE) {
          rejected.push(`${file.name}（文件过大）`);
          continue;
        }
        const buf = Buffer.from(await file.arrayBuffer());
        const meta = await sharp(buf, { limitInputPixels: 25_000_000 }).metadata();
        const fmt = meta.format;
        if (!fmt || !['jpeg', 'jpg', 'png', 'webp'].includes(fmt)) {
          rejected.push(`${file.name}（仅支持 JPG/PNG/WebP）`);
          continue;
        }
        const w = meta.width ?? 0;
        const h = meta.height ?? 0;
        if (!w || !h || w > 10000 || h > 10000) {
          rejected.push(`${file.name}（图片尺寸不合法）`);
          continue;
        }
        let img = sharp(buf, { limitInputPixels: 25_000_000 }).rotate();
        if (Math.max(w, h) > 2160) {
          img = img.resize(2160, 2160, { fit: 'inside' });
        }
        const out = await img.flatten({ background: '#ffffff' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
        const row = await db.background.create({
          data: { label: sanitizeLabel(file.name), origin: 'upload', palette: 'auto', data: new Uint8Array(out) },
        });
        created.push({ id: row.id, label: row.label });
      } catch (e) {
        console.error('[background upload]', e);
        rejected.push(`${file.name}（处理失败）`);
      }
    }
    // 新素材入池不改动今日卡片（与新增文案同理，避免无谓的重合成）
    return json({ created, rejected });
  }

  // 换一换：当日重新随机（仅限当日；任意日期参数一律忽略，防止覆写往期卡片）
  if (segs[0] === 'daily' && segs[1] === 'regenerate') {
    await req.json().catch(() => {});
    if (regenerateRateLimited()) return json({ error: '换得太频繁，稍后再试' }, 429);
    await regenerateDaily();
    return json(await dailyPayload());
  }

  // 日期显隐切换：可选显示项（默认显示，去掉勾选后日签图不绘制日期角标）
  if (segs[0] === 'daily' && segs[1] === 'date-visibility') {
    const body: unknown = await req.json().catch(() => ({}));
    const showDate = (body as Record<string, unknown>)?.showDate;
    if (typeof showDate !== 'boolean') return json({ error: '参数错误' }, 400);
    const d = todayStr();
    await ensureDaily(d, { includeImage: false }); // 确保当日记录存在（首次访问当日先生成并继承偏好）
    const rec = await db.dailyCard.findUnique({ where: { date: d }, select: { showDate: true } });
    if (rec && rec.showDate !== showDate) {
      // 仅在显隐值真正变化时置空重合成，避免同值重复开销
      await db.dailyCard.update({ where: { date: d }, data: { showDate, image: null } });
    }
    return json(await dailyPayload(d));
  }

  // 选为今日：指定背景或文字作为今日日签内容（当日有效，换一换恢复随机）
  if (segs[0] === 'daily' && segs[1] === 'select') {
    const body: unknown = await req.json().catch(() => ({}));
    const b = (body ?? {}) as Record<string, unknown>;
    const type = b.type;
    const id = typeof b.id === 'string' ? b.id.trim() : '';
    if ((type !== 'background' && type !== 'quote') || !isValidId(id)) return json({ error: '参数错误' }, 400);
    const d = todayStr();
    const exists =
      type === 'background'
        ? await db.background.count({ where: { id } })
        : await db.quote.count({ where: { id } });
    if (!exists) return json({ error: type === 'background' ? '背景不存在' : '文案不存在' }, 404);
    await ensureDaily(d, { includeImage: false }); // 确保当日记录存在（首次访问当日先生成）
    // 已是所选且图在 → 直接返回，免去同图重合成
    const rec = await db.dailyCard.findUnique({
      where: { date: d },
      select: { backgroundId: true, quoteId: true },
    });
    const alreadyPicked = type === 'background' ? rec?.backgroundId === id : rec?.quoteId === id;
    if (alreadyPicked && (await hasDailyImage(d))) return json(await dailyPayload(d));
    await db.dailyCard.update({
      where: { date: d },
      data: type === 'background' ? { backgroundId: id, image: null } : { quoteId: id, image: null },
    });
    return json(await dailyPayload(d));
  }

  return json({ error: 'Not Found' }, 404);
}

// ---------- PATCH ----------
async function handlePatch(req: NextRequest, ctx: Ctx) {
  const { path: segs = [] } = await ctx.params;

  // 修改背景配色方案
  if (segs[0] === 'backgrounds' && segs.length === 2) {
    await ensureSeeded();
    const id = segs[1];
    if (!isValidId(id)) return json({ error: '参数错误' }, 400);
    const body: unknown = await req.json().catch(() => ({}));
    const palette = (body as Record<string, unknown>)?.palette;
    if (typeof palette !== 'string' || !(palette in PALETTES)) {
      return json({ error: '配色方案不合法' }, 400);
    }
    let row: { id: string; palette: string };
    try {
      row = await db.background.update({
        where: { id },
        data: { palette },
        select: { id: true, palette: true },
      });
    } catch (e) {
      if (isP2025(e)) return json({ error: '背景不存在' }, 404);
      throw e;
    }
    // 仅当今日日签正用这张背景时才需重合成（换色影响成图）
    const rec = await db.dailyCard.findUnique({ where: { date: todayStr() }, select: { backgroundId: true } });
    if (rec?.backgroundId === id) await invalidateCardFor(todayStr());
    return json({ ok: true, palette: row.palette });
  }

  // 编辑文字素材（正文 / 英文注脚）
  if (segs[0] === 'quotes' && segs.length === 2) {
    await ensureSeeded();
    const id = segs[1];
    if (!isValidId(id)) return json({ error: '参数错误' }, 400);
    const body: unknown = await req.json().catch(() => ({}));
    const parsed = parseQuoteInput(body);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const { content, footnote, season, seasonProvided } = parsed.value;
    // season 未传时保持原标注；传空串则清除标注
    let row;
    try {
      row = await db.quote.update({
        where: { id },
        data: { content, footnote, ...(seasonProvided && { season }) },
      });
    } catch (e) {
      if (isP2025(e)) return json({ error: '文案不存在' }, 404);
      throw e;
    }
    // 今日日签正在使用该文案 → 置空图片触发重合成
    const rec = await db.dailyCard.findUnique({ where: { date: todayStr() }, select: { quoteId: true } });
    if (rec?.quoteId === id) await invalidateCardFor(todayStr());
    return json({ item: row });
  }

  return json({ error: 'Not Found' }, 404);
}

// ---------- DELETE ----------
async function handleDelete(req: NextRequest, ctx: Ctx) {
  const { path: segs = [] } = await ctx.params;

  // 删除文字素材
  if (segs[0] === 'quotes' && segs.length === 2) {
    await ensureSeeded();
    const id = segs[1];
    if (!isValidId(id)) return json({ error: '参数错误' }, 400);
    const row = await db.quote.findUnique({ where: { id }, select: { id: true } });
    if (!row) return json({ error: '文案不存在' }, 404);
    await tombstonePreset(id);
    await db.quote.delete({ where: { id } });
    // 仅当今日日签正引用该文案时才需重合成（ensureDaily 会自动另择一文；往期卡已冻结）
    const rec = await db.dailyCard.findUnique({ where: { date: todayStr() }, select: { quoteId: true } });
    if (rec?.quoteId === id) await invalidateCardFor(todayStr());
    return json({ ok: true });
  }

  // 删除背景（图片本体随行删除）
  if (segs[0] === 'backgrounds' && segs.length === 2) {
    await ensureSeeded();
    const id = segs[1];
    if (!isValidId(id)) return json({ error: '参数错误' }, 400);
    const row = await db.background.findUnique({ where: { id }, select: { id: true } });
    if (!row) return json({ error: '背景不存在' }, 404);
    await tombstonePreset(id);
    await db.background.delete({ where: { id } });
    // 仅当今日日签正引用该背景时才需重合成（ensureDaily 会自动另择一底；往期卡已冻结）
    const rec = await db.dailyCard.findUnique({ where: { date: todayStr() }, select: { backgroundId: true } });
    if (rec?.backgroundId === id) await invalidateCardFor(todayStr());
    return json({ ok: true });
  }

  return json({ error: 'Not Found' }, 404);
}

/** 预设素材删除墓碑：种子同步时跳过，用户删过的预设不复活 */
async function tombstonePreset(id: string): Promise<void> {
  if (!id.startsWith('preset-')) return;
  const key = `deleted:${id}`;
  await db.appMeta.upsert({
    where: { key },
    create: { key, value: '1' },
    update: { value: '1' },
  });
}

// ---------- 入口（统一错误处理：异常返回 JSON 500 并记日志） ----------
async function dispatch(
  req: NextRequest,
  ctx: Ctx,
  handler: (req: NextRequest, ctx: Ctx) => Promise<NextResponse>,
  write: boolean,
): Promise<NextResponse> {
  try {
    if (write) {
      const denied = requireAdmin(req);
      if (denied) return denied;
    }
    return await handler(req, ctx);
  } catch (e) {
    console.error('[api]', req.method, req.nextUrl.pathname, e);
    return json({ error: '服务器错误' }, 500);
  }
}

export async function GET(req: NextRequest, ctx: Ctx) {
  return dispatch(req, ctx, handleGet, false);
}

export async function POST(req: NextRequest, ctx: Ctx) {
  return dispatch(req, ctx, handlePost, true);
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  return dispatch(req, ctx, handlePatch, true);
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  return dispatch(req, ctx, handleDelete, true);
}
