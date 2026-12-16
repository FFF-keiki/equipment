import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../web/main.jsx', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');

test('機材一覧では機材名の下に備考と購入日を表示する', () => {
  assert.match(source, /className="asset-cell-meta"/);
  assert.match(source, /className="asset-meta-note" title=\{r\.note\|\|'備考なし'\}>備考：\{r\.note\|\|'なし'\}<\/small>/);
  assert.match(source, /className="asset-meta-purchase">購入日：\{r\.purchasedAt\|\|'未登録'\}<\/small>/);
  assert.doesNotMatch(source, /<small>\{r\.model\|\|'型番未登録'\}<\/small>/);
});

test('備考と購入日は専用スタイルで文字色を濃くし長文を省略する', () => {
  assert.match(styles, /\.asset-cell \.asset-cell-meta \.asset-meta-note\{color:#475569/);
  assert.match(styles, /\.asset-cell \.asset-cell-meta \.asset-meta-purchase\{color:#526177/);
  assert.match(styles, /\.asset-cell \.asset-cell-meta small\{[^}]*text-overflow:ellipsis/);
});
