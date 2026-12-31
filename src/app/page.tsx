'use client';

// 每日日签 · 主页面（单页四区：今日日签 / 背景库 / 文字库 / 往期回顾）
// 风格：高级 · 优雅 · 克制 · 诗意 —— 纸墨色系、衬线排版、发丝线分隔、竖排标注
// 服务端状态统一用 TanStack Query 管理
import { useEffect, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import { toast } from 'sonner';
import { TodayTab } from '@/components/daily/TodayTab';
import { Skeleton } from '@/components/ui/skeleton';
import { friendlyDate } from '@/lib/date-utils';
import { sealCharForDate } from '@/lib/seal';
import { getAdminToken, setAdminToken, clearAdminToken } from '@/lib/api-client';

// 非首屏 Tab 懒加载：切过去时才拉 chunk，首屏只带 TodayTab
function TabLoading() {
  return (
    <div className="space-y-6" aria-label="加载中">
      <Skeleton className="h-8 w-40 rounded-none" />
      <Skeleton className="h-64 w-full rounded-none" />
    </div>
  );
}
const BackgroundsTab = dynamic(
  () => import('@/components/daily/BackgroundsTab').then((m) => m.BackgroundsTab),
  { loading: TabLoading },
);
const QuotesTab = dynamic(
  () => import('@/components/daily/QuotesTab').then((m) => m.QuotesTab),
  { loading: TabLoading },
);
const HistoryTab = dynamic(
  () => import('@/components/daily/HistoryTab').then((m) => m.HistoryTab),
  { loading: TabLoading },
);

type TabKey = 'today' | 'backgrounds' | 'quotes' | 'history';

const TABS: { key: TabKey; label: string; en: string; num: string }[] = [
  { key: 'today', label: '今日日签', en: 'Today', num: '壹' },
  { key: 'backgrounds', label: '背景库', en: 'Backgrounds', num: '贰' },
  { key: 'quotes', label: '文字库', en: 'Words', num: '叁' },
  { key: 'history', label: '往期回顾', en: 'Archive', num: '肆' },
];

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`请求失败 ${res.status}`);
  return res.json() as Promise<T>;
}

function todayCN() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function Shell() {
  const [tab, setTab] = useState<TabKey>('today');
  const queryClient = useQueryClient();
  // 素材计数取自 /api/daily（与 TodayTab 共用 ['daily'] key 去重），
  // 不再为两个数字拉全量列表；各 Tab mutation 后 invalidate ['daily'] 即刷新计数
  const { data: dailyData } = useQuery({
    queryKey: ['daily'],
    queryFn: () =>
      fetchJson<{ quoteCount?: number; backgroundCount?: number }>('/api/daily'),
  });
  // 口令存否是外部状态（localStorage）：useSyncExternalStore 读取，
  // 同页 set/clear 经自定义事件通知、跨标签页经 storage 事件通知
  const hasAdminToken = useSyncExternalStore(
    (onChange) => {
      window.addEventListener('storage', onChange);
      window.addEventListener('timeread-admin-token', onChange);
      return () => {
        window.removeEventListener('storage', onChange);
        window.removeEventListener('timeread-admin-token', onChange);
      };
    },
    () => !!getAdminToken(),
    () => false,
  );

  const toggleAdmin = () => {
    // 以 localStorage 现值为准（口令也可能刚在某次写操作时经 prompt 存入）
    if (getAdminToken()) {
      const input = window.prompt('管理口令已保存到本机。\n输入新口令可更换；留空并点确定则清除；点取消则不变。');
      if (input === null) return;
      const token = input.trim();
      if (!token) {
        clearAdminToken();
        toast.success('已清除本机管理口令');
        return;
      }
      setAdminToken(token);
      toast.success('管理口令已更换');
      return;
    }
    const input = window.prompt('请输入管理口令（只需输入一次，本机记住）');
    const token = input?.trim();
    if (!token) return;
    setAdminToken(token);
    toast.success('管理口令已保存到本机');
  };
  const [today, setToday] = useState(todayCN);

  // 跨零点自愈：页面长驻时每分钟核对一次日期，翻日后刷新头部日期并失效日签/往期缓存
  useEffect(() => {
    const timer = setInterval(() => {
      const d = todayCN();
      if (d !== today) {
        setToday(d);
        queryClient.invalidateQueries({ queryKey: ['daily'] });
        queryClient.invalidateQueries({ queryKey: ['history'] });
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [today, queryClient]);

  return (
    <div id="root-shell" className="flex min-h-screen flex-col">
      {/* 头部：细线之下是导航，之上是品牌与日期 */}
      <header className="sticky top-0 z-40 border-b border-[var(--hairline)] bg-[var(--paper)]/88 backdrop-blur-md animate-in fade-in slide-in-from-top-1 duration-700">
        <div className="mx-auto flex max-w-5xl items-end justify-between gap-4 px-5 pb-3 pt-4 sm:px-8 sm:pt-6">
          <div className="flex items-baseline gap-2.5 sm:gap-3">
            <span className="font-serif-sc text-[21px] font-semibold tracking-[0.08em] text-[var(--ink)] sm:text-[22px]">
              时光贴
            </span>
            {/* 印章：朱色钤印，篆书字随日期轮换（崇羲篆體），落款般收住品牌名 */}
            <span
              aria-hidden
              title={`今日印章 · ${sealCharForDate(today)}`}
              className="font-zhuan flex h-[20px] w-[20px] shrink-0 -translate-y-[3px] items-center justify-center rounded-[2px] bg-[#a8503a] text-[13px] leading-none text-[#f8f1e8] shadow-[0_1px_2px_rgba(30,28,25,0.16)] sm:h-[22px] sm:w-[22px] sm:text-[14px]"
            >
              {sealCharForDate(today)}
            </span>
            <span className="eyebrow !text-[9px] sm:!text-[10px]">TimeTap</span>
            <span className="hidden h-3.5 w-px bg-[var(--hairline)] sm:block" aria-hidden />
            <span className="hidden text-xs tracking-[0.42em] text-[var(--ink-soft)] sm:block">
              每日日签
            </span>
          </div>
          <p className="text-right font-serif-sc text-[11px] leading-relaxed text-[var(--ink-soft)] sm:text-[13px]">
            {friendlyDate(today)}
          </p>
        </div>
        {/* 标签导航 */}
        <nav aria-label="主导航" className="mx-auto max-w-5xl px-5 sm:px-8">
          <div role="tablist" aria-label="内容分区" className="no-scrollbar flex gap-5 overflow-x-auto sm:gap-9">
            {TABS.map((t) => {
              const activeTab = tab === t.key;
              return (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={activeTab}
                  onClick={() => setTab(t.key)}
                  className={`relative shrink-0 rounded-[2px] pb-3 pt-1.5 text-[13px] transition-colors duration-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ink)]/60 sm:text-sm ${
                    activeTab ? 'text-[var(--ink)]' : 'text-[var(--ink-faint)] hover:text-[var(--ink-soft)]'
                  }`}
                >
                  <span className="flex items-baseline gap-1.5">
                    <span
                      className={`text-[9px] transition-colors duration-300 sm:text-[10px] ${
                        activeTab ? 'text-[var(--accent)]' : 'text-[var(--ink-faint)]/60'
                      }`}
                      aria-hidden
                    >
                      {t.num}
                    </span>
                    <span className="font-serif-sc tracking-[0.1em] sm:tracking-[0.18em]">{t.label}</span>
                  </span>
                  <span
                    className={`nav-underline absolute inset-x-0 bottom-0 h-px bg-[var(--ink)] ${
                      activeTab ? 'active' : ''
                    }`}
                    aria-hidden
                  />
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* 主体 */}
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-8 sm:px-8 sm:py-14">
        <div key={tab} className="animate-in fade-in slide-in-from-bottom-3 duration-500">
          {tab === 'today' && (
            <TodayTab
              bgCount={dailyData?.backgroundCount ?? 0}
              quoteCount={dailyData?.quoteCount ?? 0}
            />
          )}
          {tab === 'backgrounds' && <BackgroundsTab />}
          {tab === 'quotes' && <QuotesTab />}
          {tab === 'history' && <HistoryTab />}
        </div>
      </main>

      {/* 页脚：留白居中，一句收束 */}
      <footer className="mt-auto border-t border-[var(--hairline)] bg-[var(--paper-deep)]/50 pb-[calc(env(safe-area-inset-bottom)+18px)] pt-7">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-1.5 px-5 text-center sm:px-8">
          {/* 饰点：一枚小小的菱形墨点，如卷尾钤印 */}
          <span aria-hidden className="mb-1.5 block h-[4px] w-[4px] rotate-45 bg-[var(--accent)]/70" />
          <p className="font-serif-sc text-[13px] tracking-[0.32em] text-[var(--ink-soft)]">
            日日是好日
          </p>
          <p className="eyebrow">TimeTap · A Daily Card of Words &amp; Scenes</p>
          <button
            type="button"
            onClick={toggleAdmin}
            aria-label={hasAdminToken ? '管理口令已保存，点击更换或清除' : '输入管理口令'}
            title={hasAdminToken ? '管理口令已保存到本机，点击更换或清除' : '输入管理口令后可增删素材'}
            className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-[2px] px-2 text-[11px] tracking-[0.28em] text-[var(--ink-faint)] transition-colors duration-300 hover:text-[var(--ink-soft)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ink)]/60"
          >
            {hasAdminToken ? (
              <LockOpen className="h-3 w-3" strokeWidth={1.6} aria-hidden />
            ) : (
              <Lock className="h-3 w-3" strokeWidth={1.6} aria-hidden />
            )}
            管理
          </button>
        </div>
      </footer>
    </div>
  );
}

export default function Home() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <Shell />
    </QueryClientProvider>
  );
}
