/// <reference types="bun-types" />
import { describe, expect, test} from 'bun:test';
import { parseContent, parseLine, plainLength} from '../src/lib/text-parser';

describe('parseLine 标记解析', () => {
test('【高亮】', () => {
expect(parseLine('慢慢走，【欣赏啊】。')).toEqual([
{ text: '慢慢走，', style: 'normal'},
{ text: '欣赏啊', style: 'highlight'},
{ text: '。', style: 'normal'},
]);
});

test('~~下划线~~', () => {
expect(parseLine('愿你~~少吃多睡~~，多健身')).toEqual([
{ text: '愿你', style: 'normal'},
{ text: '少吃多睡', style: 'underline'},
{ text: '，多健身', style: 'normal'},
]);
});

test('高亮与下划线混排', () => {
expect(parseLine('【顶级的清醒】，是~~低配物质~~')).toEqual([
{ text: '顶级的清醒', style: 'highlight'},
{ text: '，是', style: 'normal'},
{ text: '低配物质', style: 'underline'},
]);
});

test('无标记纯文本', () => {
expect(parseLine('山高路远')).toEqual([{ text: '山高路远', style: 'normal'}]);
});

test('空高亮不产生 segment', () => {
expect(parseLine('')).toEqual([]);
});
});

describe('parseContent 空行分段', () => {
test('空行分段', () => {
const paras = parseContent('第一段。\n\n第二段。');
expect(paras).toHaveLength(2);
expect(paras[0]).toEqual([{ text: '第一段。', style: 'normal'}]);
expect(paras[1]).toEqual([{ text: '第二段。', style: 'normal'}]);
});

test('单换行同样分段', () => {
expect(parseContent('一行\n二行')).toHaveLength(2);
});

test('首尾空行保留为空段（作者刻意的呼吸空隙）', () => {
const paras = parseContent('\n正文\n');
expect(paras).toHaveLength(3);
expect(paras[0]).toEqual([]);
expect(paras[2]).toEqual([]);
});
});

describe('plainLength', () => {
test('去除标记符后计数', () => {
expect(plainLength('【慢慢走】，~~欣赏啊~~')).toBe('慢慢走，欣赏啊'.length);
});
test('纯标记长度为 0', () => {
expect(plainLength('')).toBe(0);
expect(plainLength('\n\n')).toBe(0);
});
});
