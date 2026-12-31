/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test';
import { pickIndex } from '../src/lib/pick';

describe('pickIndex(rnd, len) 边界', () => {
  test('rnd = 0 → 0', () => {
    expect(pickIndex(0, 5)).toBe(0);
    expect(pickIndex(0, 1)).toBe(0);
  });

  test('rnd 接近 1 → len - 1', () => {
    expect(pickIndex(0.999999, 5)).toBe(4);
    expect(pickIndex(0.999999, 76)).toBe(75);
    expect(pickIndex(0.999999, 1)).toBe(0);
  });

  test('中点落在中间', () => {
    expect(pickIndex(0.5, 4)).toBe(2);
  });

  test('结果恒在 [0, len) 内', () => {
    for (const len of [1, 2, 5, 13, 76, 10007, 20000]) {
      for (let i = 0; i <= 100; i++) {
        const idx = pickIndex(i / 101, len);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(len);
        expect(Number.isInteger(idx)).toBe(true);
      }
    }
  });
});
