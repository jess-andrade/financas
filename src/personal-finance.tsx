import {useEffect,useState,type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {ArrowDownLeft,ArrowUpRight,Download,GripVertical,Plus,Vault,Wallet} from 'lucide-react';
import {brl,db,fmtDate,lastDay,monthLabel,nameOf,result,shifted,sum,today,type Category,type Data,type Title} from './data';
import {Empty,Modal,Pagination,Panel,Table,type Range} from './ui';
import {VisualFields,VisualIcon} from './visual-fields';
import {type Open} from './desk';
import {exportCsv,exportXlsx,type ExportCell} from './finance-export';
import {centsTotal,dueInMonth,expenseDates,hourlyGross,payTermAt,realizedSpending,savings,type PayTerm} from './personal-finance-model';
import type {Clock,DayStatus} from './routine-data';
import {holidayName,worksOnHoliday,type PersonalHoliday} from './holidays';
import {isAgendaCommitment,paymentWindow} from './calendar-model';
import type {Reminder} from './workspace-data';
import {actualReceipts,bankBalance,savingSeries,sourceForecast,type IncomeData} from './income-model';
import {IncomeReceiptEditor,SalaryComposition} from './personal-income';
import {FinancialChart} from './financial-chart';
import {BankConnections,FixedBills,ImportedTransactions,StatementImport} from './personal-integrations';

const initialCategories=['Alimentação','Supermercado','Moradia','Transporte','Saúde','Educação','Lazer','Compras','Assinaturas','Viagens','Pets','Impostos e taxas','Outros'];
const initialIcons=['food','cart','home','transport','health','education','leisure','cart','technology','travel','pet','tax','tag'];
const accents=['#5599dd','#987be0','#49b8bc','#ea9654','#48b88a','#d96ca7','#dc4c4c','#ac8e47'];
const categoryLabel=(data:Data,id:string|null)=>id?nameOf(data.categories,id):'Não categorizado';
const errorText=(error:unknown)=>error instanceof Error?error.message:'Não foi possível concluir. Tente novamente.';
const indicatorIcons:Record<string,typeof Wallet>={
  'Salário líquido previsto':ArrowDownLeft,'Gastos do mês':ArrowUpRight,'Economia líquida':Vault,'Saldo disponível':Wallet,
};
function IndicatorLabel({name}:{name:string}){
  const Icon=indicatorIcons[name];
  return <span className="indicator-label">{Icon&&<Icon size={14} aria-hidden="true"/>}{name}</span>;
}

export function ExpenseChart({data,titles,onCategory}:{data:Data;titles:Title[];onCategory:(id:string)=>void}){
  const groups=new Map<string,Title[]>();
  for(const title of titles){
    const key=title.category_id??'none';
    groups.set(key,[...(groups.get(key)??[]),title]);
  }
  const segments=[...groups.entries()].map(([id,rows])=>({id,name:categoryLabel(data,id==='none'?null:id),value:centsTotal(rows,t=>t.amount)}))
    .sort((a,b)=>b.value-a.value);
  const total=centsTotal(titles,t=>t.amount);
  if(!total)return <Empty title="Sem gastos no período"/>;
  let offset=0;
  return <div className="expense-chart">
    <svg viewBox="0 0 120 120" role="img" aria-label={'Distribuição dos gastos. Total '+brl(total)}>
      <circle cx="60" cy="60" r="48" fill="none" stroke="var(--hover)" strokeWidth="12"/>
      {segments.map(({id,value,name},index)=>{
        const percent=value/total*100;
        const color=data.categories.find(c=>c.id===id)?.color??accents[index%accents.length];
        const arc=segments.length>1?Math.max(0,percent-.65):percent;
        const result=<circle className="expense-arc" key={id} cx="60" cy="60" r="48" fill="none" stroke={color} strokeWidth="12" pathLength="100"
          strokeDasharray={arc+' '+(100-arc)} strokeDashoffset={-offset} transform="rotate(-90 60 60)" onClick={()=>onCategory(id)}>
          <title>{name} · {brl(value)} · {Math.round(percent)}%</title></circle>;
        offset+=percent;
        return result;
      })}
      <text x="60" y="53" textAnchor="middle" className="expense-chart-caption">TOTAL</text>
      <text x="60" y="69" textAnchor="middle" className="expense-chart-total">{brl(total)}</text>
    </svg>
    <div className="expense-legend">{segments.map(({id,name,value},i)=><button key={id} type="button" onClick={()=>onCategory(id)}>
      <i style={{background:data.categories.find(c=>c.id===id)?.color??accents[i%accents.length]}}/>
      <span>{name}</span><strong>{brl(value)}</strong><small>{(100*value/total).toFixed(1)}%</small>
    </button>)}</div>
  </div>;
}

export function Expenses({data,range,company,refresh,category,writable}:{data:Data;range:Range;company:string;refresh:()=>Promise<unknown>;category?:string;writable:boolean}){
  const [section,setSection]=useState<'overview'|'transactions'|'fixed'|'bank'>(category==='bancos'?'bank':category==='fixas'?'fixed':'overview');
  const [search,setSearch]=useState(''),[filter,setFilter]=useState(category??''),[page,setPage]=useState(0);
  const [editor,setEditor]=useState<Title|'new'>(),[categoryEditor,setCategoryEditor]=useState<Category|'new'>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [dragged,setDragged]=useState<string>(),[target,setTarget]=useState<string>();
  const [overrides,setOverrides]=useState<Record<string,Title>>({});
  const [chosenCategory,setChosenCategory]=useState(''),[justCreated,setJustCreated]=useState<Category>();
  useEffect(()=>{if(!notice)return;const timer=window.setTimeout(()=>setNotice(''),2600);return ()=>window.clearTimeout(timer);},[notice]);
  const month=range.end.slice(0,7)+'-01';
  const totals=realizedSpending(data.titles.map(t=>overrides[t.id]??t),range.start,range.end);
  const categories=[...data.categories,...(justCreated&&!data.categories.some(c=>c.id===justCreated.id)?[justCreated]:[])]
    .filter(c=>c.direction==='out').sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
  const active=categories.filter(c=>!c.archived);
  const rows=totals.rows.filter(t=>(!filter||(t.category_id??'none')===filter)&&
    t.title.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')))
    .sort((a,b)=>(b.purchased_on??'').localeCompare(a.purchased_on??'')||a.title.localeCompare(b.title));
  const largest=[...totals.rows.reduce((groups,t)=>groups.set(t.category_id,(groups.get(t.category_id)??0)+Number(t.amount)),new Map<string|null,number>())]
    .filter(([id])=>id).sort((a,b)=>b[1]-a[1])[0];
  const actualPage=Math.min(page,Math.max(0,Math.ceil(rows.length/25)-1));
  const current=editor==='new'?undefined:editor;
  const currentCategory=categoryEditor==='new'?undefined:categoryEditor;
  function edit(item:Title|'new'){setError('');setNotice('');setChosenCategory(item==='new'?'':item.category_id??'');setEditor(item);}
  async function execute(action:()=>Promise<unknown>,done:()=>void){
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{await action();done();await refresh();}
    catch(error){setError(errorText(error));}
    finally{setBusy(false);}
  }
  function saveExpense(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget),get=(key:string)=>String(f.get(key)??'');
    const title=get('title').trim(),purchased=get('purchase')||null;
    if(!title){setError('Informe a descrição.');return;}
    const date=expenseDates(purchased,month);
    const values={title,category_id:get('category')||null};
    const financial={amount:Number(get('amount')),...date};
    const legacy=current&&current.origin!=='personal_expense';
    const editableAmount=!legacy||Number(current.settled)===0;
    const changes=legacy?{purchased_on:purchased,...(editableAmount?{amount:financial.amount}:{})}:financial;
    void execute(()=>current
      ? result(db.from('titles').update({...values,...changes})
          .eq('company_id',company).eq('id',current.id).eq('direction','out').select('id').single())
      : result(db.from('titles').insert({...values,...financial,company_id:company,direction:'out',origin:'personal_expense'})),
    ()=>{setEditor(undefined);setNotice('Gasto salvo.');});
  }
  function saveCategory(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget),name=String(f.get('name')).trim();
    if(!name){setError('Informe o nome da categoria.');return;}
    const values={name,color:String(f.get('color')),icon:String(f.get('icon'))};
    if(categories.some(c=>c.id!==currentCategory?.id&&c.name.toLocaleLowerCase('pt-BR')===name.toLocaleLowerCase('pt-BR'))){setError('Já existe uma categoria com esse nome.');return;}
    void execute(async()=>{
      if(currentCategory){await result(db.from('categories').update(values).eq('company_id',company).eq('id',currentCategory.id).select('id').single());return;}
      const created=await result<Category>(db.from('categories').insert({...values,company_id:company,direction:'out'}).select().single());
      if(editor){setJustCreated(created);setChosenCategory(created.id);}
    },()=>setCategoryEditor(undefined));
  }
  async function classify(t:Title,id:string){
    if(busy||!active.some(c=>c.id===id)||t.category_id===id)return;
    setBusy(true);setError('');setNotice('');
    setOverrides({[t.id]:{...t,category_id:id}});
    try{
      await result(db.from('titles').update({category_id:id}).eq('company_id',company).eq('id',t.id).eq('direction','out').select('id').single());
      await refresh();setNotice('Categoria atualizada.');
    }catch(error){setError(errorText(error));}
    finally{setOverrides({});setBusy(false);}
  }
  async function download(format:'csv'|'xlsx'){
    const matrix:ExportCell[][]=[['Descrição','Data da compra','Categoria','Valor'],...rows.map(t=>[
      t.title,t.purchased_on??null,categoryLabel(data,t.category_id),Number(t.amount)])];
    try{const name='Gastos - '+month.slice(0,7);if(format==='csv')exportCsv(name,matrix);else await exportXlsx(name,[{name:'Gastos',rows:matrix,currencyColumns:[3]}]);}
    catch(error){setError(errorText(error));}
  }
  const filterBy=(id:string)=>{setFilter(id);setPage(0);};
  const tabs=<nav className="desk-tabs" aria-label="Meus gastos">{([['overview','Visão geral'],['transactions','Transações'],['fixed','Contas fixas'],['bank','Contas conectadas']] as const).map(([id,label])=><button className="text" key={id} aria-current={section===id?'page':undefined} onClick={()=>setSection(id)}>{label}</button>)}</nav>;
  if(section==='fixed')return <>{tabs}<FixedBills {...{company,data,refresh,writable}}/></>;
  if(section==='bank')return <>{tabs}<BankConnections company={company}/><StatementImport company={company} onDone={refresh}/><ImportedTransactions {...{company,data}}/></>;
  if(section==='overview')return <>{tabs}<div className="summary-strip personal-kpis">{([
    ['Total gasto',brl(totals.total)],['Gastos',totals.rows.length],['Sem categoria',totals.rows.filter(t=>!t.category_id).length],
    ...(largest?[['Principal categoria',categoryLabel(data,largest[0])]]:[]),
  ]).map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div><Panel title="Distribuição por categoria"><ExpenseChart data={data} titles={totals.rows} onCategory={id=>{filterBy(id);setSection('transactions');}}/></Panel></>;
  return <>
    {tabs}
    <div className="summary-strip personal-kpis">{([
      ['Total gasto',brl(totals.total)],['Gastos',totals.rows.length],['Sem categoria',totals.rows.filter(t=>!t.category_id).length],
      ...(largest?[['Principal categoria',categoryLabel(data,largest[0])]]:[]),
    ]).map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <Panel title="Distribuição por categoria"><ExpenseChart data={data} titles={totals.rows} onCategory={filterBy}/></Panel>
    {writable&&<Panel title="Categorias" action={<button className="secondary" onClick={()=>{setError('');setCategoryEditor('new');}}><Plus size={15}/> Nova categoria</button>}>
      <div className="expense-filters">{active.map(c=><button className="secondary category-chip" key={c.id} draggable={!busy}
        title={'Arraste '+c.name+' para um gasto ou clique para editar'}
        onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/finance-category',c.id);setDragged(c.id);}}
        onDragEnd={()=>{setDragged(undefined);setTarget(undefined);}}
        onClick={()=>{setError('');setCategoryEditor(c);}}>
        <GripVertical size={14}/><VisualIcon id={c.icon} color={c.color} size={16}/>{c.name}</button>)}
        <button className="subtle" disabled={busy} onClick={()=>void execute(async()=>{
          const missing=initialCategories.map((name,i)=>({company_id:company,name,direction:'out',color:accents[i%accents.length],icon:initialIcons[i]}))
            .filter(({name})=>!categories.some(c=>c.name.toLocaleLowerCase('pt-BR')===name.toLocaleLowerCase('pt-BR')));
          if(missing.length)await result(db.from('categories').upsert(missing,{onConflict:'company_id,name,direction',ignoreDuplicates:true}));
        },()=>{})}>Adicionar categorias iniciais</button>
      </div>
      {categories.some(c=>c.archived)&&<details className="padded"><summary>Categorias arquivadas</summary>
        <div className="row-actions">{categories.filter(c=>c.archived).map(c=><button key={c.id} className="secondary"
          onClick={()=>{setError('');setCategoryEditor(c);}}>{c.name}</button>)}</div></details>}
    </Panel>}
    {error&&!editor&&!categoryEditor&&<p className="error" role="alert">{error}</p>}
    <Panel title="Despesas" action={<div className="row-actions">
      <button className="secondary" onClick={()=>void download('csv')}><Download size={15}/> CSV</button>
      <button className="secondary" onClick={()=>void download('xlsx')}><Download size={15}/> XLSX</button>
    </div>}>
      {writable&&<button className="expense-quick" onClick={()=>edit('new')}><span><Plus size={20}/></span><span><strong>Novo gasto</strong><small>Registre uma despesa em poucos segundos</small></span></button>}
      {notice&&<p className="toast" role="status">{notice}</p>}
      <div className="expense-filters">
        <input aria-label="Buscar gastos" placeholder="Buscar gastos" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
        <select aria-label="Categoria" value={filter} onChange={e=>filterBy(e.target.value)}>
          <option value="">Todas as categorias</option><option value="none">Não categorizados</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}{c.archived?' (arquivada)':''}</option>)}
        </select>
      </div>
      {!rows.length?<Empty title="Nenhum gasto encontrado"/>:<div className="table-wrap"><table className="personal-expense-table">
        <thead><tr>{['Descrição','Data','Categoria','Valor'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.slice(actualPage*25,actualPage*25+25).map(t=><tr key={t.id} className={target===t.id?'category-drop-target':undefined}
          onClick={writable?()=>edit(t):undefined}
          onDragOver={e=>{if(writable&&dragged){e.preventDefault();e.dataTransfer.dropEffect='move';setTarget(t.id);}}}
          onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))setTarget(undefined);}}
          onDrop={e=>{if(dragged){e.preventDefault();setTarget(undefined);setDragged(undefined);void classify(t,dragged);}}}>
          <td>{writable?<button type="button" className="text expense-edit" onClick={e=>{e.stopPropagation();edit(t);}}>{t.title}</button>:<strong>{t.title}</strong>}</td>
          <td>{t.purchased_on?fmtDate(t.purchased_on):'—'}</td><td><span className="category-cell">
            {t.category_id&&<VisualIcon id={categories.find(c=>c.id===t.category_id)?.icon} color={categories.find(c=>c.id===t.category_id)?.color} size={16}/>}
            {categoryLabel(data,t.category_id)}</span></td><td className="expense-value">{brl(t.amount)}</td>
        </tr>)}</tbody>
      </table></div>}
      {rows.length>25&&<Pagination page={actualPage+1} size={25} count={rows.length} onPage={n=>setPage(n-1)}/>}
    </Panel>
    {editor&&<Modal title={current?'Editar gasto':'Novo gasto'} onClose={()=>{if(!busy)setEditor(undefined);}}><form className="dialog-form" onSubmit={saveExpense}>
      <label className="field">Descrição<input name="title" required maxLength={160} autoFocus defaultValue={current?.title}/></label>
      <div className="fields-2">
        <label className="field">Valor<input name="amount" type="number" min=".01" max="999999999999.99" step=".01" required defaultValue={current?.amount}
          disabled={Boolean(current&&current.origin!=='personal_expense'&&Number(current.settled)>0)}/></label>
        <label className="field">Data da compra (opcional)<input name="purchase" type="date" max={today()} defaultValue={current?.purchased_on??''}/></label>
      </div>
      <label className="field">Categoria<select name="category" value={chosenCategory} onChange={e=>{
        if(e.target.value==='create-category'){setError('');setCategoryEditor('new');}else setChosenCategory(e.target.value);
      }}><option value="">Não categorizado</option>
        {categories.filter(c=>!c.archived||c.id===current?.category_id).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        <option value="create-category">+ Criar nova categoria</option></select></label>
      {error&&!categoryEditor&&<p className="error" role="alert">{error}</p>}
      <footer>{current&&(current.origin==='personal_expense'||Number(current.settled)===0)&&<button type="button" className="text danger" disabled={busy} onClick={()=>{
        if(window.confirm('Excluir este gasto da lista e dos totais?'))void execute(()=>result(db.from('titles')
          .update({status:'cancelled'}).eq('company_id',company).eq('id',current.id).select('id').single()),()=>{setEditor(undefined);setNotice('Gasto excluído.');});
      }}>Excluir gasto</button>}<button className="primary" disabled={busy}>{busy?'Salvando…':'Salvar gasto'}</button></footer>
    </form></Modal>}
    {categoryEditor&&createPortal(<Modal title={currentCategory?'Editar categoria':'Nova categoria'} onClose={()=>{if(!busy){setCategoryEditor(undefined);setError('');}}}><form className="dialog-form" onSubmit={saveCategory}>
      <label className="field">Nome<input name="name" required maxLength={80} defaultValue={currentCategory?.name}/></label>
      <div className="fields-2"><VisualFields initialColor={currentCategory?.color??accents[0]} initialIcon={currentCategory?.icon??'tag'}/></div>
      {error&&<p className="error" role="alert">{error}</p>}<footer>
        {currentCategory&&<button className="secondary" type="button" disabled={busy} onClick={()=>void execute(()=>result(db.from('categories')
          .update({archived:!currentCategory.archived}).eq('company_id',company).eq('id',currentCategory.id).select('id').single()),()=>setCategoryEditor(undefined))}>
          {currentCategory.archived?'Reativar categoria':'Arquivar categoria'}</button>}
        <button className="primary" disabled={busy}>Salvar categoria</button></footer>
    </form></Modal>,document.body)}
  </>;
}

export function PaySettings({company,terms,month,refresh,clock,workweek,rates}:{company:string;terms:PayTerm[];month:string;
  refresh:()=>void;clock?:Clock|null;workweek:number;rates:Data['rates']}){
  const [editing,setEditing]=useState(false),[mode,setMode]=useState<PayTerm['mode']>('fixed'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const current=payTermAt(terms,month);
  const rate=rates.filter(r=>r.professional_id===clock?.professional_id&&r.valid_from<=today()).sort((a,b)=>b.valid_from.localeCompare(a.valid_from))[0];
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError('');
    const f=new FormData(event.currentTarget);
    try{
      await result(db.rpc('save_personal_compensation',{c:company,effective:String(f.get('effective'))+'-01',pay_mode:mode,
        monthly:mode!=='hourly'&&f.get('salary')?Number(f.get('salary')):null,pay_day:mode==='fixed'&&f.get('payday')?Number(f.get('payday')):null,
        extra_rate:mode==='hourly'&&f.get('overtime')?Number(f.get('overtime')):null,
        hour_rate:f.get('hourly')?Number(f.get('hourly')):null,starts:f.get('starts'),ends:f.get('ends'),
        pause_minutes:f.has('pause')?Number(f.get('pause')):null,weekdays:f.getAll('weekday').reduce<number>((total,day)=>total+Number(day),0)}));
      refresh();setEditing(false);
    }catch(error){setError(errorText(error));}finally{setBusy(false);}
  }
  return <Panel title="Remuneração" action={<button className="secondary" onClick={()=>{setMode(current?.mode??'fixed');setError('');setEditing(!editing);}}>Nova vigência</button>}>
    <div className="padded pay-settings">
      <p>{current?.mode==='fixed'?brl(current.monthly_amount??0)+' por mês · desde '+monthLabel(current.valid_from):
        current?.mode==='variable'?'Renda variável'+(current.monthly_amount?' · estimativa mensal '+brl(current.monthly_amount):''):
        rate?brl(rate.hourly)+' por hora · jornada e dias habituais compartilhados com Horas trabalhadas.':'Remuneração ainda não configurada.'}</p>
      {editing&&<form className="history-edit" onSubmit={submit}>
        <label className="field">Tipo<select value={mode} onChange={e=>setMode(e.target.value as PayTerm['mode'])}>
          <option value="fixed">Salário mensal fixo</option><option value="hourly">Por hora</option><option value="variable">Renda variável</option></select></label>
        <label className="field">Início da vigência<input name="effective" type="month" min={today().slice(0,7)} required defaultValue={(current?shifted(today(),1):today()).slice(0,7)}/></label>
        {mode==='fixed'&&<><label className="field">Valor mensal<input name="salary" type="number" min=".01" step=".01" required defaultValue={current?.monthly_amount??undefined}/></label>
          <label className="field">Dia habitual<input name="payday" type="number" min="1" max="31" defaultValue={current?.payday??undefined}/></label></>}
        {mode==='hourly'&&<>
          <label className="field">Valor da hora<input name="hourly" type="number" min=".01" step=".01" required defaultValue={rate?.hourly}/></label>
          <label className="field">Valor da hora extra (opcional)<input name="overtime" type="number" min="0" step=".01" defaultValue={current?.overtime_rate??undefined}/></label>
          <label className="field">Entrada<input name="starts" type="time" required defaultValue={clock?.entry_at?.slice(0,5)??'07:30'}/></label>
          <label className="field">Saída<input name="ends" type="time" required defaultValue={clock?.exit_at?.slice(0,5)??'16:30'}/></label>
          <label className="field">Intervalo (min)<input name="pause" type="number" required min="0" max="1439" defaultValue={clock?.interval_minutes??60}/></label>
          <fieldset><legend>Dias habituais</legend><div className="day-checks">{['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map((day,i)=><label key={day}>
            <input name="weekday" type="checkbox" value={1<<i} defaultChecked={Boolean(workweek&(1<<i))}/>{day}</label>)}</div></fieldset>
        </>}
        {mode==='variable'&&<label className="field">Estimativa mensal (opcional)<input name="salary" type="number" min=".01" step=".01" defaultValue={current?.mode==='variable'?current.monthly_amount??undefined:undefined}/></label>}
        <button className="primary" disabled={busy}>Salvar vigência</button>
      </form>}
      {terms.length>0&&<details><summary>Histórico de vigências</summary><Table compact headers={['A partir de','Tipo','Valor mensal','Dia habitual']}
        rows={terms.map(term=>[monthLabel(term.valid_from),term.mode==='fixed'?'Fixo':term.mode==='hourly'?'Por hora':'Variável',term.monthly_amount===null?'—':brl(term.monthly_amount),term.payday??'—'])}/></details>}
      {error&&<p className="error" role="alert">{error}</p>}
    </div>
  </Panel>;
}

export function PersonalSummary({data,range,clock,dayStatuses,workweek,terms,display,navigate,open,holidays,historicalDays,reminders,company,writable,refresh,income}:{data:Data;range:Range;clock?:Clock|null;dayStatuses?:DayStatus[];
  workweek:number;terms:PayTerm[];display:string;navigate:(route:string,day?:string)=>void;holidays:PersonalHoliday[];historicalDays:string[];
  reminders:Reminder[];company:string;writable:boolean;refresh:()=>Promise<unknown>;open:Open;income:IncomeData}){
  const [receipt,setReceipt]=useState<Title|'new'|'salary'>(),[receiptHistory,setReceiptHistory]=useState(false);
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  const [sourceReceipt,setSourceReceipt]=useState(false);
  const [showSalary,setShowSalary]=useState(false);
  const [showMetrics,setShowMetrics]=useState(false);
  const expenses=realizedSpending(data.titles,range.start,range.end),economy=savings(data.moves,range.start,range.end);
  const month=range.end.slice(0,7)+'-01', term=payTermAt(terms,month);
  const forecasts=sourceForecast(income,month,data.work);
  const linkedWithoutTerm=!forecasts.length&&income.sources.some(s=>s.active&&s.shared_company_id&&s.starts_on<=lastDay(month));
  const previousMonth=shifted(month,-1), previous=realizedSpending(data.titles,previousMonth,lastDay(previousMonth));
  const work=data.work.filter(w=>(!clock||w.professional_id===clock.professional_id)&&w.day>=month&&w.day<=lastDay(month));
  const plan=clock&&dayStatuses?Array.from({length:Number(lastDay(month).slice(8))},(_,i)=>month.slice(0,8)+String(i+1).padStart(2,'0'))
    .filter(day=>(holidayName(day,holidays)?worksOnHoliday(day,holidays):workweek&(1<<new Date(day+'T12:00:00Z').getUTCDay()))&&
      !work.some(w=>w.day===day)&&!dayStatuses.some(s=>s.day===day)&&!historicalDays.includes(day)):null;
  const rates=data.rates.filter(r=>r.professional_id===clock?.professional_id);
  const ratesForDays=plan?.map(day=>rates.filter(r=>r.valid_from<=day).sort((a,b)=>b.valid_from.localeCompare(a.valid_from))[0]);
  const toMinute=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3,5));
  const usualHours=clock?((toMinute(clock.exit_at)-toMinute(clock.entry_at)+1440)%1440-clock.interval_minutes)/60:0;
  const hoursWorked=work.length?sum(work,w=>w.total_hours):null;
  const gross=term?.mode==='variable'?(term.monthly_amount==null?null:Number(term.monthly_amount)):
    term?.mode==='fixed'?Number(term.monthly_amount):ratesForDays&&ratesForDays.every(Boolean)&&(rates.length||work.length)?
    sum(work,w=>{
      const rate=rates.filter(r=>r.valid_from<=w.day).sort((a,b)=>b.valid_from.localeCompare(a.valid_from))[0];
      return term?.overtime_rate!=null&&rate?hourlyGross(Number(w.total_hours),Number(w.extra),Number(rate.hourly),term.overtime_rate):w.gross;
    })+sum(ratesForDays,r=>usualHours*Number(r.hourly)):null;
  const salaryIds=new Set(data.titles.filter(t=>t.direction==='in'&&t.origin!=='personal_extra'&&(t.payroll_professional_id||/^sal[áa]rio\b/i.test(data.categories.find(c=>c.id===t.category_id)?.name??'')||/^sal[áa]rio\b/i.test(t.title))).map(t=>t.id));
  const salaryTitles=data.titles.filter(t=>salaryIds.has(t.id)&&t.competence===month&&t.status!=='cancelled');
  const pendingSalary=salaryTitles.find(t=>Number(t.outstanding)>0);
  const salarySettled=salaryTitles.some(t=>Number(t.settled)>0);
  const actual=actualReceipts(data,range);
  const extras=actual.records.filter(r=>r.title.origin==='personal_extra').map(r=>r.title).sort((a,b)=>b.due.localeCompare(a.due));
  const extrasTotal=centsTotal(extras,t=>t.amount);
  const regular=actual.records.filter(r=>r.title.income_source_id||salaryIds.has(r.title.id));
  const received=regular.length?centsTotal(regular,r=>r.amount):null;
  const projected=forecasts.length?forecasts.every(f=>f.net!==null)?centsTotal(forecasts,f=>f.net??0):null:linkedWithoutTerm?null:gross;
  const currentBalance=range.start<=today()?bankBalance(data,range.end<today()?range.end:today()):null;
  const resultMonth=actual.total!==null||expenses.rows.length?(actual.total??0)-expenses.total:null;
  const booked=bankBalance(data,today());
  const commitmentTotals=data.titles.filter(t=>isAgendaCommitment(t)&&t.due<=range.end);
  const projectedBalance=booked!==null&&range.end>=today()?booked+sum(commitmentTotals,t=>Number(t.outstanding)*(t.direction==='in'?1:-1)):null;
  const stats:[string,number|null,boolean][]=[
    [forecasts.length||linkedWithoutTerm?'Salário líquido previsto':term?.mode==='fixed'?'Remuneração prevista':term?.mode==='variable'?'Renda prevista · estimativa':'Renda bruta prevista',projected,true],
    ['Salário recebido',received,true],
    ['Recebimentos extras',extras.length?extrasTotal:null,true],
    ['Receitas realizadas',actual.total,true],['Gastos do mês',expenses.rows.length?expenses.total:null,true],
    ['Economia líquida',economy.count?economy.net:null,true],['Resultado registrado',resultMonth,true],
    ['Saldo disponível',currentBalance,true],['Projeção com compromissos',projectedBalance,true],
  ];
  if(clock){stats.push(['Horas registradas',hoursWorked,false]);if(term?.mode!=='fixed'||forecasts.some(f=>f.hours!==null))
    stats.push(['Horas previstas',forecasts.some(f=>f.hours!==null)?centsTotal(forecasts,f=>f.hours??0):plan?plan.length*usualHours+(hoursWorked??0):null,false]);}
  const commitments=data.titles.filter(t=>t.direction==='out'&&isAgendaCommitment(t)).map(t=>({
    id:t.id,day:t.due,label:t.title,event_amount:t.outstanding,event_kind:'payment',repeat_rule:'none',done:false,
  }));
  const {upcoming,overdue}=paymentWindow([...reminders,...commitments],today());
  const goals=data.reserves.filter(r=>r.active).sort((a,b)=>Number(b.balance)-Number(a.balance)).slice(0,3);
  const activeReceipt=typeof receipt==='object'?receipt:undefined;
  async function saveReceipt(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(saving)return;setSaving(true);setError('');
    const f=new FormData(event.currentTarget),salary=receipt==='salary',title=salary?'Salário':String(f.get('title')).trim(),due=String(f.get('day'));
    try{
      if(!title)throw new Error('Informe a descrição.');
      const values={title,amount:Number(f.get('amount')),due,competence:salary?month:due.slice(0,7)+'-01',category_id:f.get('category')||null};
      if(activeReceipt)await result(db.from('titles').update(values).eq('company_id',company).eq('id',activeReceipt.id).eq('origin','personal_extra').select('id').single());
      else await result(db.from('titles').insert({...values,company_id:company,direction:'in',origin:salary?'personal_salary':'personal_extra'}));
      setReceipt(undefined);await refresh();
    }catch(e){setError(errorText(e));}finally{setSaving(false);}
  }
  return <>
    <div className="personal-greeting"><div><strong>Olá, {display.split(' ')[0]}</strong><p>{monthLabel(month)}</p></div>
      <div className="row-actions">{writable&&<button className="secondary" title="Registre valores além do salário, como trabalhos extras, bônus, presentes ou rendimentos."
        onClick={()=>{setError('');setReceipt('new');}}>Registrar recebimento extra</button>}
      {writable&&month<=today()&&forecasts.length>0&&<button className="secondary" onClick={()=>setSourceReceipt(true)}>Confirmar salário</button>}
      {writable&&month<=today()&&!linkedWithoutTerm&&!forecasts.length&&term?.mode!=='variable'&&(pendingSalary||(!salarySettled&&gross!==null&&gross>0))&&<button className="secondary" onClick={()=>{
        if(pendingSalary)open({kind:'cash',operation:'settle',item:pendingSalary});
        else{setError('');setReceipt('salary');}
      }}>Confirmar salário</button>}
      <button className="secondary" onClick={()=>navigate('finance-ai/compra')}>Simular compra</button></div></div>
    <div id="summary-indicators" className="summary-strip personal-kpis summary-financial" data-expanded={showMetrics}>{stats.map(([name,value,isMoney])=><div key={name}
      data-core={['Salário líquido previsto','Gastos do mês','Economia líquida','Saldo disponível'].includes(name)}
      data-tone={value===null?undefined:value<0||name==='Gastos do mês'?'expense':name==='Economia líquida'?'savings':
        ['Receitas realizadas','Salário recebido','Recebimentos extras'].includes(name)?'income':undefined}
      className={['Salário líquido previsto','Economia líquida','Saldo disponível'].includes(name)?'soft-glow':undefined}>
      {name==='Recebimentos extras'?<button className="text summary-drill" onClick={()=>setReceiptHistory(true)}><span>{name}</span>
        <strong>{value===null?'—':brl(value)}</strong></button>:
        name==='Salário líquido previsto'&&forecasts.length?<button className="text summary-drill" aria-expanded={showSalary}
          title="Estimativa calculada com base nas horas previstas e nos descontos configurados para o mês." onClick={()=>setShowSalary(!showSalary)}>
          <IndicatorLabel name={name}/><strong>{value===null?'—':brl(value)}</strong></button>:<><IndicatorLabel name={name}/>
        <strong>{value===null?'—':isMoney?brl(value):value.toLocaleString('pt-BR')+' h'}</strong>
        {name==='Saldo disponível'&&value===null&&<small>Saldo inicial não informado</small>}
        {name==='Salário líquido previsto'&&value===null&&<small>Competência a configurar</small>}</>}
    </div>)}</div>
    <button type="button" className="secondary summary-more" aria-expanded={showMetrics} aria-controls="summary-indicators"
      onClick={()=>setShowMetrics(value=>!value)}>{showMetrics?'Mostrar menos indicadores':'Ver todos os indicadores'}</button>
    {showSalary&&<SalaryComposition forecasts={forecasts} onSettings={()=>navigate('perfil',month)}/>}
    <div className="personal-dashboard">
      <Panel variant="chart" title="Gastos por categoria" sub={previous.rows.length&&expenses.rows.length?'Mês anterior '+brl(previous.total):monthLabel(month)}>
        <ExpenseChart data={data} titles={expenses.rows} onCategory={id=>navigate('movimentacoes/'+id)}/></Panel>
      <Panel variant="chart" title="Economia mensal"><FinancialChart rows={savingSeries(data.moves,month)} labels={['Aportes menos retiradas']} compact line/></Panel>
      <Panel variant="goal" title="Caixinhas e metas" action={<button className="subtle" onClick={()=>navigate('caixinhas')}>Ver caixinhas</button>}>
        <div className="padded savings-trend">{goals.map(r=><div key={r.id}><span>{r.name}</span>{Number(r.target)>0&&
          <progress className="reserve-progress" max={Number(r.target)} value={Number(r.balance)} aria-label={'Meta de '+r.name}/>}<strong>{brl(r.balance)}</strong></div>)}
          {!goals.length&&<p>Nenhuma caixinha cadastrada.</p>}</div></Panel>
      <Panel variant={overdue.length?'alert':'info'} title="Próximos pagamentos" action={<button className="subtle" onClick={()=>navigate('calendario')}>Abrir agenda</button>}>
        <div className="padded personal-upcoming">{upcoming.map(({event,day},index)=>{
          const days=Math.round((Date.parse(day)-Date.parse(today()))/86400000);
          return <button key={event.id+day} className={index===0?'next-payment':undefined} onClick={()=>navigate('calendario',day)}>
            <span>{fmtDate(day)} · {days===0?'Hoje':days===1?'Amanhã':days+' dias'}</span><strong>{event.label}</strong><span>{event.event_amount!=null?brl(event.event_amount):'—'}</span></button>;
          })}
          {!upcoming.length&&<p>Nenhum pagamento agendado.</p>}
          {!!overdue.length&&<><strong>Vencidos</strong>{overdue.map(({event,day})=><button key={event.id+day} onClick={()=>navigate('calendario',day)}>
            <span>{fmtDate(day)}</span><strong>{event.label}</strong><span>{event.event_amount!=null?brl(event.event_amount):'—'}</span></button>)}</>}
          {term?.mode==='fixed'&&term.payday&&<p>Salário previsto para {fmtDate(dueInMonth(month.slice(0,8)+String(term.payday).padStart(2,'0'),0))}.</p>}
        </div></Panel>
    </div>
    {sourceReceipt&&<IncomeReceiptEditor {...{company,month,income,data,refresh}} close={()=>setSourceReceipt(false)}/>}
    {receiptHistory&&!receipt&&<Modal title="Recebimentos extras do mês" onClose={()=>setReceiptHistory(false)}>
      <div className="dialog-form">{extras.length?extras.map(t=><button className="secondary" key={t.id} disabled={!writable}
        onClick={()=>{setError('');setReceipt(t);}}>{fmtDate(t.due)} · {t.title} · {brl(t.amount)}</button>):<Empty title="Nenhum recebimento extra"/>}</div>
    </Modal>}
    {receipt&&<Modal title={receipt==='salary'?'Confirmar recebimento do salário':activeReceipt?'Editar recebimento extra':'Registrar recebimento extra'} onClose={()=>{if(!saving)setReceipt(undefined);}}>
      <form className="dialog-form" onSubmit={e=>void saveReceipt(e)}>
        {receipt==='salary'?<p>Competência de {monthLabel(month)}</p>:<label className="field">Descrição<input name="title" required maxLength={160} defaultValue={activeReceipt?.title}/></label>}
        <div className="fields-2"><label className="field">Valor recebido<input name="amount" required type="number" min=".01" step=".01"
          defaultValue={receipt==='salary'&&term?.mode==='fixed'?gross??undefined:activeReceipt?.amount}/></label>
          <label className="field">Data do recebimento<input name="day" required type="date" max={today()} defaultValue={activeReceipt?.due??today()}/></label></div>
        {receipt!=='salary'&&<label className="field">Categoria<select name="category" defaultValue={activeReceipt?.category_id??''}><option value="">Sem categoria</option>
          {data.categories.filter(c=>c.direction==='in'&&!c.archived).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        {error&&<p className="error" role="alert">{error}</p>}<footer><button className="primary" disabled={saving}>Salvar recebimento</button></footer>
      </form>
    </Modal>}
  </>;
}
