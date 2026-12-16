import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../web/main.jsx', import.meta.url), 'utf8');
test('機材一覧のサブ表示に備考を使用する', () => {
  assert.match(source, /<small title=\{r\.note\|\|'備考なし'\}>\{r\.note\|\|'備考なし'\}<\/small>/);
  assert.doesNotMatch(source, /<small>\{r\.model\|\|'型番未登録'\}<\/small>/);
});
