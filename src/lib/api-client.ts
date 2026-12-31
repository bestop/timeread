// 管理口令与写接口请求封装
// 写接口（POST/PATCH/DELETE）需 Authorization: Bearer <管理口令>；GET 公开，不走此处。
// 口令只存本机 localStorage，首次写操作遇 401 时提示输入一次并自动重试。
const TOKEN_KEY = 'timeread_admin_token';

export function getAdminToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_KEY, token.trim());
    window.dispatchEvent(new Event('timeread-admin-token'));
  } catch {
    // localStorage 不可用（隐私模式等）时静默失败，下次写操作会再次提示
  }
}

export function clearAdminToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event('timeread-admin-token'));
  } catch {
    // 同上，忽略
  }
}

function withAuth(init: RequestInit, token: string | null): RequestInit {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return { ...init, headers };
}

/**
 * 带管理口令的 fetch：自动附 Authorization 头；
 * 收到 401 时提示输入口令，保存后自动重试原请求一次；
 * 用户取消/输入为空则原样返回 401 响应（body 未读，调用方可解析 error 文案）。
 */
export async function adminFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, withAuth(init, getAdminToken()));
  if (res.status !== 401) return res;

  const input = window.prompt('请输入管理口令（只需输入一次，本机记住）');
  const token = input?.trim();
  if (!token) return res;

  setAdminToken(token);
  return fetch(url, withAuth(init, token));
}

/** 从错误响应中提取服务端 error 文案（含 401/429/503），解析失败用兜底文案 */
export async function apiErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.clone().json()) as { error?: unknown };
    if (typeof data?.error === 'string' && data.error) return data.error;
  } catch {
    // 非 JSON 响应，走兜底文案
  }
  return fallback;
}
