/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test';
import { isAllowedDailyDate, isValidDateStr, shiftDate, todayStr } from '../src/lib/date-utils';

describe('isValidDateStr（真实日历校验）', () => {
  test('合法日期', () => {
    expect(isValidDateStr('2026-12-31')).toBe(true);
    expect(isValidDateStr('2024-02-29')).toBe(true); // 闰年 2 月 29 日
    expect(isValidDateStr('2020-01-01')).toBe(true);
  });

  test('不存在的日历日期非法', () => {
    expect(isValidDateStr('2026-02-29')).toBe(false); // 非闰年
    expect(isValidDateStr('9999-99-99')).toBe(false);
    expect(isValidDateStr('2026-13-01')).toBe(false);
    expect(isValidDateStr('2026-04-31')).toBe(false); // 4 月只有 30 天
    expect(isValidDateStr('2026-00-10')).toBe(false);
    expect(isValidDateStr('2026-01-00')).toBe(false);
  });

  test('格式错误非法', () => {
    expect(isValidDateStr('2026/01/01')).toBe(false);
    expect(isValidDateStr('2026-1-1')).toBe(false);
    expect(isValidDateStr('20260101')).toBe(false);
    expect(isValidDateStr('')).toBe(false);
    expect(isValidDateStr('abc')).toBe(false);
    expect(isValidDateStr(' 2026-01-01')).toBe(false);
  });
});

describe('isAllowedDailyDate（范围 2020-01-01 .. 今天）', () => {
  test('今天与下限边界允许', () => {
    expect(isAllowedDailyDate(todayStr())).toBe(true);
    expect(isAllowedDailyDate('2020-01-01')).toBe(true);
  });

  test('未来日期不允许', () => {
    expect(isAllowedDailyDate(shiftDate(todayStr(), 1))).toBe(false);
    expect(isAllowedDailyDate('9999-12-31')).toBe(false);
  });

  test('2020-01-01 之前不允许', () => {
    expect(isAllowedDailyDate('2019-12-31')).toBe(false);
    expect(isAllowedDailyDate('0001-01-01')).toBe(false);
  });
});
