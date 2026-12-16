import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, Boxes, CalendarClock,
  Check, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, ClipboardList,
  Cloud, CloudOff, ExternalLink, FileSpreadsheet, Filter, History, LayoutDashboard,
  LoaderCircle, Menu, Minus, Monitor, Package,
  PackageCheck, Plus, RefreshCw, Search, Settings2, ShieldCheck, SlidersHorizontal,
  UserRound, UsersRound, Warehouse, X
} from 'lucide-react';
import './style.css';
import { allocationDelta } from './grid-edit.js';

const FIELD_MAP={A:'category',B:'name',C:'model',D:'note',E:'updatedAt',G:'spares',I:'purchasedAt',J:'lifespan'};
const FIELDS=[['A','カテゴリ'],['B','備品名'],['C','型番'],['D','備考'],['E','記載・更新日'],['G','備品数（保管分）'],['I','購入日'],['J','耐用年数']];
const DEMO_KEY='equipment-manager-demo-v1';
const nav=[{id:'dashboard',label:'ダッシュボード',icon:LayoutDashboard},{id:'stock',label:'入庫・処分',icon:Warehouse},{id:'transfer',label:'貸出・返却',icon:ArrowDownRight},{id:'assets',label:'機材一覧',icon:Boxes},{id:'people',label:'個人別の使用状況',icon:UsersRound},{id:'history',label:'変更履歴',icon:History}];
const count=n=>{const x=Number(String(n??'').replaceAll(',',''));return Number.isFinite(x)?x:0};
const fmt=n=>new Intl.NumberFormat('ja-JP').format(n||0);
const dateTime=iso=>{if(!iso)return '—'; const d=new Date(iso);return Number.isNaN(d.valueOf())?iso:d.toLocaleString('ja-JP',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})};
const itemCount=(row,person)=>count(row.allocations?.[person.column]);
function getPeopleCount(row){return Object.values(row.allocations||{}).reduce((n,v)=>n+count(v),0)}
function readDemo(){try{return JSON.parse(localStorage.getItem(DEMO_KEY))}catch{return null}}
async function request(path,opts={}){
  let res;try{res=await fetch(path,{credentials:'same-origin',cache:'no-store',...opts,headers:{...(opts.body?{'Content-Type':'application/json'}:{}),...opts.headers}})}catch{throw new Error('サーバーに接続できません。APIが起動しているか確認してください。')}
  const data=await res.json().catch(()=>({}));if(!res.ok) {const e=new Error(data.error||`通信エラー (${res.status})`);e.status=res.status;throw e} return data;
}
function IconButton({icon:Icon,title,onClick,disabled=false,small=false}){return <button className={'icon-button'+(small?' small':'')} title={title} aria-label={title} onClick={onClick} disabled={disabled}><Icon size={small?15:18}/></button>}
function Modal({title,subtitle,onClose,children,wide=false}){useEffect(()=>{const handler=e=>{if(e.key==='Escape')onClose()};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler)},[onClose]);return <div className="modal-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section className={'modal'+(wide?' modal-wide':'')} role="dialog" aria-modal="true" aria-label={title}><div className="modal-head"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><IconButton icon={X} title="閉じる" onClick={onClose}/></div>{children}</section></div>}
function Tag({children,color='blue'}){return <span className={'tag tag-'+color}>{children}</span>}
function Blank({icon:Icon=Package,title,description}){return <div className="blank"><div className="blank-icon"><Icon size={24}/></div><strong>{title}</strong><p>{description}</p></div>}
function Pill({children}){return <span className="pill">{children}</span>}
function Spinner(){return <span className="spin"><LoaderCircle size={17}/></span>}

function App(){
  const demoRef=useRef(null);
  const revisionRef=useRef(null);
  const busyRef=useRef(false);
  const refreshSeq=useRef(0);
  const pendingRevisionRef=useRef(null);
  const [peopleMode,setPeopleMode]=useState('selected'),[personQuery,setPersonQuery]=useState(''),[session,setSession]=useState(null),[data,setData]=useState(null),[page,setPage]=useState('dashboard'),[query,setQuery]=useState(''),[category,setCategory]=useState('すべて'),[personColumn,setPersonColumn]=useState(''),[operator,setOperator]=useState(localStorage.getItem('equipment-manager-operator')||''),[modal,setModal]=useState(null),[busy,setBusy]=useState(false),[syncing,setSyncing]=useState(false),[toast,setToast]=useState(null),[sideOpen,setSideOpen]=useState(false),[lastError,setLastError]=useState('');
  const notify=(text,kind='ok')=>{setToast({text,kind,key:Date.now()})};
  useEffect(()=>{if(!toast)return;const h=setTimeout(()=>setToast(null),5200);return()=>clearTimeout(h)},[toast]);
  useEffect(()=>{busyRef.current=busy},[busy]);
  const refresh=useCallback(async({silent=false}={})=>{
    const seq=++refreshSeq.current;
    if(!silent)setSyncing(true);
    try{
      const s=await request('/api/snapshot');
      // A slower earlier fetch must not overwrite a more recent snapshot.
      if(seq!==refreshSeq.current)return;
      revisionRef.current=s.revision??null;
      if(s.mode==='demo'){
        const saved=readDemo();const next=saved?.rows?.length?{...s,...saved,syncedAt:new Date().toISOString()}:s;demoRef.current=next;setData(next);
      }else setData(s);
      setLastError('');
    }catch(err){if(seq===refreshSeq.current){setLastError(err.message);if(!silent)notify(err.message,'err');}}
    finally{if(seq===refreshSeq.current)setSyncing(false)}
  },[]);
  useEffect(()=>{let alive=true;(async()=>{try{const s=await request('/api/session');if(!alive)return;setSession(s);if(s.authorized)await refresh({silent:true})}catch(err){if(alive){setSession({mode:'error',authorized:false});setLastError(err.message)}}})();return()=>{alive=false}},[refresh]);
  // Only read Google Sheets on initial opening, actual edits, a webhook push,
  // or an explicit manual reload. A reconnect with an unchanged revision reads nothing.
  useEffect(()=>{
    if(!session?.authorized||session.mode==='demo'||!data)return;
    let disposed=false, socket=null, retryTimer=null, debounceTimer=null, failures=0;
    const scheduleRefresh=(version)=>{
      if(version===revisionRef.current)return;
      pendingRevisionRef.current=version;
      if(document.hidden||busyRef.current)return;
      clearTimeout(debounceTimer);
      debounceTimer=setTimeout(()=>{
        if(disposed||document.hidden||busyRef.current)return;
        pendingRevisionRef.current=null;
        refresh({silent:true});
      },400);
    };
    const reconnect=()=>{
      if(disposed)return;
      const url=new URL('/api/events',window.location.href);
      url.protocol=url.protocol==='https:'?'wss:':'ws:';
      socket=new WebSocket(url.href);
      socket.onopen=()=>{failures=0};
      socket.onmessage=({data:raw})=>{
        try {const msg=JSON.parse(raw);if(['hello','changed'].includes(msg.type)&&typeof msg.revision==='string')scheduleRefresh(msg.revision);} catch {}
      };
      socket.onerror=()=>{try{socket.close()}catch{}};
      socket.onclose=()=>{
        // No Google Sheets requests while disconnected. Retry socket only.
        if(!disposed&&failures<5) retryTimer=setTimeout(reconnect,Math.min(60000,1000*2**failures++));
      };
    };
    const onVisible=()=>{if(!document.hidden&&pendingRevisionRef.current!==null)scheduleRefresh(pendingRevisionRef.current)};
    reconnect();
    document.addEventListener('visibilitychange',onVisible);
    return()=>{disposed=true;clearTimeout(retryTimer);clearTimeout(debounceTimer);document.removeEventListener('visibilitychange',onVisible);if(socket)socket.close()};
  },[session?.authorized,session?.mode,Boolean(data),refresh]);
  useEffect(()=>{
    if(!busy&&pendingRevisionRef.current!==null&&!document.hidden){
      const version=pendingRevisionRef.current;
      if(version!==revisionRef.current){pendingRevisionRef.current=null;refresh({silent:true})}
      else pendingRevisionRef.current=null;
    }
  },[busy,refresh]);
  const rows=data?.rows||[],people=data?.people||[],history=data?.history||[];
  const categories=useMemo(()=>['すべて',...new Set(rows.map(r=>r.category).filter(Boolean))],[rows]);
  const availablePeople=useMemo(()=>people.filter(p=>p.name),[people]);
  useEffect(()=>{if(availablePeople.length&&!availablePeople.some(p=>p.column===personColumn))setPersonColumn(availablePeople[0].column)},[availablePeople,personColumn]);
  const summary=useMemo(()=>({assetTypes:rows.length,total:rows.reduce((a,r)=>a+count(r.total),0),assigned:rows.reduce((a,r)=>a+getPeopleCount(r),0),spares:rows.reduce((a,r)=>a+count(r.spares),0),people:people.length}),[rows,people]);
  const filteredRows=useMemo(()=>rows.filter(r=>{
    const search=[r.category,r.name,r.model,r.note].join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase());
    return search&&(category==='すべて'||r.category===category);
  }),[rows,query,category]);
  const selectedPerson=people.find(p=>p.column===personColumn)||people[0];
  const currentOperator=people.find(p=>p.column===operator);
  const setOperatorPersist=(value)=>{setOperator(value);localStorage.setItem('equipment-manager-operator',value)};
  const updateDemo=(next)=>{demoRef.current=next;setData(next);localStorage.setItem(DEMO_KEY,JSON.stringify({rows:next.rows,history:next.history}))};
  const ensureOperator=()=>{if(!currentOperator){notify('右上で「操作する人」を選択してください。','err');return false}return true};
  const doEdit=async({row,column,value,reason=''})=>{
    const key=FIELD_MAP[column];const p=people.find(p=>p.column===column);
    const expected=p?(row.allocations[column]||''):String(row[key]||'');
    const input={sheetRow:row.sheetRow,column,value:String(value),expected,expectedName:row.name,actor:currentOperator?.name||'未指定',note:reason};
    if(session.mode==='demo'){
      const current=demoRef.current||data;
      const next={...current,rows:current.rows.map(r=>{
        if(r.sheetRow!==row.sheetRow)return r;
        const x={...r,allocations:{...r.allocations}};
        if(p)x.allocations[column]=String(value);
        else x[key]=String(value);
        if(p||column==='G'){x.active=String(getPeopleCount(x));x.total=String(count(x.active)+count(x.spares))}
        return x;
      }),history:[{time:new Date().toISOString(),actor:currentOperator?.name||'未指定',action:p?'割当変更':'備品情報更新',sheetRow:row.sheetRow,asset:row.name,person:p?.name||(FIELDS.find(f=>f[0]===column)?.[1]||''),before:expected,after:String(value),detail:reason},...current.history].slice(0,150)};
      updateDemo(next);return {ok:true};
    }
    const out=await request('/api/edit',{method:'POST',body:JSON.stringify(input)});
    if(out.warning)notify(out.warning,'err');return out;
  };
  // An allocation is a STOCK TRANSFER, not a stand-alone person-cell edit:
  // person increases => G warehouse count decreases, and vice versa.
  const changeAllocation=async(row,p,delta,closeAfter=false,requireOperator=true)=>{
    if((requireOperator&&!ensureOperator())||busy)return;
    if(!Number.isSafeInteger(delta)||delta===0)return;
    const assigned=itemCount(row,p), spares=count(row.spares);
    if(delta>spares){notify(`備品が不足しています（残り${spares}点）。`,'err');return}
    if(-delta>assigned){notify(`返却できるのは${assigned}点までです。`,'err');return}
    setBusy(true);
    try{
      if(session.mode==='demo'){
        const current=demoRef.current||data;
        const next={...current,rows:current.rows.map(r=>{
          if(r.sheetRow!==row.sheetRow)return r;
          const x={...r,allocations:{...r.allocations}};
          const nextAssigned=assigned+delta, nextSpares=spares-delta;
          if(nextAssigned)x.allocations[p.column]=String(nextAssigned);
          else delete x.allocations[p.column];
          x.spares=String(nextSpares);
          x.active=String(getPeopleCount(x));
          x.total=String(count(x.active)+nextSpares);
          return x;
        }),history:[{time:new Date().toISOString(),actor:currentOperator?.name||'未指定',action:delta>0?'貸出・割当':'返却・在庫戻し',sheetRow:row.sheetRow,asset:row.name,person:p.name,before:String(assigned),after:String(assigned+delta),detail:`備品数 ${spares} → ${spares-delta}`} ,...current.history].slice(0,150)};
        updateDemo(next);
      }else{
        const out=await request('/api/allocation',{method:'POST',body:JSON.stringify({
          sheetRow:row.sheetRow, personColumn:p.column, delta,
          expectedName:row.name,expectedPersonName:p.name,
          expectedAssigned:String(row.allocations?.[p.column]??''),
          expectedSpares:String(row.spares??''),
          actor:currentOperator?.name||'未指定'
        })});
        if(out.warning)notify(out.warning,'err');
        await refresh({silent:true});
      }
      if(closeAfter)setModal(null);
      notify(`${p.name}さんの「${row.name}」を${Math.abs(delta)}点${delta>0?'割り当て':'返却'}しました`);
    }catch(e){notify(e.message,'err');if(session.mode!=='demo'&&e.status===409)await refresh({silent:true})}
    finally{setBusy(false)}
  };
  const adjustInventory=async(row,delta,note='')=>{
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
  const saveItem=async(row,fields)=>{
    if(busy)return;
    const changes=['A','C','D','E','G','I','J','B'].filter(col=>String(fields[FIELD_MAP[col]]??'')!==String(row[FIELD_MAP[col]]??''));
    if(!changes.length){setModal(null);return}
    setBusy(true);
    try{
      for(const column of changes)await doEdit({row,column,value:fields[FIELD_MAP[column]]||''});
      if(session.mode!=='demo')await refresh({silent:true});setModal(null);notify(`${row.name} の情報を更新しました`);
    }catch(e){notify(`保存が途中で停止しました：${e.message}`,'err');if(session.mode!=='demo')await refresh({silent:true})}finally{setBusy(false)}
  };
  const createItem=async(fields)=>{
    if(busy)return;
    if(!fields.name?.trim()){notify('備品名を入力してください。','err');return}
    setBusy(true);
    try{
      if(session.mode==='demo'){
        const sheetRow=Math.max(2,...rows.map(r=>r.sheetRow))+1;
        const item={sheetRow,category:fields.category||'',name:fields.name,model:fields.model||'',note:fields.note||'',updatedAt:new Date().toLocaleDateString('ja-JP'),active:'0',spares:String(fields.spares||0),total:String(fields.spares||0),purchasedAt:fields.purchasedAt||'',lifespan:fields.lifespan||'',allocations:{}};
        updateDemo({...data,rows:[...rows,item],history:[{time:new Date().toISOString(),actor:currentOperator?.name||'未指定',action:'備品追加',sheetRow,asset:fields.name,person:'',before:'',after:fields.spares||'0'},...history]});
      }else{const result=await request('/api/create',{method:'POST',body:JSON.stringify({...fields,actor:currentOperator?.name||'未指定'})});if(result.warning)notify(result.warning,'err');await refresh({silent:true})}
      setModal(null);notify('新しい機材を登録しました');
    }catch(e){notify(e.message,'err');if(e.status===409)await refresh({silent:true})}finally{setBusy(false)}
  };
  const switchPage=(id)=>{setPage(id);setSideOpen(false)};
  if(!session)return <div className="center-screen"><Spinner/> <span>読み込み中...</span></div>;
  if(!session.authorized)return <div className="auth-page"><div className="auth-mark"><Boxes size={30}/></div><div className="auth-panel"><div className="auth-heading"><div className="eyebrow">EQUIPMENT DESK</div><h1>事務所の機材を、<br/>ひとつの場所で。</h1><p>Google スプレッドシートを原本にした機材管理システム</p></div><div className="notice error"><CircleAlert size={20}/><div><strong>初期設定が必要です</strong><p>{session.missing||lastError||'Cloudflare の接続設定を確認してください。'}<br/>SERVICE_ACCOUNT_EMAIL / SERVICE_ACCOUNT_PRIVATE_KEY / SPREADSHEET_ID を確認してください。</p></div></div><p className="auth-bottom"><ShieldCheck size={15}/> Google の認証キーはサーバー側で保護されます</p></div></div>;
  return <div className="app-shell">
    <aside className={'sidebar'+(sideOpen?' show':'')}><div className="brand"><div className="brand-icon"><Boxes size={22}/></div><div><strong>機材管理</strong><small>EQUIPMENT DESK</small></div></div><div className="sidebar-label">WORKSPACE</div><nav>{nav.map(n=><button key={n.id} className={'nav-link'+(page===n.id?' active':'')} onClick={()=>switchPage(n.id)}><n.icon size={19}/><span>{n.label}</span>{page===n.id&&<span className="nav-indicator"/>}</button>)}</nav><div className="side-spacer"/><div className="side-bottom"><div className="source-panel"><div className="source-logo"><FileSpreadsheet size={21}/></div><div><strong>Google Sheets連携</strong><small>{session.mode==='demo'?'デモデータを表示中':'原本と双方向で同期'}</small></div><span className={'status-dot'+(lastError?' offline':'')}/></div><div className="source-hint">{session.mode==='demo'?'編集内容はこのブラウザに保存されます。':'変更は原本へ保存。外部の変更は通知を受けて取得します。定期取得は行いません。'}</div></div></aside>
    {sideOpen&&<div className="mobile-backdrop" onClick={()=>setSideOpen(false)}/>}
    <div className="main-area"><header className="topbar"><div className="topbar-left"><IconButton icon={Menu} title="メニュー" onClick={()=>setSideOpen(true)}/><div className="breadcrumb">ワークスペース <ChevronRight size={14}/> <strong>{nav.find(n=>n.id===page)?.label}</strong></div></div><div className="topbar-right"><div className={'connection'+(lastError?' error-connection':'')}><span className="status-dot"/>{session.mode==='demo'?'デモモード':lastError?'同期エラー':syncing?'同期中':'同期済み'}</div><div className="operator"><UserRound size={17}/><select aria-label="操作する人" value={operator} onChange={e=>setOperatorPersist(e.target.value)}><option value="">操作する人を選択</option>{people.map(p=><option key={p.column} value={p.column}>{p.name}</option>)}</select><ChevronDown size={14}/></div><IconButton icon={RefreshCw} title="最新の状態に更新" onClick={()=>refresh()} disabled={syncing}/></div></header>
    <main className="content"><div className="page-top"><div><div className="eyebrow">EQUIPMENT MANAGEMENT <span className="eyebrow-line"/></div>{page!=='dashboard'&&<button type="button" className="back-dashboard" onClick={()=>switchPage('dashboard')}><ArrowLeft size={15}/> ダッシュボードに戻る</button>}<h1>{nav.find(n=>n.id===page)?.label==='ダッシュボード'?'機材管理 ダッシュボード':nav.find(n=>n.id===page)?.label}</h1><p>{{dashboard:'事務所全体の保有機材と使用状況を確認できます。',stock:'機材を仕入れた・処分したときに、保管在庫を数量だけで更新します。',transfer:'誰がどの機材を使う・返すかを選んで更新します。',assets:'機材の登録情報・稼働数・保管在庫を管理します。',people:'スタッフごとの機材の割当状況を確認・更新します。',history:'Webから行われた操作を記録しています。'}[page]}</p></div><div className="page-actions">{data?.sheetUrl&&<a className="button light" href={data.sheetUrl} target="_blank" rel="noreferrer"><FileSpreadsheet size={16}/> スプシを開く <ExternalLink size={13}/></a>}{page==='assets'&&<button className="button primary" onClick={()=>setModal({kind:'create'})}><Plus size={17}/> 機材を追加</button>}{page==='dashboard'&&<button className="button primary" onClick={()=>switchPage('assets')}><Boxes size={17}/> 機材一覧を見る</button>}</div></div>
    {session.mode==='demo'&&<div className="demo-banner"><CircleAlert size={16}/> これはサンプルデータです。実際のスプシと双方向接続するには README に従って設定してください。</div>}
    {lastError&&<div className="notice error"><CloudOff size={18}/><div><strong>スプレッドシートの更新を取得できませんでした。</strong><p>{lastError}（直前の表示を維持しています）</p></div><button className="text-link" onClick={()=>refresh()}>再試行</button></div>}
    {page==='dashboard'&&<Dashboard summary={summary} rows={rows} people={people} history={history} onNavigate={switchPage} onSelectPerson={col=>{setPersonColumn(col);setPeopleMode('selected');switchPage('people')}}/>}
    {page==='stock'&&<StockOperations rows={rows} busy={busy} onSubmit={adjustInventory} onNewAsset={()=>setModal({kind:'create'})}/>}
    {page==='transfer'&&<TransferOperations rows={rows} people={availablePeople} busy={busy} onSubmit={(row,person,delta)=>changeAllocation(row,person,delta,false,false)}/>}
    {page==='assets'&&<><div className="toolbar"><div className="search"><Search size={18}/><input aria-label="機材を検索" placeholder="機材名、型番、備考で検索..." value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button title="検索を消去" onClick={()=>setQuery('')}><X size={16}/></button>}</div><div className="category-select"><Filter size={15}/><select value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select><ChevronDown size={14}/></div><span className="result-count">{filteredRows.length} 件の機材</span></div><div className="table-wrap"><table className="asset-table"><thead><tr><th>機材情報</th><th>カテゴリ</th><th className="num">稼働</th><th className="num">備品</th><th className="num">総数</th><th className="right">操作</th></tr></thead><tbody>{filteredRows.map(r=><tr key={r.sheetRow} className="asset-row-clickable" tabIndex={0} role="button" aria-label={`${r.name}の機材情報を編集`} onClick={()=>setModal({kind:'edit',row:r})} onKeyDown={e=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();setModal({kind:'edit',row:r})}}}><td><div className="asset-cell"><span className="equipment-icon"><Monitor size={19}/></span><div className="asset-cell-meta"><strong>{r.name}</strong><small className="asset-meta-note" title={r.note||'備考なし'}>備考：{r.note||'なし'}</small><small className="asset-meta-purchase">購入日：{r.purchasedAt||'未登録'}</small></div></div></td><td><Tag color={r.category==='作業環境'?'blue':r.category==='周辺機器'?'purple':'neutral'}>{r.category||'未分類'}</Tag></td><td className="num"><b>{r.active===''?'—':r.active}</b></td><td className="num"><b>{r.spares===''?'—':r.spares}</b></td><td className="num"><b>{r.total===''?'—':r.total}</b></td><td className="right"><div className="row-actions"><button className="small-button subtle" onClick={e=>{e.stopPropagation();setModal({kind:'edit',row:r})}}>編集 <ChevronRight size={14}/></button></div></td></tr>)}</tbody></table>{filteredRows.length===0&&<Blank icon={Search} title="該当する機材がありません" description="検索条件を変更してください。"/>}</div><p className="table-foot"><ShieldCheck size={15}/>「稼働」「総数」はスプレッドシートの自動計算結果です。入庫・処分や貸出・返却は専用ワークスペースから操作できます。</p></>}
    {page==='people'&&<>
      <div className="people-toolbar">
        <div className="people-toolbar-left">
          <label className="person-picker-label" htmlFor="person-selector">スタッフを選択</label>
          <div className="person-picker-control"><UsersRound size={17}/><select id="person-selector" value={selectedPerson?.column||''} onChange={e=>{setPersonColumn(e.target.value);setPeopleMode('selected')}}>{availablePeople.map(p=><option key={p.column} value={p.column}>{p.name}</option>)}</select><ChevronDown size={16}/></div>
          <span className="people-roster-count">{availablePeople.length} 名登録</span>
        </div>
        <div className="segmented people-display-mode"><button className={peopleMode==='selected'?'on':''} onClick={()=>setPeopleMode('selected')}><UserRound size={15}/> 選択したスタッフ</button><button className={peopleMode==='all'?'on':''} onClick={()=>setPeopleMode('all')}><UsersRound size={15}/> 全員一覧</button></div>
      </div>
      {peopleMode==='selected'&&selectedPerson?<PersonDetail person={selectedPerson} rows={rows} busy={busy} onChange={changeAllocation} onAssign={()=>setModal({kind:'allocate',personColumn:selectedPerson.column})}/>:peopleMode==='all'?<PeopleOverview rows={rows} people={availablePeople} query={personQuery} onQueryChange={setPersonQuery} onSelect={col=>{setPersonColumn(col);setPeopleMode('selected')}} onChange={changeAllocation} onError={message=>notify(message,'err')} busy={busy}/>:<Blank icon={UsersRound} title="担当者が登録されていません" description="スプシの2行目、K列以降の見出しを確認してください。"/>}
    </>}
    {page==='history'&&<><div className="history-heading"><div><h3>操作ログ</h3><p>Webで行った編集・割当操作を表示します。スプシで直接編集した操作はGoogle側の変更履歴で確認してください。</p></div><Pill>最新 {history.length} 件</Pill></div><div className="history-list">{history.length?history.map((h,i)=><div className="history-row" key={i}><span className="history-bullet"><History size={17}/></span><div className="history-main"><div><strong>{h.asset}</strong><span className="history-action">{h.action}</span></div><p>{h.person?`${h.person} · `:''}{h.before||'空欄'} <ArrowRight size={13}/> {h.after||'空欄'}</p></div><div className="history-meta"><strong>{h.actor||'未指定'}</strong><small>{dateTime(h.time)}</small></div></div>):<Blank icon={History} title="変更履歴はまだありません" description="Webで編集すると、操作内容が記録されます。"/>}</div></>}
    <footer className="content-footer"><span><span className={'status-dot'+(lastError?' offline':'')}/> {session.mode==='demo'?'デモデータ':'Google Sheetsと接続'} · {data?.syncedAt?`最終取得 ${dateTime(data.syncedAt)}`:'未取得'}</span><span>変更通知で更新 · 定期取得なし · 手動更新可能</span></footer>
    </main></div>
    {modal?.kind==='edit'&&<EditModal row={modal.row} busy={busy} onClose={()=>!busy&&setModal(null)} onSave={values=>saveItem(modal.row,values)}/>}
    {modal?.kind==='create'&&<CreateModal categories={categories.filter(c=>c!=='すべて')} busy={busy} onClose={()=>!busy&&setModal(null)} onSave={createItem}/>}
    {modal?.kind==='allocate'&&<AssignToPersonModal person={people.find(p=>p.column===modal.personColumn)} rows={rows} busy={busy} onClose={()=>!busy&&setModal(null)} onSubmit={(row,p,amount)=>changeAllocation(row,p,amount,true)}/>}
    {toast&&<div key={toast.key} className={'toast '+(toast.kind==='err'?'toast-error':'')}><span>{toast.kind==='err'?<CircleAlert size={18}/>:<CheckCircle2 size={18}/>}</span>{toast.text}<button onClick={()=>setToast(null)} aria-label="閉じる"><X size={15}/></button></div>}
  </div>
}

function Dashboard({summary,rows,people,history,onNavigate,onSelectPerson}){
  const stats=[{label:'登録機材',value:summary.assetTypes,unit:'種類',icon:Boxes,kind:'blue',detail:'管理中の機材タイプ'},{label:'総保有数',value:summary.total,unit:'点',icon:PackageCheck,kind:'purple',detail:'スプシの総数列の合計'},{label:'個人への割当',value:summary.assigned,unit:'点',icon:UsersRound,kind:'orange',detail:'個人別の数量合計'},{label:'備品・予備',value:summary.spares,unit:'点',icon:Warehouse,kind:'green',detail:'備品列の合計'}];
  const topPeople=people.map(p=>({...p,qty:rows.reduce((a,r)=>a+itemCount(r,p),0),types:rows.filter(r=>itemCount(r,p)>0).length})).sort((a,b)=>b.qty-a.qty).slice(0,6);
  const cat=Object.entries(rows.reduce((a,r)=>{const k=r.category||'未分類';a[k]=(a[k]||0)+1;return a},{})).sort((a,b)=>b[1]-a[1]);
  const max=Math.max(...topPeople.map(p=>p.qty),1);
  return <><div className="stat-grid">{stats.map(s=><div className="stat-card" key={s.label}><div className="stat-first"><span>{s.label}</span><span className={'stat-icon '+s.kind}><s.icon size={21}/></span></div><div className="stat-value">{fmt(s.value)} <small>{s.unit}</small></div><p>{s.detail}</p></div>)}</div><section className="quick-actions" aria-label="機材操作の案内">
    <div className="quick-actions-heading"><div><h2>何をしますか？</h2><p>操作する内容を選ぶだけで、必要な数字を自動で更新します。</p></div></div>
    <div className="quick-actions-grid">
      <button type="button" className="quick-action-card" onClick={()=>onNavigate('stock')}><span className="quick-action-icon stock"><Warehouse size={23}/></span><span className="quick-action-body"><strong>機材を仕入れる・処分する</strong><small>保管中の備品数を追加／減算する</small><em>入庫・処分の入力はこちら</em></span><ArrowRight size={19}/></button>
      <button type="button" className="quick-action-card" onClick={()=>onNavigate('transfer')}><span className="quick-action-icon transfer"><UsersRound size={23}/></span><span className="quick-action-body"><strong>機材を使う・返す</strong><small>スタッフを選んで貸出／返却する</small><em>貸出・返却の入力はこちら</em></span><ArrowRight size={19}/></button>
      <button type="button" className="quick-action-card secondary" onClick={()=>onNavigate('assets')}><span className="quick-action-icon"><Boxes size={20}/></span><span className="quick-action-body"><strong>機材の情報を確認・編集</strong><small>機材名、型番、備考などを管理</small></span><ArrowRight size={19}/></button>
      <button type="button" className="quick-action-card secondary" onClick={()=>onNavigate('people')}><span className="quick-action-icon"><UserRound size={20}/></span><span className="quick-action-body"><strong>誰が何を使っているか確認</strong><small>個人別・全員一覧で使用状況を見る</small></span><ArrowRight size={19}/></button>
    </div>
  </section><div className="dash-grid"><section className="panel"><div className="panel-title"><div><h3>スタッフ別 使用状況</h3><p>現在の割当点数が多い順</p></div><button className="text-link" onClick={()=>onNavigate('people')}>すべて見る <ArrowRight size={15}/></button></div><div className="people-bars">{topPeople.length?topPeople.map((p,i)=><button key={p.column} className="people-bar" onClick={()=>onSelectPerson(p.column)}><span className="person-avatar large">{p.name.slice(0,1)}</span><span className="bar-body"><span className="bar-label"><strong>{p.name}</strong><small>{p.types}種類 / {p.qty}点</small></span><span className="bar-track"><span style={{width:`${Math.max(2,p.qty/max*100)}%`}}/></span></span></button>):<Blank icon={UsersRound} title="割当がありません" description="スタッフの列を設定してください。"/>}</div></section><section className="panel"><div className="panel-title"><div><h3>カテゴリ別 機材</h3><p>カテゴリごとの登録種類数</p></div><span className="mini-icon"><SlidersHorizontal size={18}/></span></div><div className="category-list">{cat.slice(0,7).map(([name,n],i)=><div className="category-row" key={name}><div className="category-name"><span className={'category-dot d'+(i%5)}/><strong>{name}</strong></div><div className="category-progress"><span style={{width:`${n/Math.max(rows.length,1)*100}%`}}/></div><span className="category-n">{n} 種類</span></div>)}{cat.length===0&&<Blank icon={Package} title="機材がありません" description="機材一覧から追加してください。"/>}</div><div className="panel-bottom">全 {rows.length} 種類を管理中</div></section></div><section className="panel recent-panel"><div className="panel-title"><div><h3>最近の操作</h3><p>Webで更新された内容</p></div><button className="text-link" onClick={()=>onNavigate('history')}>履歴を見る <ArrowRight size={15}/></button></div>{history.length?<div className="recent-list">{history.slice(0,4).map((h,i)=><div className="recent-row" key={i}><div className="recent-icon"><ClipboardList size={17}/></div><div><strong>{h.actor||'担当者'} <span>が「{h.asset}」を{h.action}</span></strong><p>{h.person||'備品情報'} · {h.before||'空欄'} → {h.after||'空欄'}</p></div><time>{dateTime(h.time)}</time></div>)}</div>:<Blank icon={History} title="操作履歴はまだありません" description="機材の編集や割当を行うとここに表示されます。"/>}</section></>
}
// Operation-only workspaces keep quantity changes distinct from freeform cell editing.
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

function PersonDetail({person,rows,busy,onChange,onAssign}){
  const [term,setTerm]=useState('');
  const assigned=rows.filter(r=>itemCount(r,person)>0);
  const shown=assigned.filter(r=>[r.name,r.model,r.category].join(' ').toLowerCase().includes(term.toLowerCase()));
  const qty=assigned.reduce((n,r)=>n+itemCount(r,person),0);
  return <div className="person-workspace">
    <section className="person-summary compact-person-summary">
      <span className="person-hero-avatar">{person.name.slice(0,1)}</span>
      <div className="person-summary-title"><h2>{person.name} <small>さんの使用機材</small></h2><p>スプレッドシート上の個人列と同期しています</p></div>
      <div className="person-total"><strong>{assigned.length}</strong><span>種類</span></div>
      <div className="person-total"><strong>{qty}</strong><span>使用点数</span></div>
      <button className="button primary assign-person-button" onClick={onAssign} disabled={busy}><Plus size={17}/> 機材を割り当て</button>
    </section>
    <section className="person-list-panel">
      <div className="person-list-heading"><div><h3>現在使用している機材</h3><p>＋で追加割当、－で返却します。備品数も同時に更新されます。</p></div><div className="search small-search"><Search size={16}/><input value={term} onChange={e=>setTerm(e.target.value)} placeholder="使用中の機材を検索"/></div></div>
      <div className="person-assets-list"><div className="person-assets-head"><span>機材情報</span><span>備品（残数）</span><span>個人使用数・操作</span></div>
      {shown.map(r=><div className="person-asset-row" key={r.sheetRow}>
        <div className="person-asset-main"><span className="equipment-icon"><Monitor size={18}/></span><div><strong>{r.name}</strong><small>{r.model||r.category||'型番未登録'}</small></div></div>
        <div className="person-stock-cell"><span className={'stock-chip'+(count(r.spares)===0?' empty':'')}>{count(r.spares)} 点</span></div>
        <div className="person-count-control"><span className="count-text">使用 {itemCount(r,person)} 点</span><div className="stepper"><button aria-label={`${r.name}を1点返却`} title="返却して備品数を1点増やす" disabled={busy||itemCount(r,person)===0} onClick={()=>onChange(r,person,-1)}><Minus size={16}/></button><b>{itemCount(r,person)}</b><button aria-label={`${r.name}を1点割当`} title="割り当てて備品数を1点減らす" disabled={busy||count(r.spares)===0} onClick={()=>onChange(r,person,1)}><Plus size={16}/></button></div></div>
      </div>)}</div>
      {shown.length===0&&<Blank icon={Package} title={assigned.length?'該当する機材がありません':'このスタッフの使用機材はありません'} description="「機材を割り当て」から保管中の機材を選択できます。"/>}
    </section>
  </div>
}
function PeopleOverview({rows,people,query,onQueryChange,onSelect,onChange,onError,busy}){
  const [equipmentQuery,setEquipmentQuery]=useState('');
  const [onlyAssigned,setOnlyAssigned]=useState(false);
  const [pageSize,setPageSize]=useState(100);
  const [pageNumber,setPageNumber]=useState(0);
  const [editor,setEditor]=useState(null);
  const inputRef=useRef(null);
  const skipBlurRef=useRef(false);
  const visiblePeople=useMemo(()=>people.filter(p=>!query||p.column===query),[people,query]);
  const matchedRows=useMemo(()=>rows.filter(r=>{
    const matches=[r.category,r.name,r.model,r.note].join(' ').toLocaleLowerCase().includes(equipmentQuery.trim().toLocaleLowerCase());
    return matches && (!onlyAssigned||visiblePeople.some(p=>itemCount(r,p)>0));
  }),[rows,equipmentQuery,onlyAssigned,visiblePeople]);
  useEffect(()=>setPageNumber(0),[query,equipmentQuery,onlyAssigned,pageSize]);
  const pageCount=pageSize===0?1:Math.max(1,Math.ceil(matchedRows.length/pageSize));
  const safePage=Math.min(pageNumber,pageCount-1);
  const visibleRows=pageSize===0?matchedRows:matchedRows.slice(safePage*pageSize,(safePage+1)*pageSize);
  useEffect(()=>{
    if(editor&&inputRef.current){inputRef.current.focus();inputRef.current.select()}
  },[editor?.sheetRow,editor?.column]);
  const openEditor=(r,p)=>{
    if(busy)return;
    skipBlurRef.current=false;
    setEditor({sheetRow:r.sheetRow,column:p.column,value:String(itemCount(r,p))});
  };
  const commit=(r,p,raw)=>{
    if(!editor||editor.sheetRow!==r.sheetRow||editor.column!==p.column)return;
    if(skipBlurRef.current){skipBlurRef.current=false;setEditor(null);return;}
    setEditor(null);
    let delta;
    try{delta=allocationDelta(itemCount(r,p),raw)}catch(error){onError(error.message);return;}
    if(delta===0)return;
    if(delta>count(r.spares)){onError(`備品数が不足しています（残り${count(r.spares)}点）。`);return;}
    onChange(r,p,delta);
  };
  const editKey=(event,r,p)=>{
    if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur()}
    if(event.key==='Escape'){event.preventDefault();skipBlurRef.current=true;setEditor(null)}
  };
  return <section className="matrix-panel" aria-label="全員の機材割当表">
    <div className="matrix-top">
      <div><h3>全員の機材使用状況</h3><p>スプレッドシートと同じ行・列形式です。セルをクリックして数量を入力できます。</p></div>
      <span className="matrix-count">機材 {matchedRows.length} 件 ・ スタッフ {visiblePeople.length} 名</span>
    </div>
    <div className="matrix-filters">
      <div className="search matrix-search"><Search size={16}/><input aria-label="機材を絞り込み" placeholder="機材名・型番・カテゴリで検索" value={equipmentQuery} onChange={e=>setEquipmentQuery(e.target.value)}/>{equipmentQuery&&<button type="button" aria-label="機材検索をクリア" onClick={()=>setEquipmentQuery('')}><X size={14}/></button>}</div>
      <div className="matrix-column-picker"><UsersRound size={16}/><select aria-label="スタッフ別で列を絞る" value={query} onChange={e=>onQueryChange(e.target.value)}><option value="">全スタッフの列を表示</option>{people.map(p=><option key={p.column} value={p.column}>{p.name}</option>)}</select><ChevronDown size={15}/></div>
      <label className="matrix-check"><input type="checkbox" checked={onlyAssigned} onChange={e=>setOnlyAssigned(e.target.checked)}/> 割当のある機材だけ</label>
      <label className="matrix-page-size">表示行数 <select value={pageSize} onChange={e=>setPageSize(Number(e.target.value))}><option value={50}>50</option><option value={100}>100</option><option value={200}>200</option><option value={0}>すべて</option></select></label>
    </div>
    <div className="matrix-tip"><ShieldCheck size={15}/> <span>空欄は0点です。クリックして数量を入力、Enter / セル外クリックで保存、Escでキャンセル。<strong>貸出時は備品数が減り、返却時は増えます。</strong></span></div>
    <div className="matrix-scroll" role="region" tabIndex={0} aria-label="横スクロールできる機材・スタッフ割当表">
      <table className="matrix-table"><thead><tr>
        <th className="matrix-col-index" scope="col">行</th>
        <th className="matrix-col-category" scope="col">カテゴリ</th>
        <th className="matrix-col-asset" scope="col">備品名・型番</th>
        <th className="matrix-count-col" scope="col">稼働</th>
        <th className="matrix-count-col matrix-stock-head" scope="col">備品</th>
        <th className="matrix-count-col" scope="col">総数</th>
        {visiblePeople.map(person=><th key={person.column} className="matrix-person-col" scope="col"><button type="button" className="matrix-person-name" title={`${person.name}さんの詳細を表示`} onClick={()=>onSelect(person.column)}>{person.name}</button><span className="matrix-column-code">{person.column}</span></th>)}
      </tr></thead><tbody>
        {visibleRows.map(r=><tr key={r.sheetRow}>
          <th className="matrix-col-index matrix-row-number" scope="row">{r.sheetRow}</th>
          <td className="matrix-col-category matrix-cat-text" title={r.category}>{r.category||'—'}</td>
          <th className="matrix-col-asset matrix-asset-label" title={`${r.name}${r.model?' / '+r.model:''}`} scope="row"><strong>{r.name}</strong>{r.model&&<small>{r.model}</small>}</th>
          <td className="matrix-count-col matrix-readonly">{fmt(count(r.active))}</td>
          <td className={'matrix-count-col matrix-stock'+(count(r.spares)===0?' matrix-empty-stock':'')}>{fmt(count(r.spares))}</td>
          <td className="matrix-count-col matrix-readonly">{fmt(count(r.total))}</td>
          {visiblePeople.map(person=>{
            const n=itemCount(r,person);
            const editing=editor?.sheetRow===r.sheetRow&&editor?.column===person.column;
            return <td key={person.column} className={'matrix-quantity-cell'+(n>0?' matrix-assigned':'')+(editing?' matrix-cell-editing':'')}>
              {editing?<input ref={inputRef} className="matrix-input" type="number" inputMode="numeric" min="0" max="99999" step="1" aria-label={`${r.name}／${person.name}の割当数を編集`} defaultValue={editor.value} onKeyDown={e=>editKey(e,r,person)} onBlur={e=>commit(r,person,e.currentTarget.value)} disabled={busy}/>:
              <button type="button" className={'matrix-qty-button'+(n>0?' has-quantity':'')} onClick={()=>openEditor(r,person)} disabled={busy} title={`${r.name} / ${person.name}: ${n}点（備品 ${count(r.spares)}点）。クリックして編集`} aria-label={`${r.name}、${person.name}の使用数 ${n}点。クリックして編集`}>{n>0?n:''}</button>}
            </td>;
          })}
        </tr>)}
      </tbody></table>
      {!visibleRows.length&&<div className="matrix-empty"><Blank icon={Search} title="該当する機材がありません" description="検索条件を変更してください。"/></div>}
    </div>
    {pageSize!==0&&pageCount>1&&<div className="matrix-pagination"><span>{safePage*pageSize+1}〜{Math.min((safePage+1)*pageSize,matchedRows.length)} 件 / {matchedRows.length} 件</span><div><button type="button" disabled={safePage===0||busy} onClick={()=>setPageNumber(v=>Math.max(0,v-1))}>前へ</button><strong>{safePage+1} / {pageCount}</strong><button type="button" disabled={safePage>=pageCount-1||busy} onClick={()=>setPageNumber(v=>Math.min(pageCount-1,v+1))}>次へ</button></div></div>}
    <p className="matrix-footnote">変更は確定時だけスプシへ送信します。稼働・総数はスプシの計算結果です。スタッフ名をクリックすると個人別の詳細に移動できます。</p>
  </section>;
}

function AssignToPersonModal({person,rows,busy,onClose,onSubmit}){
  const inStock=rows.filter(r=>count(r.spares)>0);
  const [filter,setFilter]=useState('');
  const [selected,setSelected]=useState(inStock[0]?.sheetRow||'');
  const [quantity,setQuantity]=useState('1');
  const filtered=inStock.filter(r=>[r.name,r.model,r.category].join(' ').toLowerCase().includes(filter.toLowerCase()));
  const chosen=filtered.find(r=>String(r.sheetRow)===String(selected))||filtered[0];
  const q=Number(quantity),stock=count(chosen?.spares);
  const valid=chosen&&Number.isSafeInteger(q)&&q>=1&&q<=stock;
  return <Modal title={`${person?.name||'スタッフ'}さんへ機材を割り当て`} subtitle="備品（G列）から移動し、使用数と在庫を同時に更新します。" onClose={onClose}>
    <form className="edit-form" onSubmit={e=>{e.preventDefault();if(valid&&person)onSubmit(chosen,person,q)}}>
      <label className="form-field"><span>機材を検索</span><input value={filter} onChange={e=>{setFilter(e.target.value);setSelected('')}} placeholder="機材名・型番・カテゴリ"/></label>
      <label className="form-field"><span>割り当てる機材</span><select value={chosen?.sheetRow||''} onChange={e=>setSelected(e.target.value)} disabled={!filtered.length}>{filtered.map(r=><option key={r.sheetRow} value={r.sheetRow}>{r.name} {r.model?`／ ${r.model}`:''} （備品 {count(r.spares)}点）</option>)}</select></label>
      <label className="form-field"><span>割当数量</span><input type="number" min="1" max={stock||1} step="1" value={quantity} onChange={e=>setQuantity(e.target.value)} required disabled={!chosen}/></label>
      {chosen?<div className="allocation-preview"><div><small>現在の備品数</small><strong>{stock} 点</strong></div><ArrowRight size={18}/><div><small>割当後の備品数</small><strong>{valid?stock-q:'—'} 点</strong></div><div><small>{person?.name}さんの割当数</small><strong>{itemCount(chosen,person)+(valid?q:0)} 点</strong></div></div>:<div className="notice error">{inStock.length?'検索に該当する機材がありません。':'割当できる備品がありません。'}</div>}
      <div className="modal-hint"><ShieldCheck size={16}/> 在庫が不足している場合や他の人が先に更新した場合は保存されません。</div>
      <div className="modal-actions"><button type="button" className="button light" onClick={onClose} disabled={busy}>キャンセル</button><button type="submit" className="button primary" disabled={busy||!valid}>{busy?<Spinner/>:<Check size={16}/>} {valid?`${q}点を割り当て`:'数量を確認'}</button></div>
    </form>
  </Modal>
}
function EditModal({row,busy,onClose,onSave}){
  const [values,setValues]=useState(Object.fromEntries(FIELDS.map(([col])=>[FIELD_MAP[col],String(row[FIELD_MAP[col]]||'')])));
  const set=(field,value)=>setValues(v=>({...v,[field]:value}));
  return <Modal title="機材情報を編集" subtitle={`スプレッドシート ${row.sheetRow} 行目 / F・H列は自動計算のため編集不可`} onClose={onClose} wide><form onSubmit={e=>{e.preventDefault();onSave(values)}} className="edit-form"><div className="form-grid">{FIELDS.map(([col,label])=><label key={col} className={'form-field '+(['D'].includes(col)?'full-col':'')}><span>{label}{col==='B'&&<span className="required"> *</span>}</span>{col==='D'?<textarea value={values.note} onChange={e=>set('note',e.target.value)} rows={3} placeholder="補足情報や保管場所"/>:<input value={values[FIELD_MAP[col]]} onChange={e=>set(FIELD_MAP[col],e.target.value)} required={col==='B'} type={['G','J'].includes(col)?'number':'text'} min={['G','J'].includes(col)?'0':undefined} placeholder={col==='I'||col==='E'?'YYYY/MM/DD':''}/>}</label>)}</div><div className="modal-hint"><ShieldCheck size={16}/> 操作する人の選択なしで保存できます。未選択の場合、変更履歴には「未指定」と記録されます。変更内容は原本シートに反映されます。</div><div className="modal-actions"><button type="button" className="button light" disabled={busy} onClick={onClose}>キャンセル</button><button className="button primary" type="submit" disabled={busy}>{busy?<Spinner/>:<Check size={16}/>} 変更を保存</button></div></form></Modal>
}
function CreateModal({categories,busy,onClose,onSave}){
  const [values,setValues]=useState({category:categories[0]||'作業環境',name:'',model:'',note:'',spares:'1',purchasedAt:'',lifespan:''});const set=(key,value)=>setValues(v=>({...v,[key]:value}));
  return <Modal title="新しい機材を追加" subtitle="スプレッドシートの最終データ行の下に登録します。" onClose={onClose}><form className="edit-form" onSubmit={e=>{e.preventDefault();onSave(values)}}><label className="form-field"><span>機材名 <span className="required">*</span></span><input autoFocus required value={values.name} onChange={e=>set('name',e.target.value)} placeholder="例：モニター"/></label><label className="form-field"><span>カテゴリ</span><input list="category-list" value={values.category} onChange={e=>set('category',e.target.value)} placeholder="作業環境"/><datalist id="category-list">{categories.map(c=><option key={c} value={c}/>)}</datalist></label><label className="form-field"><span>型番</span><input value={values.model} onChange={e=>set('model',e.target.value)} placeholder="製品・型番"/></label><label className="form-field"><span>備品数（保管分）</span><input type="number" min="0" required value={values.spares} onChange={e=>set('spares',e.target.value)}/></label><label className="form-field"><span>購入日</span><input value={values.purchasedAt} placeholder="YYYY/MM/DD" onChange={e=>set('purchasedAt',e.target.value)}/></label><label className="form-field"><span>耐用年数</span><input type="number" min="0" value={values.lifespan} onChange={e=>set('lifespan',e.target.value)}/></label><label className="form-field"><span>備考</span><textarea rows="2" value={values.note} onChange={e=>set('note',e.target.value)}/></label><div className="modal-hint"><CircleAlert size={16}/> 操作する人の選択なしで登録できます（履歴は「未指定」）。新規行は上の行の書式・入力規則・数式を引き継ぎます。</div><div className="modal-actions"><button type="button" className="button light" onClick={onClose} disabled={busy}>キャンセル</button><button type="submit" className="button primary" disabled={busy}>{busy?<Spinner/>:<Plus size={17}/>} 登録する</button></div></form></Modal>
}
createRoot(document.getElementById('root')).render(<App/>);
