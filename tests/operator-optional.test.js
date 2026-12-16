import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../web/main.jsx', import.meta.url), 'utf8');
const body = (start,end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end,a);
  assert.ok(a>=0 && b>a, `source markers: ${start} -> ${end}`);
  return source.slice(a,b);
};

test('備品編集では操作する人の選択を求めない',()=>{
  const save=body('const saveItem=async', 'const createItem=async');
  assert.doesNotMatch(save,/ensureOperator\(/);
  assert.match(save,/for\(const column of changes\)await doEdit/);
});

test('機材の新規登録では操作する人の選択を求めない',()=>{
  const create=body('const createItem=async', 'const switchPage=');
  assert.doesNotMatch(create,/ensureOperator\(/);
  assert.match(create,/api\/create/);
});

test('操作する人が未指定の場合も履歴に記録できる',()=>{
  const edit=body('const doEdit=async', 'const changeAllocation=async');
  const create=body('const createItem=async', 'const switchPage=');
  assert.match(edit,/actor:currentOperator\?\.name\|\|'未指定'/);
  assert.match(create,/actor:currentOperator\?\.name\|\|'未指定'/);
});

test('個人への貸出・返却は従来通り操作する人の選択を要求する',()=>{
  const allocate=body('const changeAllocation=async', 'const saveItem=async');
  assert.match(allocate,/ensureOperator\(\)/);
});
