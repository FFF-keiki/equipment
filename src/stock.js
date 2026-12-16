// Pure validation for procurement and disposal of unassigned warehouse inventory.
// Allocated items are not disposed of here: they must be returned first.
function integer(value,label) {
  const raw=String(value??'').replaceAll(',','').trim();
  if(raw==='' || !/^\d+$/.test(raw) || Number(raw)>99999 || !Number.isSafeInteger(Number(raw))) {
    throw new Error(`${label}は0〜99999の整数で指定してください。`);
  }
  return Number(raw);
}
export function planStockChange({currentSpares,expectedSpares,delta}) {
  const current=integer(currentSpares===''?0:currentSpares,'備品数');
  const expected=integer(expectedSpares===''?0:expectedSpares,'画面の備品数');
  const change=Number(delta);
  if(!Number.isSafeInteger(change)||change===0||Math.abs(change)>99999)throw new Error('操作する数量は1〜99999点で指定してください。');
  if(current!==expected) {
    const error=new Error('備品数が他の操作で変更されています。画面を更新して再実行してください。');
    error.status=409;throw error;
  }
  const next=current+change;
  if(next<0)throw new Error(`処分できる数量は備品の残り${current}点までです。割当中の機材は先に返却してください。`);
  if(next>99999)throw new Error('備品数は99999点を超えられません。');
  return {before:current,after:next,delta:change};
}
