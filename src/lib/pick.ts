// 确定性抽签索引（纯函数，供单测）：rnd ∈ [0,1) → [0,len) 均匀索引
export function pickIndex(rnd: number, len: number): number {
  if (len <= 0) return 0;
  const i = Math.floor(rnd * len);
  // 防御 rnd 恰为 1 或异常值时越界
  return i < 0 ? 0 : i >= len ? len - 1 : i;
}
