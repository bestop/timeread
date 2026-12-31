/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test';
import { parseSeason, seasonOfDate, seasonOfMonth } from '../src/lib/season';

describe('seasonOfMonth 四季边界（3–5 春 / 6–8 夏 / 9–11 秋 / 12–2 冬）', () => {
  test('春季', () => {
    expect(seasonOfMonth(3)).toBe('spring');
    expect(seasonOfMonth(5)).toBe('spring');
  });
  test('夏季', () => {
    expect(seasonOfMonth(6)).toBe('summer');
    expect(seasonOfMonth(8)).toBe('summer');
  });
  test('秋季', () => {
    expect(seasonOfMonth(9)).toBe('autumn');
    expect(seasonOfMonth(11)).toBe('autumn');
  });
  test('冬季（跨年）', () => {
    expect(seasonOfMonth(12)).toBe('winter');
    expect(seasonOfMonth(1)).toBe('winter');
    expect(seasonOfMonth(2)).toBe('winter');
  });
});

describe('seasonOfDate', () => {
  test('按月份取季节', () => {
    expect(seasonOfDate('2026-04-15')).toBe('spring');
    expect(seasonOfDate('2026-12-31')).toBe('winter');
  });
});

describe('parseSeason 白名单', () => {
  test('合法季节原样返回', () => {
    expect(parseSeason('spring')).toBe('spring');
    expect(parseSeason('summer')).toBe('summer');
    expect(parseSeason('autumn')).toBe('autumn');
    expect(parseSeason('winter')).toBe('winter');
  });
  test('非法/空值一律 null（不限季）', () => {
    expect(parseSeason('Spring')).toBeNull();
    expect(parseSeason('')).toBeNull();
    expect(parseSeason(null)).toBeNull();
    expect(parseSeason(undefined)).toBeNull();
    expect(parseSeason(3)).toBeNull();
    expect(parseSeason({})).toBeNull();
  });
});
