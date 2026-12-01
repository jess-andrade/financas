import {useState,type ReactNode} from 'react';
import {ArrowDownLeft,ArrowUpRight,CalendarDays,ChevronLeft,ChevronRight,Clock3,Download,Plus,Search,Vault} from 'lucide-react';
import {brl,csv,db,fmtDate,isAdmin,lastDay,monthLabel,nameOf,result,shifted,sum,today,type Data,type Member,type Title} from './data';
import type {Dialog} from './forms';
import {kinds,searchable,states,type Operation} from './operations';
import {overview} from './overview';
import Pages from './pages';
import {Empty,Modal,Pagination,Panel,Table,inRange,type Range} from './ui';

export type Open=(d:Dialog)=>void;
export const tableTabs=[['payables','Contas a pagar'],['receivables','Contas a receber'],['work','Horas trabalhadas'],
  ['payroll','Remunerações'],['deductions','Abatimentos'],['reserves','Caixinhas'],['activity','Movimentações']] as const;
export const settingsTabs=[['settings','Espaço de trabalho'],['categories','Categorias'],['accounts','Contas'],['recurring','Recorrências'],
  ['settings-reserves','Tipos de caixinha'],['preferences','Preferências']] as const;
export const newBtn=(text:string,action:()=>void)=><button className="primary" onClick={action}><Plus size={17}/>{text}</button>;
const editBtn=(text:string,action:()=>void)=><button className="subtle" onClick={action}>{text}</button>;
const badge=(value:string)=><span className={'badge '+value}>{states[value]??value}</span>;
const name=(value:string)=>value||'—';
const renderAmount=(value:Operation['amount'])=>value===null?'—':brl(value);
type Quick={title:string;action:Dialog;icon:typeof Plus};
function shortcuts(date?:string):Quick[]{return [
  {title:'Nova conta a pagar',action:{kind:'title',direction:'out',date},icon:ArrowUpRight},
  {title:'Nova conta a receber',action:{kind:'title',direction:'in',date},icon:ArrowDownLeft},
  {title:'Novo depósito',action:{kind:'move',operation:'deposit',date},icon:Vault},
  {title:'Nova hora trabalhada',action:{kind:'work',date},icon:Clock3},
];}
function Shortcuts({open,date}:{open:Open;date?:string}){
  return <div className="shortcut-list">{shortcuts(date).map(({title,action,icon:Icon})=><button className="secondary" key={title} onClick={()=>open(action)}><Icon size={17}/>{title}</button>)}</div>;
}
function OperationAction({row,open,details}:{row:Operation;open:Open;details:(r:Operation)=>void}){
  if(row.title&&!row.cash)return <div className="row-actions">
    {editBtn('Editar',()=>open({kind:'title',direction:row.title!.direction,item:row.title}))}
    {editBtn('Detalhes',()=>open({kind:'entry',item:row.title!}))}
  </div>;
  return <div className="row-actions">{row.work&&editBtn('Editar',()=>open({kind:'work',item:row.work}))}
    {editBtn('Detalhes',()=>details(row))}</div>;
}

function OperationDetail({row,open,close,data,member,refresh}:{row:Operation;open:Open;close:()=>void;data:Data;member:Member;refresh:()=>void}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function cancelWork(){
    if(!row.work||!window.confirm('Cancelar este registro de horas?'))return;
    setBusy(true);
    try{
      await result(db.from('work_entries').update({cancelled:true}).eq('company_id',member.company_id).eq('id',row.work.id).select('id').single());
      refresh();close();
    }catch(e){setError(e instanceof Error?e.message:'Não foi possível cancelar.');}
    finally{setBusy(false);}
  }
  return <Modal title={kinds[row.kind]} onClose={close} side><div className="entry-details">
    <strong>{row.description}</strong>
    <dl><dt>Data</dt><dd>{fmtDate(row.day)}</dd><dt>Valor</dt><dd>{renderAmount(row.amount)}</dd><dt>Status</dt><dd>{badge(row.status)}</dd>
      <dt>Categoria</dt><dd>{name(row.category)}</dd><dt>Responsável</dt><dd>{name(row.responsible)}</dd>
      {row.cash&&<><dt>Origem</dt><dd>{nameOf(data.accounts,row.cash.source_id)}</dd><dt>Destino</dt><dd>{nameOf(data.accounts,row.cash.destination_id)}</dd></>}</dl>
    {row.notes&&<p>{row.notes}</p>}
    <div className="row-actions">
      {row.title&&editBtn('Abrir conta',()=>{close();open({kind:'entry',item:row.title!});})}
      {row.cash&&row.status!=='reversed'&&row.cash.kind!=='reversal'&&editBtn('Estornar',()=>{close();open({kind:'cash',operation:'reversal',entry:row.cash});})}
      {row.move&&isAdmin(member)&&editBtn('Ajustar caixinha',()=>{close();open({kind:'move',operation:'adjustment',id:row.move!.destination_id??row.move!.source_id??undefined});})}
      {row.reminder&&member.role!=='viewer'&&<>
        <button className="secondary" onClick={()=>{close();open({kind:'reminder',item:row.reminder,date:row.reminder!.day,occurrence:row.day});}}>Editar lembrete</button>
        <button className="secondary" onClick={async()=>{
          try{await result(db.from('reminders').update({done:!row.reminder!.done}).eq('company_id',member.company_id).eq('id',row.reminder!.id)
            .eq('revision',row.reminder!.revision).select('id').single());refresh();close();}
          catch(e){setError(e instanceof Error?e.message:'Falha ao atualizar.');}}}>{row.reminder.done?'Reabrir lembrete':'Concluir lembrete'}</button>
        <button className="text danger" onClick={async()=>{
          if(!window.confirm(row.reminder!.repeat_rule!=='none'?'Excluir o lembrete e todas as ocorrências da série?':'Excluir este lembrete?'))return;
          try{await result(db.from('reminders').delete().eq('company_id',member.company_id).eq('id',row.reminder!.id)
            .eq('revision',row.reminder!.revision).select('id').single());refresh();close();}
          catch(e){setError(e instanceof Error?e.message:'Falha ao excluir.');}
        }}>Excluir lembrete</button>
        {row.reminder.repeat_rule!=='none'&&(['once','future'] as const).map(scope=><button key={scope} className="text danger" onClick={async()=>{
          if(!window.confirm(scope==='once'?'Excluir somente esta ocorrência?':'Excluir esta ocorrência e as próximas?'))return;
          try{
            await result(db.rpc('edit_reminder_occurrence',{c:member.company_id,reminder:row.reminder!.id,expected:row.reminder!.revision,occurrence:row.day,scope}));
            refresh();close();
          }catch(e){setError(e instanceof Error?e.message:'Falha ao excluir a ocorrência.');}
        }}>{scope==='once'?'Excluir somente esta':'Excluir esta e próximas'}</button>)}
      </>}
      {row.work&&member.role!=='viewer'&&<><button className="secondary" onClick={()=>{close();open({kind:'work',item:row.work});}}>Editar horas</button>
        <button className="subtle danger" disabled={busy} onClick={()=>void cancelWork()}>Cancelar horas</button></>}
    </div>{error&&<p className="error" role="alert">{error}</p>}
  </div></Modal>;
}

export function Summary({data,rows,range,open,details,navigate}:{data:Data;rows:Operation[];range:Range;open:Open;details:(r:Operation)=>void;navigate:(page:string)=>void}){
  const s=overview(data,range);
  const openTitles=data.titles.filter(t=>t.status!=='cancelled'&&Number(t.outstanding)>0);
  const recent=rows.filter(r=>inRange(r.day,range)).sort((a,b)=>b.day.localeCompare(a.day)).slice(0,6);
  const upcoming=openTitles.filter(t=>t.due>=today()).sort((a,b)=>a.due.localeCompare(b.due)).slice(0,5);
  const numbers=[['Saldo disponível',data.accounts.length?sum(data.accounts,a=>a.balance)-sum(data.reserves,r=>r.balance):null],['Receitas realizadas',s.receipts],['Despesas realizadas',s.payments],
    ['Contas a pagar',sum(openTitles.filter(t=>t.direction==='out'),t=>t.outstanding)],
    ['Contas a receber',sum(openTitles.filter(t=>t.direction==='in'),t=>t.outstanding)]] as const;
  return <>
    <section className="summary-strip financial-summary" aria-label="Indicadores financeiros">{numbers.map(([label,value])=><div key={label}>
      <span>{label}</span><strong>{value===null?'Não informado':brl(value)}</strong></div>)}</section>
    <Shortcuts open={open}/>
    <div className="summary-context">
      <Panel title="Previsão do período"><dl className="summary-forecast padded">
        <div><dt>Receitas previstas</dt><dd>{s.forecast.some(t=>t.direction==='in')?brl(s.income):'Sem registros'}</dd></div>
        <div><dt>Despesas previstas</dt><dd>{s.forecast.some(t=>t.direction==='out')?brl(s.outgoing):'Sem registros'}</dd></div>
        <div><dt>Reservado em caixinhas</dt><dd>{data.reserves.length?brl(sum(data.reserves,r=>r.balance)):'Sem caixinhas'}</dd></div>
      </dl></Panel>
      <Panel title="Próximos compromissos" action={editBtn('Abrir calendário',()=>navigate('calendario'))}>
        <Table compact headers={['Vencimento','Compromisso','Em aberto']} empty="Nenhum próximo vencimento" rows={upcoming.map(t=>[
          fmtDate(t.due),<button type="button" className="text" onClick={()=>open({kind:'entry',item:t})}>{t.title}</button>,brl(t.outstanding)])}/>
      </Panel>
    </div>
    <Panel title="Últimos lançamentos" sub="No período selecionado" action={editBtn('Ver lançamentos',()=>navigate('lancamentos'))}>
      <Table headers={['Data','Descrição','Tipo','Valor','Status','']} rows={recent.map(r=>[fmtDate(r.day),r.description,kinds[r.kind],
        renderAmount(r.amount),badge(r.status),<OperationAction row={r} open={open} details={details}/>])}/>
    </Panel>
    <Panel title="Caixinhas" sub={brl(sum(data.reserves,r=>r.balance))+' em reservas registradas'} action={editBtn('Ver caixinhas',()=>navigate('caixinhas'))}>
      <Table headers={['Caixinha','Objetivo','Saldo atual']} rows={data.reserves.filter(r=>r.active||Number(r.balance)!==0).map(r=>[
        <span className="box-name"><i style={{background:r.color}}/>{r.name}</span>,name(r.purpose),brl(r.balance)])}/>
    </Panel>
  </>;
}

type Column<R>={label:string;show:(r:R)=>ReactNode;value?:(r:R)=>string|number};
type Filter<R>={label:string;value:(r:R)=>string;display?:(value:string)=>string};
function Grid<R>({title,records,columns,filters=[],actions,toolbar,empty}:{title:string;records:R[];columns:Column<R>[];filters?:Filter<R>[];
  actions?:(r:R)=>ReactNode;toolbar?:ReactNode;empty?:string}){
  const [query,setQuery]=useState(''),[page,setPage]=useState(1),[filterValues,setFilterValues]=useState<Record<string,string>>({});
  const [order,setOrder]=useState<{column:number;desc:boolean}>();
  const matches=records.filter(r=>{
    const values=[...columns.flatMap(c=>c.value?[String(c.value(r))]:[]),...filters.flatMap(f=>[f.display?.(f.value(r))??f.value(r)])];
    return values.some(v=>searchable(v).includes(searchable(query.trim())))&&filters.every(f=>!filterValues[f.label]||f.value(r)===filterValues[f.label]);
  });
  const ordered=order?[...matches].sort((a,b)=>{
    const get=columns[order.column].value!;
    const x=get(a),y=get(b);
    return (typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'pt-BR'))*(order.desc?-1:1);
  }):matches;
  const size=12,current=Math.min(page,Math.max(1,Math.ceil(ordered.length/size)));
  return <Panel title={title} sub={ordered.length+(ordered.length===1?' registro':' registros')} action={toolbar}>
    <div className="filters desk-filters"><label className="search-field"><Search size={17}/><input aria-label={'Buscar em '+title} placeholder="Buscar na tabela"
      value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label>
      {filters.map(f=><label className="filter" key={f.label}><span>{f.label}</span><select value={filterValues[f.label]??''} onChange={e=>{
        setFilterValues({...filterValues,[f.label]:e.target.value});setPage(1);
      }}><option value="">Todos</option>{[...new Set(records.map(f.value).filter(Boolean))].sort((a,b)=>(f.display?.(a)??a).localeCompare(f.display?.(b)??b,'pt-BR'))
        .map(v=><option key={v} value={v}>{f.display?.(v)??v}</option>)}</select></label>)}
      <button className="secondary export" onClick={()=>csv(searchable(title).replaceAll(' ','-'),columns.map(c=>c.label),
        ordered.map(r=>columns.map(c=>c.value?.(r)??'')))}><Download size={16}/> CSV</button>
    </div>
    <Table sticky empty={empty??'Nenhum registro encontrado'} headers={[...columns.map((c,i)=>({
      label:c.label,sort:c.value?()=>setOrder({column:i,desc:order?.column===i?!order.desc:false}):undefined,
      direction:order?.column===i?(order.desc?'descending':'ascending') as 'descending'|'ascending':undefined,
    })),...(actions?['']:[])]} rows={ordered.slice((current-1)*size,current*size).map(r=>[...columns.map(c=>c.show(r)),...(actions?[actions(r)]:[])])}/>
    <Pagination page={current} count={ordered.length} size={size} onPage={setPage}/>
  </Panel>;
}
const textColumn=<R,>(label:string,get:(item:R)=>string):Column<R>=>({label,show:r=>name(get(r)),value:get});
const dateColumn=<R,>(label:string,get:(item:R)=>string):Column<R>=>({label,show:r=>fmtDate(get(r)),value:get});
const moneyColumn=<R,>(label:string,get:(item:R)=>number|string|null):Column<R>=>({label,show:r=>renderAmount(get(r)),value:r=>get(r)===null?'':Number(get(r))});
const statusColumn=<R,>(get:(item:R)=>string):Column<R>=>({label:'Status',show:r=>badge(get(r)),value:r=>states[get(r)]??get(r)});
const opFilters:Filter<Operation>[]=[{label:'Tipo',value:r=>r.kind,display:v=>kinds[v as keyof typeof kinds]},
  {label:'Status',value:r=>r.status,display:v=>states[v]??v},{label:'Responsável',value:r=>r.responsible},
  {label:'Categoria',value:r=>r.category}];
const opColumns:Column<Operation>[]=[dateColumn('Data',r=>r.day),textColumn('Descrição',r=>r.description),textColumn('Tipo',r=>kinds[r.kind]),
  textColumn('Categoria',r=>r.category),moneyColumn('Valor',r=>r.amount),statusColumn(r=>r.status),
  textColumn('Responsável',r=>r.responsible),textColumn('Observação',r=>r.notes)];
export function Entries({rows,range,open,details,movements=false}:{rows:Operation[];range:Range;open:Open;details:(r:Operation)=>void;movements?:boolean}){
  const records=rows.filter(r=>inRange(r.day,range)&&(!movements||r.cash||r.move)).sort((a,b)=>b.day.localeCompare(a.day));
  return <Grid title={movements?'Movimentações':'Todos os lançamentos'} records={records} columns={opColumns} filters={opFilters}
    toolbar={movements&&newBtn('Nova movimentação',()=>open({kind:'quick'}))}
    actions={r=><OperationAction row={r} open={open} details={details}/>}/>;
}

function TitleTables({direction,data,range,open,refresh,member}:{direction:'in'|'out';data:Data;range:Range;open:Open;refresh:()=>void;member:Member}){
  const [editing,setEditing]=useState<string>(),[value,setValue]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const records=data.titles.filter(t=>t.direction===direction&&inRange(t.due,range)).sort((a,b)=>a.due.localeCompare(b.due));
  const cat=(t:Title)=>nameOf(data.categories,t.category_id);
  const owner=(t:Title)=>data.members.find(m=>m.user_id===t.responsible)?.name??data.professionals.find(p=>p.user_id===t.responsible)?.name??'';
  async function update(item:Title){
    const title=value.trim();
    if(!title||busy)return;
    setBusy(true);setError('');
    try{
      await result(db.from('titles').update({title}).eq('company_id',member.company_id).eq('id',item.id).select('id').single());
      refresh();setEditing(undefined);
    }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{setBusy(false);}
  }
  const columns:Column<Title>[]=[{label:'Descrição',value:t=>t.title,show:t=>editing===t.id?
    <form className="inline-edit" onSubmit={e=>{e.preventDefault();void update(t);}}>
      <input autoFocus aria-label="Descrição do lançamento" value={value} onChange={e=>setValue(e.target.value)} required maxLength={160}/>
      <button className="primary" disabled={busy}>Salvar</button><button className="text" type="button" disabled={busy} onClick={()=>setEditing(undefined)}>Cancelar</button>
    </form>:<><strong>{t.title}</strong>{t.party&&<small>{t.party}</small>}</>},
    dateColumn('Vencimento',t=>t.due),textColumn('Categoria',cat),moneyColumn('Valor',t=>t.amount),moneyColumn('Em aberto',t=>t.outstanding),
    statusColumn(t=>t.payment_status),textColumn('Responsável',owner),textColumn('Observação',t=>t.notes)];
  return <>{error&&<p className="error" role="alert">{error}</p>}
    <Grid title={direction==='in'?'Contas a receber':'Contas a pagar'} records={records} columns={columns}
      filters={[{label:'Status',value:t=>t.payment_status,display:v=>states[v]??v},{label:'Categoria',value:cat},{label:'Responsável',value:owner}]}
      toolbar={newBtn(direction==='in'?'Nova conta a receber':'Nova conta a pagar',()=>open({kind:'title',direction}))}
      actions={t=><div className="row-actions">
      {member.role!=='viewer'&&t.status!=='cancelled'&&editBtn('Editar nome',()=>{setEditing(t.id);setValue(t.title);setError('');})}
        {editBtn('Detalhes',()=>open({kind:'entry',item:t}))}
      </div>}/>
  </>;
}

export type DeskProps={page:string;data:Data;range:Range;member:Member;open:Open;refresh:()=>void};
export function Tables(props:DeskProps&{rows:Operation[];details:(r:Operation)=>void}){
  const {page,data,range,member,open,rows,details}=props;
  const person=(id:string)=>nameOf(data.professionals,id);
  if(page==='payables'||page==='receivables')return <TitleTables {...props} direction={page==='payables'?'out':'in'}/>;
  if(page==='activity')return <Entries {...{rows,range,open,details}} movements/>;
  if(page==='work')return <Grid<Data['work'][number]> title="Horas trabalhadas" records={data.work.filter(w=>inRange(w.day,range)).sort((a,b)=>b.day.localeCompare(a.day))}
    columns={[textColumn('Profissional',r=>person(r.professional_id)),dateColumn('Data',r=>r.day),
      textColumn('Dia da semana',r=>new Intl.DateTimeFormat('pt-BR',{weekday:'long',timeZone:'UTC'}).format(new Date(r.day+'T12:00:00Z'))),
      textColumn('Entrada',r=>r.started_at?.slice(0,5)??''),textColumn('Intervalo',r=>r.break_minutes==null?'':r.break_minutes+' min'),
      textColumn('Saída',r=>r.ended_at?.slice(0,5)??''),
      {label:'Horas',show:r=>Number(r.total_hours).toLocaleString('pt-BR')+' h',value:r=>Number(r.total_hours)},
      textColumn('Adicionais',r=>String(r.extra)+(r.extra_in_total?' (incluídas)':'')),
      moneyColumn('Valor bruto',r=>r.gross),textColumn('Observação',r=>r.notes)]}
    filters={[{label:'Profissional',value:r=>person(r.professional_id)}]} toolbar={newBtn('Nova hora trabalhada',()=>open({kind:'work'}))}
    actions={w=><div className="row-actions">{editBtn('Editar',()=>open({kind:'work',item:w}))}
      {editBtn('Detalhes',()=>{const row=rows.find(r=>r.work?.id===w.id);if(row)details(row);})}</div>}/>;
  if(page==='payroll')return <Grid<Data['payroll'][number]> title="Remunerações" records={data.payroll.filter(r=>r.month.slice(0,7)>=range.start.slice(0,7)&&r.month<=range.end)
    .sort((a,b)=>b.month.localeCompare(a.month))}
    columns={[textColumn('Profissional',r=>person(r.professional_id)),{label:'Competência',show:r=>monthLabel(r.month),value:r=>r.month},
      moneyColumn('Bruto',r=>r.gross),moneyColumn('Abatimentos',r=>r.deductions),moneyColumn('Líquido',r=>r.net),moneyColumn('Pago',r=>r.paid)]}
    filters={[{label:'Profissional',value:r=>person(r.professional_id)}]} toolbar={newBtn('Lançar horas',()=>open({kind:'work'}))}
    actions={p=><div className="row-actions">{editBtn('Detalhes',()=>{const row=rows.find(r=>r.id==='payroll-'+p.professional_id+p.month);if(row)details(row);})}
      {Number(p.net)>0&&!data.titles.some(t=>t.status==='open'&&t.direction==='out'&&t.payroll_professional_id===p.professional_id&&t.payroll_month===p.month)&&
        editBtn('Gerar conta a pagar',()=>open({kind:'title',direction:'out',amount:Number(p.net),professional:p.professional_id,month:p.month}))}</div>}/>;
  if(page==='deductions')return <><Grid<Data['deductions'][number]> title="Abatimentos calculados"
    records={data.deductions.filter(r=>r.month.slice(0,7)>=range.start.slice(0,7)&&r.month<=range.end)}
    columns={[textColumn('Descrição',r=>r.name),textColumn('Profissional',r=>person(r.professional_id)),dateColumn('Competência',r=>r.month),
      moneyColumn('Valor',r=>r.amount),textColumn('Caixinha',r=>nameOf(data.reserves,r.reserve_id))]}
    filters={[{label:'Profissional',value:r=>person(r.professional_id)}]}
    actions={r=>editBtn('Detalhes',()=>{const row=rows.find(x=>x.id==='deduction-'+r.id+r.month);if(row)details(row);})}/>
    <Grid<Data['rules'][number]> title="Regras de abatimento" records={data.rules}
    columns={[textColumn('Regra',r=>r.name),textColumn('Profissional',r=>person(r.professional_id)),dateColumn('Vigente desde',r=>r.valid_from),
      textColumn('Cálculo',r=>r.kind==='tax'?'Alíquota vigente':r.kind==='percent'?r.amount+'%':brl(r.amount)),
      textColumn('Caixinha',r=>nameOf(data.reserves,r.reserve_id))]}
    filters={[{label:'Profissional',value:r=>person(r.professional_id)}]}
    toolbar={isAdmin(member)&&newBtn('Nova regra',()=>open({kind:'rule'}))}
    actions={isAdmin(member)?r=>editBtn('Nova vigência',()=>open({kind:'rule',item:r})):undefined}/></>;
  return <Grid<Data['reserves'][number]> title="Caixinhas" records={data.reserves}
    columns={[textColumn('Caixinha',r=>r.name),textColumn('Objetivo',r=>r.purpose),moneyColumn('Saldo',r=>r.balance),
      moneyColumn('Aporte mensal',r=>r.monthly),moneyColumn('Meta',r=>r.target),textColumn('Status',r=>r.active?'Ativa':'Arquivada')]}
    filters={[{label:'Status',value:r=>r.active?'Ativa':'Arquivada'}]}
    toolbar={<div className="row-actions">{editBtn('Transferir',()=>open({kind:'move',operation:'transfer'}))}
      {isAdmin(member)&&newBtn('Nova caixinha',()=>open({kind:'reserve'}))}</div>}
    actions={r=><div className="row-actions">{r.active&&<>{editBtn('Depositar',()=>open({kind:'move',operation:'deposit',id:r.id}))}
      {editBtn('Retirar',()=>open({kind:'move',operation:'withdrawal',id:r.id}))}</>}
      {isAdmin(member)&&editBtn('Editar',()=>open({kind:'reserve',item:r}))}</div>}/>;
}

export function Calendar({rows,open,details,month,setMonth,writable=true,modeContext,goTo}:{rows:Operation[];open:Open;details:(r:Operation)=>void;
  month:string;setMonth:(v:string)=>void;writable?:boolean;modeContext?:'routine'|'clock';goTo?:(page:string,day:string)=>void}){
  const [selected,setSelected]=useState(''),[mode,setMode]=useState<'month'|'list'>('month');
  const [eventKind,setEventKind]=useState('');
  const start=month.slice(0,7)+'-01', end=lastDay(start), offset=(new Date(start+'T12:00:00Z').getUTCDay()+6)%7;
  const days=Number(end.slice(-2));
  const index=new Map<string,Operation[]>();
  for(const r of rows){if(r.day<start||r.day>end||eventKind&&r.kind!==eventKind)continue;const items=index.get(r.day)??[];items.push(r);index.set(r.day,items);}
  const selectedRows=index.get(selected)??[];
  function next(dialog:Dialog){setSelected('');open(dialog);}
  return <>
    <Panel title={<span className="month-title">{monthLabel(start)}</span>} action={<div className="row-actions">
      <button className="icon" aria-label="Mês anterior" onClick={()=>setMonth(shifted(start,-1))}><ChevronLeft size={18}/></button>
      <button className="secondary" onClick={()=>setMonth(today())}>Hoje</button>
      <button className="icon" aria-label="Próximo mês" onClick={()=>setMonth(shifted(start,1))}><ChevronRight size={18}/></button>
      <select aria-label="Tipo de evento" value={eventKind} onChange={e=>setEventKind(e.target.value)}><option value="">Todos os eventos</option>
        {Object.entries(kinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
      <div className="segmented"><button aria-pressed={mode==='month'} onClick={()=>setMode('month')}>Mês</button>
        <button aria-pressed={mode==='list'} onClick={()=>setMode('list')}>Lista</button></div></div>}>
      {mode==='month'?<div className="calendar-scroll"><div className="desk-calendar">
        {['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d=><span key={d} className="weekday">{d}</span>)}
        {Array.from({length:Math.ceil((offset+days)/7)*7},(_,i)=>{
          const n=i-offset+1;
          if(n<1||n>days)return <div className="blank-day" key={i}/>;
          const day=start.slice(0,8)+String(n).padStart(2,'0'), events=index.get(day)??[];
          return <button type="button" className="desk-day" key={day} aria-label={fmtDate(day)+', '+events.length+' lançamentos'}
            onClick={()=>setSelected(day)}><span className={day===today()?'today':''}>{n}</span>
            {events.slice(0,2).map(r=><small key={r.id} className={r.kind}>{r.description}</small>)}
            {events.length>2&&<small>+ {events.length-2}</small>}</button>;
        })}
      </div></div>:<Table headers={['Data','Lançamentos','']} rows={[...index].sort(([a],[b])=>a.localeCompare(b)).map(([d,events])=>[
        fmtDate(d),String(events.length),editBtn('Abrir dia',()=>setSelected(d))])}/>}
    </Panel>
    {selected&&<Modal title={fmtDate(selected)} onClose={()=>setSelected('')} side><div className="day-panel">
      {writable&&(modeContext==='routine'?<div className="row-actions">
        <button className="primary" onClick={()=>goTo?.('contas',selected)}>Registrar despesa ou confirmar pagamento</button>
        <button className="secondary" onClick={()=>goTo?.('caixinhas',selected)}>Confirmar depósito</button>
        <button className="secondary" onClick={()=>next({kind:'reminder',date:selected})}>Registrar compromisso</button>
      </div>:modeContext==='clock'?<div className="row-actions">
        <button className="primary" onClick={()=>goTo?.('horas',selected)}>Registrar jornada ou adicionais</button>
        <button className="secondary" onClick={()=>next({kind:'quick',date:selected})}>Movimentação pessoal</button>
        <button className="secondary" onClick={()=>next({kind:'reminder',date:selected})}>Novo lembrete</button>
      </div>:<>{newBtn('Novo lançamento neste dia',()=>next({kind:'quick',date:selected}))}
        <Shortcuts date={selected} open={next}/><button className="secondary" onClick={()=>next({kind:'reminder',date:selected})}>Novo lembrete</button></>)}
      <h3>Lançamentos do dia</h3>
      {selectedRows.length?<div className="day-events">{selectedRows.map(r=><button key={r.id} onClick={()=>{setSelected('');details(r);}}>
        <CalendarDays size={16}/><span><strong>{r.description}</strong><small>{kinds[r.kind]} · {states[r.status]}</small></span><b>{renderAmount(r.amount)}</b>
      </button>)}</div>:<Empty title="Nenhum lançamento neste dia"/>}
    </div></Modal>}
  </>;
}

export function SettingsDesk(props:DeskProps&{theme:string;setTheme:(v:string)=>void}){
  if(props.page==='preferences')return <Panel title="Aparência" sub="Preferências salvas neste navegador"><div className="padded">
    <label className="filter"><span>Tema</span><select value={props.theme} onChange={e=>props.setTheme(e.target.value)}><option value="light">Claro</option><option value="dark">Escuro</option></select></label>
  </div></Panel>;
  if(props.page==='settings-reserves')return <Panel title="Tipos nas caixinhas" sub="O tipo é definido ao cadastrar ou editar uma caixinha."
    action={isAdmin(props.member)&&newBtn('Nova caixinha',()=>props.open({kind:'reserve'}))}>
    <Table headers={['Caixinha','Tipo','']} rows={props.data.reserves.map(r=>[r.name,({vault:'Cofre',tax:'Impostos',gift:'Benefícios',briefcase:'Empresa'} as Record<string,string>)[r.icon]??r.icon,
      isAdmin(props.member)&&editBtn('Editar',()=>props.open({kind:'reserve',item:r}))])}/>
  </Panel>;
  return <Pages {...props}/>;
}
export {OperationDetail};
