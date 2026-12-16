from pathlib import Path
p=Path('web/main.jsx'); s=p.read_text()
# navigation
old="const nav=[{id:'dashboard',label:'ダッシュボード',icon:LayoutDashboard},{id:'assets',label:'機材一覧',icon:Boxes},{id:'people',label:'個人別の使用状況',icon:UsersRound},{id:'history',label:'変更履歴',icon:History}];"
new="const nav=[{id:'dashboard',label:'ダッシュボード',icon:LayoutDashboard},{id:'stock',label:'入庫・処分',icon:Warehouse},{id:'transfer',label:'貸出・返却',icon:ArrowDownRight},{id:'assets',label:'機材一覧',icon:Boxes},{id:'people',label:'個人別の使用状況',icon:UsersRound},{id:'history',label:'変更履歴',icon:History}];"
assert old in s;s=s.replace(old,new)
# separate form from selected actor, retaining old person-detail requiring operator as before
s=s.replace("const changeAllocation=async(row,p,delta,closeAfter=false)=>{\n    if(!ensureOperator()||busy)return;", "const changeAllocation=async(row,p,delta,closeAfter=false,requireOperator=true)=>{\n    if((requireOperator&&!ensureOperator())||busy)return;")
s=s.replace("actor:currentOperator.name,action:delta>0?'貸出・割当'", "actor:currentOperator?.name||'未指定',action:delta>0?'貸出・割当'")
s=s.replace("actor:currentOperator.name\n        })", "actor:currentOperator?.name||'未指定'\n        })")
# add dedicated operation (uses new backend /api/stock; revision push preserved)
marker='  const saveItem=async(row,fields)=>{'
assert marker in s
func='''  const adjustInventory=async(row,delta,note='')=>{
    if(busy)return;
    const current=count(row.spares);
    if(!Number.isSafeInteger(delta)||delta===0||Math.abs(delta)>99999){notify('数量は1〜99999点で入力してください。','err');return}
    if(current+delta<0){notify(`処分できるのは保管中の${current}点までです。`,'err');return}
    if(current+delta>99999){notify('備品数が上限を超えます。','err');return}
    setBusy(true);
    try{
      if(session.mode==='demo'){
        const latest=demoRef.current||data;
        const currentRow=latest.rows.find(r=>r.sheetRow===row.sheetRow);
        if(!currentRow||count(currentRow.spares)!==current){throw new Error('備品数が変更されています。最新の状態を確認してください。')}
        const newCount=current+delta;
        const next={...latest,rows:latest.rows.map(r=>r.sheetRow!==row.sheetRow?r:{...r,spares:String(newCount),total:String(count(r.active)+newCount)}),history:[{time:new Date().toISOString(),actor:currentOperator?.name||'未指定',action:delta>0?'仕入れ・入庫':'処分・在庫減',sheetRow:row.sheetRow,asset:row.name,person:'備品（保管分）',before:String(current),after:String(newCount),detail:note},...latest.history].slice(0,150)};
        updateDemo(next);
      }else{
        const out=await request('/api/stock',{method:'POST',body:JSON.stringify({sheetRow:row.sheetRow,expectedName:row.name,expectedSpares:String(row.spares??''),delta,note,actor:currentOperator?.name||'未指定'})});
        if(out.warning)notify(out.warning,'err');
        await refresh({silent:true});
      }
      notify(`「${row.name}」を${Math.abs(delta)}点${delta>0?'入庫':'処分'}しました`);
    }catch(error){notify(error.message,'err');if(session.mode!=='demo'&&error.status===409)await refresh({silent:true})}
    finally{setBusy(false)}
  };
'''
s=s.replace(marker,func+marker)
# replace heading title / description with mapping helper
old="<h1>{page==='dashboard'?'機材管理 ダッシュボード':page==='assets'?'機材一覧':page==='people'?'個人別の使用状況':'変更履歴'}</h1><p>{page==='dashboard'?'事務所全体の保有機材と使用状況を確認できます。':page==='assets'?'機材の登録情報・稼働数・保管在庫を管理します。':page==='people'?'スタッフごとの機材の割当状況を確認・更新します。':'Webから行われた操作を記録しています。'}</p>"
new="{page!=='dashboard'&&<button type=\"button\" className=\"back-dashboard\" onClick={()=>switchPage('dashboard')}><ArrowLeft size={15}/> ダッシュボードに戻る</button>}<h1>{nav.find(n=>n.id===page)?.label==='ダッシュボード'?'機材管理 ダッシュボード':nav.find(n=>n.id===page)?.label}</h1><p>{{dashboard:'事務所全体の保有機材と使用状況を確認できます。',stock:'機材を仕入れた・処分したときに、保管在庫を数量だけで更新します。',transfer:'誰がどの機材を使う・返すかを選んで更新します。',assets:'機材の登録情報・稼働数・保管在庫を管理します。',people:'スタッフごとの機材の割当状況を確認・更新します。',history:'Webから行われた操作を記録しています。'}[page]}</p>"
assert old in s;s=s.replace(old,new)
# dashboard CTAs / page display
old="{page==='dashboard'&&<Dashboard summary={summary} rows={rows} people={people} history={history} onNavigate={switchPage} onSelectPerson={col=>{setPersonColumn(col);setPeopleMode('selected');switchPage('people')}}/>}"
new="""{page==='dashboard'&&<Dashboard summary={summary} rows={rows} people={people} history={history} onNavigate={switchPage} onSelectPerson={col=>{setPersonColumn(col);setPeopleMode('selected');switchPage('people')}}/>}
    {page==='stock'&&<StockOperations rows={rows} busy={busy} onSubmit={adjustInventory} onNewAsset={()=>setModal({kind:'create'})}/>}
    {page==='transfer'&&<TransferOperations rows={rows} people={availablePeople} busy={busy} onSubmit={(row,person,delta)=>changeAllocation(row,person,delta,false,false)}/>}"""
assert old in s;s=s.replace(old,new)
# dashboard quick action cards directly under stats - not dashboard repeated duplicated
needle='</div><div className="dash-grid"><section className="panel">'
assert needle in s
new='''</div><section className="quick-actions" aria-label="機材操作の案内">
    <div className="quick-actions-heading"><div><h2>何をしますか？</h2><p>操作する内容を選ぶだけで、必要な数字を自動で更新します。</p></div></div>
    <div className="quick-actions-grid">
      <button type="button" className="quick-action-card" onClick={()=>onNavigate('stock')}><span className="quick-action-icon stock"><Warehouse size={23}/></span><span className="quick-action-body"><strong>機材を仕入れる・処分する</strong><small>保管中の備品数を追加／減算する</small><em>入庫・処分の入力はこちら</em></span><ArrowRight size={19}/></button>
      <button type="button" className="quick-action-card" onClick={()=>onNavigate('transfer')}><span className="quick-action-icon transfer"><UsersRound size={23}/></span><span className="quick-action-body"><strong>機材を使う・返す</strong><small>スタッフを選んで貸出／返却する</small><em>貸出・返却の入力はこちら</em></span><ArrowRight size={19}/></button>
      <button type="button" className="quick-action-card secondary" onClick={()=>onNavigate('assets')}><span className="quick-action-icon"><Boxes size={20}/></span><span className="quick-action-body"><strong>機材の情報を確認・編集</strong><small>機材名、型番、備考などを管理</small></span><ArrowRight size={19}/></button>
      <button type="button" className="quick-action-card secondary" onClick={()=>onNavigate('people')}><span className="quick-action-icon"><UserRound size={20}/></span><span className="quick-action-body"><strong>誰が何を使っているか確認</strong><small>個人別・全員一覧で使用状況を見る</small></span><ArrowRight size={19}/></button>
    </div>
  </section><div className="dash-grid"><section className="panel">'''
s=s.replace(needle,new,1)
# staff column dropdown instead text search
old="const visiblePeople=useMemo(()=>people.filter(p=>p.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),[people,query]);"
new="const visiblePeople=useMemo(()=>people.filter(p=>!query||p.column===query),[people,query]);"
assert old in s;s=s.replace(old,new)
old='''<div className="search matrix-search"><UsersRound size={16}/><input aria-label="スタッフを絞り込み" placeholder="スタッフ名で列を絞る" value={query} onChange={e=>onQueryChange(e.target.value)}/>{query&&<button type="button" aria-label="スタッフ検索をクリア" onClick={()=>onQueryChange('')}><X size={14}/></button>}</div>'''
new='''<div className="matrix-column-picker"><UsersRound size={16}/><select aria-label="スタッフ別で列を絞る" value={query} onChange={e=>onQueryChange(e.target.value)}><option value="">全スタッフの列を表示</option>{people.map(p=><option key={p.column} value={p.column}>{p.name}</option>)}</select><ChevronDown size={15}/></div>'''
assert old in s;s=s.replace(old,new)
# footer table footnote (minor messaging)
s=s.replace('割当・返却は「個人別の使用状況」から操作できます。','入庫・処分や貸出・返却は専用ワークスペースから操作できます。')
# attach new components before PersonDetail
marker='function PersonDetail({person,rows,busy,onChange,onAssign}){'
assert marker in s
components=r'''// Operation-only workspaces keep quantity changes distinct from freeform cell editing.
function StockOperations({rows,busy,onSubmit,onNewAsset}){
  const [mode,setMode]=useState('incoming');
  const [sheetRow,setSheetRow]=useState('');
  const [quantity,setQuantity]=useState('1');
  const [note,setNote]=useState('');
  const [search,setSearch]=useState('');
  const filtered=useMemo(()=>rows.filter(r=>[r.name,r.model,r.category].join(' ').toLocaleLowerCase().includes(search.toLocaleLowerCase())),[rows,search]);
  const selected=rows.find(r=>String(r.sheetRow)===String(sheetRow))||filtered[0];
  const before=count(selected?.spares);
  const q=Number(quantity);
  const delta=mode==='incoming'?q:-q;
  const valid=!!selected && Number.isSafeInteger(q)&&q>=1&&q<=99999 && before+delta>=0 && before+delta<=99999;
  const submit=e=>{e.preventDefault();if(valid&&!busy)onSubmit(selected,delta,note)};
  return <section className="operation-panel">
    <div className="operation-intro"><span className="operation-hero-icon"><Warehouse size={25}/></span><div><h2>機材の入庫・処分</h2><p>機材を選んで点数を入力するだけ。スタッフの選択は不要です。</p></div></div>
    <form className="operation-form" onSubmit={submit}>
      <div className="operation-toggle" role="group" aria-label="入庫か処分か"><button type="button" className={mode==='incoming'?'selected':''} onClick={()=>setMode('incoming')}><Plus size={17}/> 仕入れ・入庫</button><button type="button" className={mode==='disposal'?'selected':''} onClick={()=>setMode('disposal')}><Minus size={17}/> 処分・廃棄</button></div>
      <label className="operation-field"><span>1. 機材を探す</span><div className="operation-search"><Search size={17}/><input value={search} onChange={e=>{setSearch(e.target.value);setSheetRow('')}} placeholder="機材名・カテゴリ・型番で検索" /></div></label>
      <label className="operation-field"><span>2. 対象の機材を選ぶ</span><div className="operation-select"><Boxes size={17}/><select aria-label="入庫または処分する機材" value={selected?.sheetRow||''} onChange={e=>setSheetRow(e.target.value)} disabled={!filtered.length}>{filtered.map(r=><option key={r.sheetRow} value={r.sheetRow}>{r.name}{r.model?`（${r.model}）`:''} ／ 備品 {count(r.spares)}点</option>)}</select><ChevronDown size={16}/></div></label>
      <label className="operation-field"><span>3. {mode==='incoming'?'入庫':'処分'}する数量</span><div className="operation-quantity"><input aria-label="入庫または処分する数量" type="number" min="1" max="99999" step="1" value={quantity} onChange={e=>setQuantity(e.target.value)} /><span>点</span></div></label>
      <label className="operation-field"><span>メモ（任意）</span><input className="operation-note" value={note} onChange={e=>setNote(e.target.value)} maxLength="300" placeholder="例：追加購入分、故障のため廃棄"/></label>
      <div className="operation-result"><div><small>現在の備品数</small><strong>{selected?fmt(before):'—'} <span>点</span></strong></div><ArrowRight size={20}/><div><small>更新後の備品数</small><strong>{valid?fmt(before+delta):'—'} <span>点</span></strong></div></div>
      {selected&&!valid&&<p className="operation-validation">数量が不正か、保管中の備品数を超えています。割当中の機材は先に返却してください。</p>}
      <button className="button primary operation-submit" type="submit" disabled={!valid||busy}>{busy?<Spinner/>:<Check size={18}/>} {mode==='incoming'?'入庫を確定する':'処分を確定する'}</button>
      <p className="operation-help"><ShieldCheck size={16}/> G列の備品数だけ更新します。稼働・総数の計算式や個人別の割当数は変更しません。</p>
    </form>
    <div className="operation-bottom"><p>まだ登録されていない機材ですか？</p><button className="button light" onClick={onNewAsset}><Plus size={17}/> 新しい機材を登録</button></div>
  </section>;
}
function TransferOperations({rows,people,busy,onSubmit}){
  const [mode,setMode]=useState('checkout');
  const [personColumn,setPersonColumn]=useState('');
  const [sheetRow,setSheetRow]=useState('');
  const [quantity,setQuantity]=useState('1');
  const [search,setSearch]=useState('');
  const person=people.find(p=>p.column===personColumn)||people[0];
  const filtered=useMemo(()=>rows.filter(r=>[r.name,r.model,r.category].join(' ').toLocaleLowerCase().includes(search.toLocaleLowerCase()) && (mode==='checkout'?count(r.spares)>0:!!person&&itemCount(r,person)>0)),[rows,search,mode,person]);
  const selected=filtered.find(r=>String(r.sheetRow)===String(sheetRow))||filtered[0];
  const stock=count(selected?.spares),assigned=person&&selected?itemCount(selected,person):0;
  const q=Number(quantity),delta=mode==='checkout'?q:-q;
  const valid=!!person&&!!selected&&Number.isSafeInteger(q)&&q>=1&&q<=99999&&(mode==='checkout'?q<=stock:q<=assigned);
  return <section className="operation-panel">
    <div className="operation-intro"><span className="operation-hero-icon"><UsersRound size={25}/></span><div><h2>スタッフへの貸出・返却</h2><p>「誰が」「どの機材を」「何点」使う・返すかを選ぶと、備品数も自動で変わります。</p></div></div>
    <form className="operation-form" onSubmit={e=>{e.preventDefault();if(valid&&!busy)onSubmit(selected,person,delta)}}>
      <div className="operation-toggle" role="group" aria-label="貸出か返却か"><button type="button" className={mode==='checkout'?'selected':''} onClick={()=>{setMode('checkout');setSheetRow('')}}><ArrowUpRight size={17}/> 貸し出す・使う</button><button type="button" className={mode==='return'?'selected':''} onClick={()=>{setMode('return');setSheetRow('')}}><ArrowDownRight size={17}/> 返却する</button></div>
      <label className="operation-field"><span>1. 誰が使う・返す？</span><div className="operation-select"><UserRound size={17}/><select aria-label="対象スタッフ" value={person?.column||''} onChange={e=>{setPersonColumn(e.target.value);setSheetRow('')}} disabled={!people.length}>{people.map(p=><option value={p.column} key={p.column}>{p.name}</option>)}</select><ChevronDown size={16}/></div></label>
      <label className="operation-field"><span>2. 機材を探す</span><div className="operation-search"><Search size={17}/><input value={search} onChange={e=>{setSearch(e.target.value);setSheetRow('')}} placeholder="機材名・カテゴリ・型番で検索" /></div></label>
      <label className="operation-field"><span>3. 対象の機材</span><div className="operation-select"><Boxes size={17}/><select aria-label="貸出・返却する機材" value={selected?.sheetRow||''} onChange={e=>setSheetRow(e.target.value)} disabled={!filtered.length}>{filtered.map(r=><option value={r.sheetRow} key={r.sheetRow}>{r.name}{r.model?`（${r.model}）`:''} ／ {mode==='checkout'?`備品 ${count(r.spares)}`:`使用中 ${itemCount(r,person)}`}点</option>)}</select><ChevronDown size={16}/></div></label>
      <label className="operation-field"><span>4. {mode==='checkout'?'貸し出す':'返却する'}数量</span><div className="operation-quantity"><input type="number" min="1" max="99999" step="1" value={quantity} onChange={e=>setQuantity(e.target.value)} aria-label="貸出・返却する数量" /><span>点</span></div></label>
      <div className="operation-result"><div><small>{person?.name||'スタッフ'}さんの使用数</small><strong>{selected?fmt(assigned):'—'} <span>→ {valid?fmt(assigned+delta):'—'} 点</span></strong></div><ArrowRight size={20}/><div><small>備品（保管分）</small><strong>{selected?fmt(stock):'—'} <span>→ {valid?fmt(stock-delta):'—'} 点</span></strong></div></div>
      {!filtered.length&&<p className="operation-help">{mode==='checkout'?'貸出可能な機材がありません。':'このスタッフに割り当てられている機材がありません。'}</p>}
      {selected&&!valid&&<p className="operation-validation">{mode==='checkout'?'貸出数が備品数を超えています。':'返却数が使用中の数量を超えています。'}</p>}
      <button className="button primary operation-submit" type="submit" disabled={!valid||busy}>{busy?<Spinner/>:<Check size={18}/>} {mode==='checkout'?'貸出を確定する':'返却を確定する'}</button>
      <p className="operation-help"><ShieldCheck size={16}/> スタッフ列とG列をまとめて更新します。操作した人の選択は任意です。</p>
    </form>
  </section>;
}

'''
s=s.replace(marker,components+marker)
p.write_text(s)
