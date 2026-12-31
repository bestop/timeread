'use client';

// 文字素材库：新增文案（带标记语法 + 实时预览）、列表管理、编辑、删除、选为今日
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Trash2, Loader2, SquarePen, CalendarCheck, Check } from 'lucide-react';
import { toast } from 'sonner';
import { FormattedQuote } from './FormattedQuote';
import { plainLength } from '@/lib/text-parser';
import { SEASON_OPTIONS, SEASON_LABELS, currentSeason, type Season } from '@/lib/season';
import { adminFetch, apiErrorMessage } from '@/lib/api-client';

interface QuoteItem {
  id: string;
  content: string;
  footnote: string | null;
  season: Season | null;
  createdAt: string;
}

interface DailyInfoLite {
  date: string;
  backgroundId: string | null;
  quoteId: string | null;
  quoteCount?: number;
  backgroundCount?: number;
  [key: string]: unknown;
}

/** 季节选择：不限 / 春夏秋冬（radiogroup 语义，键盘可达） */
function SeasonPicker({ value, onChange }: { value: '' | Season; onChange: (v: '' | Season) => void }) {
  return (
    <div role="radiogroup" aria-label="季节标注" className="flex flex-wrap gap-1.5">
      {SEASON_OPTIONS.map((opt) => {
        const checked = value === opt.value;
        return (
          <button
            key={opt.value || 'any'}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => onChange(opt.value)}
            className={`h-8 min-w-[3.25rem] rounded-[2px] border px-3 text-xs tracking-[0.2em] transition-all duration-300 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ink)]/60 ${
              checked
                ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                : 'border-[var(--hairline)] text-[var(--ink-soft)] hover:border-[var(--ink-faint)] hover:bg-white/50'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function QuotesTab() {
  const queryClient = useQueryClient();
  const [content, setContent] = useState('');
  const [footnote, setFootnote] = useState('');
  const [season, setSeason] = useState<'' | Season>('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  // 编辑态：正在修润的文案与表单字段
  const [editing, setEditing] = useState<QuoteItem | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editFootnote, setEditFootnote] = useState('');
  const [editSeason, setEditSeason] = useState<'' | Season>('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['quotes'],
    queryFn: async () => {
      const res = await fetch('/api/quotes', { cache: 'no-store' });
      if (!res.ok) throw new Error('加载失败');
      return res.json() as Promise<{ items: QuoteItem[] }>;
    },
  });
  const items = data?.items ?? null;

  // 当日日签信息：用于「今日在用」标记
  const { data: daily } = useQuery({
    queryKey: ['daily'],
    queryFn: async () => {
      const res = await fetch('/api/daily', { cache: 'no-store' });
      if (!res.ok) throw new Error('加载失败');
      return res.json() as Promise<DailyInfoLite>;
    },
  });

  // 今日之文自动置顶：置顶项排首位，其余保持服务端顺序（创建时间倒序）；
  // daily 变化（选为今日 / 再取一签 / 失效刷新）时即时重排
  const sortedItems = useMemo(() => {
    if (!items) return items;
    const pinnedId = daily?.quoteId;
    if (!pinnedId || !items.some((it) => it.id === pinnedId)) return items;
    return [items.find((it) => it.id === pinnedId)!, ...items.filter((it) => it.id !== pinnedId)];
  }, [items, daily]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['quotes'] });
    queryClient.invalidateQueries({ queryKey: ['daily'] });
  };

  const createQuote = useMutation({
    mutationFn: async () => {
      const res = await adminFetch('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, footnote, season: season || null }),
      });
      const resData = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(resData.error || '保存失败');
      return resData;
    },
    onSuccess: () => {
      toast.success('文字已收入库中');
      setContent('');
      setFootnote('');
      setSeason('');
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : '保存失败'),
  });

  const removeQuote = useMutation({
    mutationFn: async (id: string) => {
      const res = await adminFetch(`/api/quotes/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await apiErrorMessage(res, '删除失败'));
    },
    onSuccess: () => {
      toast.success('文字已删除');
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : '删除失败'),
  });

  // 编辑保存：正文与英文注脚；若今日日签正用此文案，服务端会自动重合成
  const updateQuote = useMutation({
    mutationFn: async () => {
      if (!editing) throw new Error('未选中文案');
      const res = await adminFetch(`/api/quotes/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: editContent, footnote: editFootnote, season: editSeason || null }),
      });
      const resData = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(resData.error || '保存失败');
      return resData;
    },
    onSuccess: () => {
      toast.success('文字已更新');
      setEditing(null);
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : '保存失败'),
  });

  // 选为今日：指定该文案作为今日日签文字（当日有效，换一换恢复随机）
  const pinQuote = useMutation({
    mutationFn: async (id: string) => {
      const res = await adminFetch('/api/daily/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'quote', id }),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, '设置失败'));
      return res.json() as Promise<DailyInfoLite>;
    },
    onSuccess: (data) => {
      // 合并写入保留素材计数，并失效 ['daily'] 让计数与今日信息重新对齐
      queryClient.setQueryData<DailyInfoLite>(['daily'], (old) =>
        old
          ? {
              ...old,
              ...data,
              quoteCount: data.quoteCount ?? old.quoteCount,
              backgroundCount: data.backgroundCount ?? old.backgroundCount,
            }
          : data,
      );
      queryClient.invalidateQueries({ queryKey: ['daily'] });
      toast.success('已选为今日之文');
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : '设置失败，请重试'),
  });

  const openEdit = (it: QuoteItem) => {
    setEditing(it);
    setEditContent(it.content);
    setEditFootnote(it.footnote ?? '');
    setEditSeason(it.season ?? '');
  };

  const plen = plainLength(content);
  const editPlen = plainLength(editContent);
  // 当前季节：用于列表中「当季」标记（仅影响展示，不影响服务端抽签）
  const nowSeason = currentSeason();

  return (
    <div>
      <p className="eyebrow">Words · 文字库</p>
      <h2 className="font-serif-sc mt-2 text-2xl font-semibold tracking-wide text-[var(--ink)]">
        一字一心
      </h2>
      <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-faint)]">
        写下的每一段话，都会在某天与一张图相遇。
      </p>

      <div className="mt-6 grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-14">
        {/* 新增表单 */}
        <div>
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="quote-content" className="text-xs tracking-[0.2em] text-[var(--ink-soft)]">
                正文
              </Label>
              <Textarea
                id="quote-content"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={7}
                placeholder={'把想说的话写在这里，空行分段。\n用【文字】做高亮块，用~~文字~~做下划线。'}
                className="rounded-[2px] border-[var(--hairline)] bg-white/50 font-serif-sc text-[16px] leading-relaxed text-[#33302a] focus-visible:ring-[var(--ink-faint)]/40 sm:text-[15px]"
              />
              <p
                className={`text-right text-xs ${
                  plen > 500 ? 'text-[#a8503a]' : 'text-[var(--ink-faint)]'
                }`}
              >
                {plen} / 500 字
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="quote-footnote" className="text-xs tracking-[0.2em] text-[var(--ink-soft)]">
                英文注脚 · 卡片底部手写体（可选）
              </Label>
              <Input
                id="quote-footnote"
                value={footnote}
                onChange={(e) => setFootnote(e.target.value)}
                placeholder="Do not go gentle into that good night."
                className="rounded-[2px] border-[var(--hairline)] bg-white/50 text-[16px] focus-visible:ring-[var(--ink-faint)]/40 sm:text-sm"
              />
              {footnote.length > 0 && (
                <p
                  className={`text-right text-xs ${
                    footnote.length > 160 ? 'text-[#a8503a]' : 'text-[var(--ink-faint)]'
                  }`}
                >
                  {footnote.length} / 160
                </p>
              )}
            </div>
            <div className="space-y-2">
              <p className="text-xs tracking-[0.2em] text-[var(--ink-soft)]">季节标注 · 当季优先抽到（可选）</p>
              <SeasonPicker value={season} onChange={setSeason} />
            </div>
            <button
              onClick={() => createQuote.mutate()}
              disabled={createQuote.isPending || !content.trim() || plen > 500}
              aria-disabled={createQuote.isPending || !content.trim() || plen > 500}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[2px] bg-[var(--ink)] text-sm tracking-[0.18em] text-[var(--paper)] transition-all duration-300 hover:bg-[#3a362f] active:scale-[0.98] disabled:opacity-40 disabled:hover:bg-[var(--ink)] disabled:active:scale-100"
            >
              {createQuote.isPending ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.6} /> : null}
              存入文字库
            </button>
            <p className="border-l-2 border-[var(--hairline)] pl-3.5 text-xs leading-[1.9] text-[var(--ink-faint)]">
              【文字】呈色块高亮，~~文字~~呈下划线；空行分段，卡片自动排版，
              字多时自动缩小字号以合于版心。标注季节的文案，在当季更常与图相遇。
            </p>
          </div>
        </div>

        {/* 列表：发丝线分隔的编辑部条目 */}
        <div className="min-w-0">
          <div className="flex items-baseline justify-between border-b border-[var(--hairline)] pb-3">
            <span className="font-serif-sc text-sm tracking-[0.3em] text-[var(--ink-soft)]">已收文字</span>
            <span className="text-xs text-[var(--ink-faint)]">
              {items ? `${items.length} 条` : ''}
            </span>
          </div>
          {isError && items === null ? (
            <div className="mt-5 border border-dashed border-[var(--hairline)] bg-white/30 px-8 py-14 text-center">
              <p className="font-serif-sc text-[15px] tracking-[0.2em] text-[var(--ink-soft)]">
                文字库未能取到
              </p>
              <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--ink-faint)]">
                许是网络一时不通，稍候再试。
              </p>
              <button
                onClick={() => refetch()}
                className="mx-auto mt-6 flex h-9 items-center rounded-[2px] border border-[var(--hairline)] px-5 text-[13px] tracking-[0.2em] text-[var(--ink)] transition-all duration-300 hover:border-[var(--ink-faint)] hover:bg-white/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ink)]/60 active:scale-[0.98]"
              >
                重试
              </button>
            </div>
          ) : isLoading || items === null ? (
            <div className="mt-5 space-y-6">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full rounded-none" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="mt-12 text-center font-serif-sc text-sm tracking-[0.2em] text-[var(--ink-faint)]">
              文字库还空着，等第一句话。
            </p>
          ) : (
            <div className="pretty-scroll max-h-[620px] overflow-y-auto pr-1.5">
              {(sortedItems ?? []).map((it, idx) => (
                <div
                  key={it.id}
                  className={`group py-5 ${idx > 0 ? 'border-t border-[var(--hairline-soft)]' : ''}`}
                >
                  <FormattedQuote
                    content={it.content}
                    className="font-serif-sc text-[14.5px] leading-relaxed text-[#33302a]"
                  />
                  {it.footnote && (
                    <p className="mt-2.5 text-xs italic leading-relaxed text-[var(--ink-faint)]">
                      &ldquo;{it.footnote}&rdquo;
                    </p>
                  )}
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] tracking-[0.12em] text-[var(--ink-faint)]/80">
                        {new Date(it.createdAt).toLocaleDateString('zh-CN')}
                      </span>
                      {it.season && (
                        <span
                          className={`inline-flex items-center rounded-[2px] border px-1.5 py-px text-[10px] tracking-[0.2em] ${
                            it.season === nowSeason
                              ? 'border-[var(--accent)]/40 bg-[var(--accent)]/[0.07] text-[var(--accent)]'
                              : 'border-[var(--hairline)] text-[var(--ink-soft)]'
                          }`}
                          title={it.season === nowSeason ? '正当季：今日抽签优先' : '应季时优先抽到'}
                        >
                          {it.season === nowSeason ? '当季 · ' : ''}
                          {SEASON_LABELS[it.season]}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 sm:gap-1">
                      {daily?.quoteId === it.id ? (
                        <span
                          className="inline-flex items-center gap-1.5 px-1.5 text-[11px] tracking-[0.16em] text-[var(--accent)]"
                          title="今日之文，已自动置顶"
                        >
                          <Check className="h-3 w-3" strokeWidth={2.4} />
                          今日在用
                        </span>
                      ) : (
                        <button
                          onClick={() => pinQuote.mutate(it.id)}
                          disabled={pinQuote.isPending}
                          aria-label="选为今日日签文字"
                          className="inline-flex h-8 items-center gap-1.5 rounded-[2px] px-2 text-[11px] tracking-[0.16em] text-[var(--ink-faint)] transition-all duration-300 hover:bg-white/60 hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ink)]/60 active:scale-[0.97] disabled:opacity-40"
                        >
                          <CalendarCheck className="h-3.5 w-3.5" strokeWidth={1.6} />
                          选为今日
                        </button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="编辑文案"
                        className="h-8 w-8 text-[var(--ink-faint)]/70 opacity-70 transition-opacity hover:bg-white/60 hover:text-[var(--ink)] focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                        onClick={() => openEdit(it)}
                      >
                        <SquarePen className="h-3.5 w-3.5" strokeWidth={1.6} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="删除文案"
                        className="h-8 w-8 text-[var(--ink-faint)]/70 opacity-70 transition-opacity hover:bg-[#f3e9e4] hover:text-[#a8503a] focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                        onClick={() => setDeleteId(it.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <AlertDialog open={!!deleteId} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent className="border-[var(--hairline)] bg-[var(--paper)] rounded-[2px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-serif-sc tracking-wide">删去这段文字？</AlertDialogTitle>
            <AlertDialogDescription>
              删后不可恢复。若今日日签正在用它，会自动另择一文。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-[2px]">留下</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-[2px] bg-[#a8503a] text-white hover:bg-[#8f4330]"
              onClick={() => {
                if (deleteId) removeQuote.mutate(deleteId);
                setDeleteId(null);
              }}
            >
              删去
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 编辑弹窗：修润正文与英文注脚 */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-[calc(100vw-2rem)] gap-5 rounded-[2px] border-[var(--hairline)] bg-[var(--paper)] p-6 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-serif-sc tracking-wide">修润这段文字</DialogTitle>
            <DialogDescription className="sr-only">编辑正文与英文注脚，保存后立即生效</DialogDescription>
          </DialogHeader>
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="edit-quote-content" className="text-xs tracking-[0.2em] text-[var(--ink-soft)]">
                正文
              </Label>
              <Textarea
                id="edit-quote-content"
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                rows={6}
                placeholder={'把想说的话写在这里，空行分段。\n用【文字】做高亮块，用~~文字~~做下划线。'}
                className="rounded-[2px] border-[var(--hairline)] bg-white/50 font-serif-sc text-[16px] leading-relaxed text-[#33302a] focus-visible:ring-[var(--ink-faint)]/40 sm:text-[15px]"
              />
              <p
                className={`text-right text-xs ${
                  editPlen > 500 ? 'text-[#a8503a]' : 'text-[var(--ink-faint)]'
                }`}
              >
                {editPlen} / 500 字
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-quote-footnote" className="text-xs tracking-[0.2em] text-[var(--ink-soft)]">
                英文注脚 · 卡片底部手写体（可选）
              </Label>
              <Input
                id="edit-quote-footnote"
                value={editFootnote}
                onChange={(e) => setEditFootnote(e.target.value)}
                placeholder="Do not go gentle into that good night."
                className="rounded-[2px] border-[var(--hairline)] bg-white/50 text-[16px] focus-visible:ring-[var(--ink-faint)]/40 sm:text-sm"
              />
              {editFootnote.length > 0 && (
                <p
                  className={`text-right text-xs ${
                    editFootnote.length > 160 ? 'text-[#a8503a]' : 'text-[var(--ink-faint)]'
                  }`}
                >
                  {editFootnote.length} / 160
                </p>
              )}
            </div>
            <div className="space-y-2">
              <p className="text-xs tracking-[0.2em] text-[var(--ink-soft)]">季节标注 · 当季优先抽到（可选）</p>
              <SeasonPicker value={editSeason} onChange={setEditSeason} />
            </div>
            <button
              onClick={() => updateQuote.mutate()}
              disabled={updateQuote.isPending || !editContent.trim() || editPlen > 500 || editFootnote.length > 160}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[2px] bg-[var(--ink)] text-sm tracking-[0.18em] text-[var(--paper)] transition-all duration-300 hover:bg-[#3a362f] active:scale-[0.98] disabled:opacity-40 disabled:hover:bg-[var(--ink)] disabled:active:scale-100"
            >
              {updateQuote.isPending ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.6} /> : null}
              保存修改
            </button>
            <p className="border-l-2 border-[var(--hairline)] pl-3.5 text-xs leading-[1.9] text-[var(--ink-faint)]">
              保存后，若今日日签正在使用这段文字，会即刻换上新的模样。
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
