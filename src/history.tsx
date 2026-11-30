import {useState,type ReactNode} from 'react';
import {FileClock,Plus,TriangleAlert} from 'lucide-react';
import {brl,db,fmtDate,isAdmin,monthLabel,nameOf,result,sum,type Data,type Member} from './data';
import {useQuery} from '@tanstack/react-query';
import {Empty,Panel,Table,type Range} from './ui';
import {Tables,type Open} from './desk';
import type {Operation} from './operations';
import type {History,Source} from './workspace-data';

const labels:Record<string,string>={expense:'Contas a pagar',payroll:'Remunerações',planned_deduction:'Abatimentos previstos',
  reserve_plan:'Depósitos previstos',balance:'Saldos informados',calculation:'Controle de saldo',hours:'Horas trabalhadas',
  statement:'Demonstrativos',annual:'Obrigações anuais',control:'Totais e referências do arquivo'};
const plain=(v:unknown)=>v==null?'—':String(v);
const money=(v:unknown)=>v==null?'—':brl(Number(v));
const byLine=(a:History,b:History)=>a.source_line-b.source_line;
const sourceName=(sources:Source[],r:History)=>sources.find(s=>s.fingerprint===r.fingerprint)?.filename??'Origem não disponível';
export const historyMonths=(rows:History[])=>[...new Set(rows.flatMap(r=>r.competence?[r.competence]:[]))].sort().reverse();
export type HistoryContext={history:History[];sources:Source[];member:Member;refresh:()=>void};
type Props={ctx:HistoryContext;data:Data;range:Range;open:Open;details:(r:Operation)=>void;records:Operation[]};
const metadata=(label:string,key:string,format=plain)=>({label,render:(r:History)=>format(r.details[key])});
const person={label:'Profissional',render:(r:History)=>r.person??'—'};
const add=(label:string,action:()=>void)=><button className="secondary" onClick={action}><Plus size={16}/>{label}</button>;

export function HistoricalGrid({title,rows,columns=[],ctx,action}:{title:string;rows:History[];
  columns?:{label:string;render:(r:History)=>ReactNode}[];ctx:HistoryContext;action?:ReactNode}){
  const [active,setActive]=useState<History>(),[label,setLabel]=useState(''),[amount,setAmount]=useState(''),[note,setNote]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function save(reviewed:boolean){
    if(!active||busy)return;
    const value=amount.trim()===''?null:Number(amount.includes(',')?amount.replaceAll('.','').replace(',','.'):amount);
    if(!label.trim()||(value!==null&&!Number.isFinite(value))){setError('Confira a descrição e o valor.');return;}
    setBusy(true);setError('');
    try{
      const changed=await result<{id:string}|null>(db.from('history_entries').update({label:label.trim(),amount:value,review_note:note,reviewed})
        .eq('company_id',ctx.member.company_id).eq('id',active.id).eq('updated_at',active.updated_at).select('id').maybeSingle());
      if(!changed)throw new Error('O registro mudou em outra sessão. Atualize e tente novamente.');
      setActive(undefined);ctx.refresh();
    }catch(e){setError(e instanceof Error?e.message:'Falha ao salvar.');}
    finally{setBusy(false);}
  }
  return <Panel title={title} sub={rows.length+' registros de origem'} action={action}>
    <Table sticky headers={['Descrição',...columns.map(c=>c.label),'Valor','Fonte','']} rows={rows.map(r=>[
      <span title={r.issue??undefined}>{r.issue&&!r.reviewed&&<TriangleAlert className="review-icon" size={14}/>} {r.label}</span>,
      ...columns.map(c=>c.render(r)),money(r.amount),<span title={sourceName(ctx.sources,r)}>Linha {r.source_line}</span>,
      ctx.member.role!=='viewer'&&<button className="subtle" onClick={()=>{setActive(r);setLabel(r.label);setAmount(r.amount==null?'':String(r.amount));setNote(r.review_note);setError('');}}>Editar</button>,
    ])}/>
    {active&&<form className="history-edit" onSubmit={e=>{e.preventDefault();void save(active.reviewed);}}>
      <label className="field"><span>Descrição</span><input required value={label} onChange={e=>setLabel(e.target.value)}/></label>
      <label className="field"><span>Valor</span><input value={amount} onChange={e=>setAmount(e.target.value)} inputMode="decimal"/></label>
      <label className="field"><span>Nota de conferência</span><input value={note} onChange={e=>setNote(e.target.value)}/></label>
      <div className="row-actions"><button className="primary" disabled={busy}>Salvar</button>
        {active.issue&&!active.reviewed&&<button className="secondary" type="button" disabled={busy} onClick={()=>void save(true)}>Marcar conferido</button>}
        <button className="text" type="button" onClick={()=>setActive(undefined)}>Cancelar</button></div>
      {error&&<p className="error" role="alert">{error}</p>}
    </form>}
  </Panel>;
}
export function MonthlyAccounting({ctx,data,records,range,setMonth,open,details}:Props&{setMonth:(m:string)=>void}){
  const [reference,setReference]=useState(false);
  const [copyMonth,setCopyMonth]=useState(''),[copyError,setCopyError]=useState('');
  const month=range.end.slice(0,7)+'-01', dates=historyMonths(ctx.history);
  const current=ctx.history.filter(r=>r.competence===(reference?null:month)).sort(byLine);
  const group=(kind:string)=>current.filter(r=>r.kind===kind), writable=ctx.member.role!=='viewer';
  const pending=current.filter(r=>r.issue&&!r.reviewed);
  const imported=group(reference?'annual':'expense');
  const plan=useQuery({queryKey:['month-plan',ctx.member.company_id,month],queryFn:()=>result<{value:{from:string;series:{title:string;amount:number|string;every_months:number}[]}}|null>(
    db.from('settings').select('value').eq('company_id',ctx.member.company_id).eq('key','month-plan:'+month).maybeSingle())});
  return <>
    <div className="competence-track">{dates.map(m=><button className={!reference&&m===month?'active':''} key={m}
      onClick={()=>{setReference(false);setMonth(m);}}>{monthLabel(m)}</button>)}
      <button className={reference?'active':''} onClick={()=>setReference(true)}>Geral · sem competência</button></div>
    {!reference&&isAdmin(ctx.member)&&<details className="history-alert"><summary><Plus size={16}/> Preparar nova competência</summary>
      <form className="history-edit" onSubmit={async e=>{
        e.preventDefault();setCopyError('');
        try{
          const target=copyMonth+'-01';
          if(!copyMonth||target<=month)throw new Error('Escolha um mês posterior à competência de origem.');
          const source=plan.data?.value.series??data.recurring.filter(r=>r.active).map(r=>({title:r.title,amount:r.amount,every_months:r.every_months}));
          await result(db.from('settings').insert({company_id:ctx.member.company_id,key:'month-plan:'+target,value:{from:month,series:source}}));
          setCopyMonth('');setMonth(target);
        }catch(e){setCopyError(e instanceof Error?e.message:'Não foi possível criar a competência.');}
      }}><label className="field"><span>Competência de destino</span><input type="month" required value={copyMonth} onChange={e=>setCopyMonth(e.target.value)}/></label>
        <button className="secondary">Copiar estrutura recorrente</button><small>A cópia contém somente referências recorrentes.</small>
        {copyError&&<p className="error">{copyError}</p>}</form></details>}
    {!reference&&plan.data&&<Panel title="Planejamento da competência" sub={'Estrutura copiada de '+monthLabel(plan.data.value.from)}>
      <Table headers={['Referência recorrente','Valor','Intervalo']} rows={plan.data.value.series.map(r=>[r.title,brl(r.amount),r.every_months+' meses'])}/></Panel>}
    {!current.length&&<Panel title="Histórico da competência" action={dates[0]&&add('Último mês com histórico',()=>{setReference(false);setMonth(dates[0]);})}>
      <Empty title="Sem histórico importado neste mês">Confira os registros da plataforma abaixo ou escolha outro mês.</Empty></Panel>}
    {!!pending.length&&<details className="history-alert"><summary><TriangleAlert size={17}/> {pending.length} registros para conferir</summary>
      <ul>{pending.map(r=><li key={r.id}><strong>{r.person? r.person+' · ':''}{r.label}</strong> · {r.issue}
        <small> {sourceName(ctx.sources,r)} · linha {r.source_line}</small></li>)}</ul></details>}
    {!!imported.length&&<HistoricalGrid title={labels[reference?'annual':'expense']+' · '+brl(sum(imported,r=>Math.abs(Number(r.amount??0))))}
      rows={imported} ctx={ctx} columns={[metadata('Status informado','status'),metadata('Referência','timing'),
        {label:'Vencimento',render:r=>r.confirmed_day?fmtDate(r.confirmed_day):'Não informado'}]}
      action={writable&&add('Nova conta',()=>open({kind:'title',direction:'out'}))}/>}
    {!!group('payroll').length&&<HistoricalGrid title="Remunerações importadas · bruto" rows={group('payroll')} ctx={ctx}
      columns={[metadata('Valor/hora','hourly',money),metadata('Dias','days'),metadata('Horas','hours'),metadata('Imposto (%)','tax_rate'),metadata('Imposto','tax',money)]}
      action={writable&&add('Lançar horas',()=>open({kind:'work'}))}/>}
    {!!group('planned_deduction').length&&<HistoricalGrid title="Abatimentos previstos" rows={group('planned_deduction')} ctx={ctx}
      columns={[metadata('INSS','inss',money),metadata('Ajuda de custo','help',money),metadata('Imposto','tax',money),metadata('Décimo terceiro','bonus',money)]}
      action={writable&&add('Nova regra',()=>open({kind:'rule'}))}/>}
    {!!group('statement').length&&<div className="individual-grid">{['Luiz','Giovanni'].map(p=><HistoricalGrid key={p}
      title={'Demonstrativo · '+p} rows={group('statement').filter(r=>r.person===p)} ctx={ctx}/>)}</div>}
    {!!group('reserve_plan').length&&<HistoricalGrid title="Caixinhas · depósitos previstos" rows={group('reserve_plan')} ctx={ctx}
      action={writable&&add('Registrar depósito',()=>open({kind:'move',operation:'deposit'}))}/>}
    {['balance','calculation','control'].map(kind=>!!group(kind).length&&<HistoricalGrid key={kind} title={labels[kind]} rows={group(kind)} ctx={ctx}
      columns={kind==='balance'?[metadata('Posição','position'),metadata('Cabeçalho original','heading')]:[]}/>)}
    {!reference&&<><Tables page="payables" {...{data,rows:records,range,member:ctx.member,refresh:ctx.refresh,open,details}}/>
      {!!data.payroll.filter(r=>r.month===month).length&&<Tables page="payroll" {...{data,rows:records,range,member:ctx.member,refresh:ctx.refresh,open,details}}/>}</>}
  </>;
}

export function HistoricalSummary({ctx,month}:{ctx:HistoryContext;month:string}){
  const rows=ctx.history.filter(r=>r.competence===month);
  if(!rows.length)return null;
  const gross=rows.filter(r=>r.kind==='payroll'), expenses=rows.filter(r=>r.kind==='expense'&&r.amount!=null), planned=rows.filter(r=>r.kind==='reserve_plan');
  return <Panel title="Valores históricos da competência" sub="Dados dos CSVs separados do caixa registrado.">
    <Table headers={['Informação','Valor informado']} rows={[
      ['Remuneração bruta',gross.length?brl(sum(gross,r=>r.amount??0)):'—'],
      ['Obrigações e despesas listadas',expenses.length?brl(sum(expenses,r=>Math.abs(Number(r.amount)))):'—'],
      ['Depósitos previstos',planned.length?brl(sum(planned,r=>r.amount??0)):'—'],
    ]}/></Panel>;
}
export function IntegratedHistory({ctx,kind,month}:{ctx:HistoryContext;kind:string;month:string}){
  const names:Record<string,string>={payables:'expense',payroll:'payroll',deductions:'planned_deduction',annual:'annual'};
  const group=names[kind];
  if(!group)return null;
  const rows=ctx.history.filter(r=>r.kind===group&&r.competence===(kind==='annual'?null:month)).sort(byLine);
  return rows.length?<HistoricalGrid title={'Histórico · '+labels[group]} rows={rows} ctx={ctx}
    columns={group==='payroll'?[metadata('Valor/hora','hourly',money),metadata('Imposto (%)','tax_rate')]:
      group==='expense'||group==='annual'?[metadata('Status informado','status'),metadata('Referência','timing')]:[person]}/>:null;
}
export function HistoryHours({ctx,data,range,open,details,records}:Props){
  const rows=ctx.history.filter(r=>r.kind==='hours'&&r.competence===range.end.slice(0,7)+'-01').sort(byLine);
  const actual=data.work.filter(w=>w.day>=range.start&&w.day<=range.end);
  return <>{ctx.member.role!=='viewer'&&<BatchHours ctx={ctx} data={data} range={range}/>}
    {!!actual.length&&<p className="empty-month">Total operacional: {sum(actual,w=>w.total_hours)} h · {sum(actual,w=>w.extra)} h adicionais informadas · {brl(sum(actual,w=>w.gross))} bruto</p>}
    {!!rows.length&&<HistoricalGrid title={'Horas importadas · '+sum(rows,r=>Number(r.details.hours??0))+' h informadas'} rows={rows} ctx={ctx}
    columns={[person,{label:'Data confirmada',render:r=>r.confirmed_day?fmtDate(r.confirmed_day):'A conferir'},
      metadata('Entrada','entry'),metadata('Intervalo','interval'),metadata('Saída','exit'),metadata('Horas','hours'),metadata('Adicionais','extra'),metadata('Observação','notes')]}/>}
    <Tables page="work" {...{data,rows:records,range,member:ctx.member,refresh:ctx.refresh,open,details}}/></>;
}
function BatchHours({ctx,data,range}:{ctx:HistoryContext;data:Data;range:Range}){
  const [days,setDays]=useState<string[]>([]),[p,setP]=useState('');
  const [entry,setEntry]=useState('07:30'),[end,setEnd]=useState('16:30'),[pause,setPause]=useState(60),[note,setNote]=useState('');
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const start=range.end.slice(0,7)+'-01';
  const endOfMonth=new Date(Date.UTC(Number(start.slice(0,4)),Number(start.slice(5,7)),0)).getUTCDate();
  const options=Array.from({length:endOfMonth},(_,i)=>start.slice(0,8)+String(i+1).padStart(2,'0'));
  const occupied=new Set(data.work.filter(w=>w.professional_id===p&&w.mode==='daily').map(w=>w.day));
  const previous=data.work.filter(w=>w.professional_id===p&&w.started_at&&w.ended_at&&(!days.length||w.day<[...days].sort()[0]))
    .sort((a,b)=>b.day.localeCompare(a.day))[0];
  return <details className="history-alert"><summary><Plus size={17}/> Preencher vários dias</summary><form className="dialog-form" onSubmit={async e=>{
    e.preventDefault();
    if(!p||!days.length||busy)return;
    setBusy(true);setError('');
    try{
      await result(db.from('work_entries').insert(days.map(day=>({company_id:ctx.member.company_id,professional_id:p,day,
        mode:'daily',hours:0,started_at:entry,ended_at:end,break_minutes:pause,notes:note}))));
      setDays([]);ctx.refresh();
    }catch(e){setError(e instanceof Error?e.message:'Falha ao lançar horas.');}finally{setBusy(false);}
  }}>
    <label className="field"><span>Profissional</span><select value={p} required onChange={e=>{setP(e.target.value);setDays([]);}}>
      <option value="">Selecione</option>{data.professionals.filter(v=>v.active).map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
    <div className="day-checks">{options.map(day=><label key={day}><input type="checkbox" disabled={!p||occupied.has(day)}
      checked={days.includes(day)} onChange={e=>setDays(e.target.checked?[...days,day]:days.filter(d=>d!==day))}/> {day.slice(-2)}</label>)}</div>
    <div className="row-actions"><label className="field"><span>Entrada</span><input type="time" value={entry} required onChange={e=>setEntry(e.target.value)}/></label>
      <label className="field"><span>Intervalo (min)</span><input type="number" min={0} max={1440} value={pause} required onChange={e=>setPause(Number(e.target.value))}/></label>
      <label className="field"><span>Saída</span><input type="time" value={end} required onChange={e=>setEnd(e.target.value)}/></label>
      <button className="secondary" type="button" disabled={!previous} onClick={()=>{if(previous){
        setEntry(previous.started_at!.slice(0,5));setEnd(previous.ended_at!.slice(0,5));setPause(previous.break_minutes??0);
      }}}>Copiar último horário</button></div>
    <label className="field"><span>Observação</span><input value={note} onChange={e=>setNote(e.target.value)}/></label>
    {error&&<p className="error">{error}</p>}<button className="primary" disabled={!days.length||busy}>Salvar {days.length} dias</button>
  </form></details>;
}
export function HistoryReserves({ctx,data,range,open,details,records}:Props){
  const [cards,setCards]=useState(true), month=range.end.slice(0,7)+'-01';
  const snapshot=ctx.history.filter(r=>r.kind==='balance'&&r.competence===month).sort(byLine);
  const expected=ctx.history.filter(r=>r.kind==='reserve_plan'&&r.competence===month).sort(byLine);
  return <><div className="segmented sheet-switch"><button aria-pressed={!cards} onClick={()=>setCards(false)}>Tabela</button>
    <button aria-pressed={cards} onClick={()=>setCards(true)}>Cards</button></div>
    {cards?<div className="reserve-grid">{data.reserves.map(r=>{
      const target=Number(r.target), balance=Number(r.balance);
      const progress=target>0?Math.max(0,Math.round(balance/target*100)):null;
      return <Panel key={r.id} title={<span className="box-name"><i style={{background:r.color}}/>{r.name}</span>} sub={r.purpose}>
        <div className="reserve-body"><strong>{brl(balance)}</strong><p>{target>0?'Meta de '+brl(target):'Meta não definida'}</p>
          {progress!==null&&<><progress className="reserve-progress" max={100} value={Math.min(100,progress)} aria-label={'Progresso de '+r.name}/>
            <p className={progress>=100?'reserve-achieved':undefined}>{progress>=100?'✓ Meta alcançada':progress+'% atingido · Faltam '+brl(target-balance)}</p></>}
          {r.active&&ctx.member.role!=='viewer'&&<div className="row-actions">{add('Depositar',()=>open({kind:'move',operation:'deposit',id:r.id}))}
            <button className="secondary" onClick={()=>open({kind:'move',operation:'withdrawal',id:r.id})}>Retirar</button></div>}
        </div>
      </Panel>;
    })}</div>
      :<Tables page="reserves" {...{data,rows:records,range,member:ctx.member,refresh:ctx.refresh,open,details}}/>}
    {!!expected.length&&<HistoricalGrid title="Depósitos previstos do mês" rows={expected} ctx={ctx}/>}
    {!!snapshot.length&&<HistoricalGrid title="Saldos informados · sujeitos a conciliação" rows={snapshot} ctx={ctx}
      columns={[metadata('Posição','position'),metadata('Cabeçalho original','heading')]}/>}
    <Panel title="Movimentos realizados"><Table headers={['Data','Caixinha','Descrição','Valor']} rows={data.moves.filter(m=>m.day>=range.start&&m.day<=range.end).map(m=>[
      fmtDate(m.day),nameOf(data.reserves,m.destination_id??m.source_id),m.notes||({deposit:'Depósito',withdrawal:'Retirada',transfer:'Transferência',adjustment:'Ajuste'} as Record<string,string>)[m.kind],brl(m.amount)])}/></Panel>
  </>;
}
export function SourceReport({ctx}:{ctx:HistoryContext}){
  return <Panel title="Arquivos importados"><Table headers={['Arquivo','Competência','Registros','Pendências']} rows={ctx.sources.map(s=>{
    const rows=ctx.history.filter(r=>r.fingerprint===s.fingerprint);
    return [<span className="box-name"><FileClock size={15}/>{s.filename}</span>,s.competence?monthLabel(s.competence):'Geral',rows.length,rows.filter(r=>r.issue&&!r.reviewed).length];
  })}/></Panel>;
}

export function WorkspaceAudit({member,data}:{member:Member;data:Data}){
  const query=useQuery({queryKey:['workspace-audit',member.company_id],enabled:isAdmin(member),queryFn:()=>result<{
    id:number;actor:string|null;entity:string;action:string;happened_at:string;before_data:unknown;after_data:unknown;
  }[]>(db.from('audit').select('id,actor,entity,action,happened_at,before_data,after_data')
    .eq('company_id',member.company_id).order('happened_at',{ascending:false}).limit(100))});
  return <Panel title="Histórico de alterações" sub="Até 100 eventos recentes deste espaço.">
    {query.error&&<p className="error">{query.error.message}</p>}
    <Table sticky headers={['Data','Responsável','Registro','Ação','Detalhes']} rows={(query.data??[]).map(e=>[
      new Date(e.happened_at).toLocaleString('pt-BR'),data.members.find(m=>m.user_id===e.actor)?.name??(e.actor?'Membro':'Sistema'),
      e.entity,({INSERT:'Criação',UPDATE:'Edição',DELETE:'Exclusão'} as Record<string,string>)[e.action]??e.action,
      <details><summary>Ver alterações</summary><pre>{JSON.stringify({antes:e.before_data,depois:e.after_data},null,2)}</pre></details>
    ])}/>
  </Panel>;
}
