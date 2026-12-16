import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const page=readFileSync(new URL('../web/main.jsx',import.meta.url),'utf8');
const style=readFileSync(new URL('../web/style.css',import.meta.url),'utf8');
test('dashboard and sidebar navigate to both operation workspaces',()=>{
  for(const part of ["id:'stock'","id:'transfer'","onNavigate('stock')","onNavigate('transfer')","page==='stock'","page==='transfer'"])assert.ok(page.includes(part),part);
});
test('each non-dashboard workspace offers return to dashboard',()=>{
  assert.match(page,/page!=='dashboard'&&<button[^>]*className="back-dashboard"/);
});
test('staff list filters columns by selected column, not a text-only input',()=>{
  assert.match(page,/const visiblePeople=useMemo\(\(\)=>people.filter\(p=>!query\|\|p.column===query\)/);
  assert.match(page,/aria-label="スタッフ別で列を絞る"/);
  assert.match(page,/全スタッフの列を表示/);
});
test('native selects cover entire picker including icon area',()=>{
  assert.match(style,/\.category-select select,\.person-picker-control select,\.matrix-column-picker select,\.operation-select select\{appearance:none!important;position:absolute;inset:0;width:100%;height:100%/);
});
test('numeric workflows use dedicated stock endpoint and allocation endpoint',()=>{
  assert.match(page,/request\('\/api\/stock'/);
  assert.match(page,/request\('\/api\/allocation'/);
});
