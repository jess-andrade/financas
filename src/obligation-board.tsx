import {useState} from 'react';
import {Check,Plus} from 'lucide-react';
import {brl,db,fmtDate,monthLabel,result,today,type Data,type Title} from './data';
import {billsForMonth,historicalPaid,scheduleFor,type CompanyBill} from './company-bills';
import {monthDates,totalKnown,type RoutineData,type RoutineExpense,type Obligation} from './routine-data';
import {Modal,Panel,Table} from './ui';
import type {History} from './workspace-data';

type Props={data:Data;routine:RoutineData;history:History[];month:string;company:string;writable:boolean;
  setMonth:(m:string)=>void;refresh:()=>Promise<void>;onEdit:(r:RoutineExpense)=>void;onPayment:(r:RoutineExpense)=>void;
  onTitle:(r:Title)=>void;onAdd:()=>void};
const money=(n:number|null)=>n===null?'A informar':brl(n);
const closed=(b:CompanyBill)=>b.amount!==null&&b.paid>0&&b.paid>=b.amount;

export function ObligationBoard({data,routine,history,month,setMonth,company,writable,refresh,onPayment,onEdit,onTitle,onAdd}:Props){
  const [detail,setDetail]=useState<CompanyBill>(),[error,setError]=useState(''),[saving,setSaving]=useState(false);
  const year=month.slice(0,4),current=today(),currentMonth=current.slice(0,7)+'-01';
  const annual=monthDates(year).flatMap(m=>billsForMonth(data,routine,history,m,m>=currentMonth));
  const monthly=annual.filter(b=>b.month===month);
  const references=history.filter(r=>r.kind==='annual');
  const annualHistory=history.filter(r=>r.kind==='expense'&&r.competence?.slice(0,4)===year&&historicalPaid(r)&&scheduleFor(r.label,routine.obligations)?.annual_month);
  function status(b:CompanyBill){
    if(closed(b))return <span className="paid-mark"><Check size={14}/> Pago</span>;
    if(b.due&&b.due<current)return <span className="badge late">Vencido</span>;
    if(b.paid>0)return <span className="waiting-mark">Parcial</span>;
    if(b.imported)return 'Sem confirmação';
    return b.expense||b.title?<span className="waiting-mark">Pendente</span>:'Previsto';
  }
  async function pay(b:CompanyBill){
    if(saving||!writable)return;
    if(b.title){setDetail(undefined);onTitle(b.title);return;}
    if(b.expense){setDetail(undefined);onPayment(b.expense);return;}
    if(!b.schedule||b.imported)return;
    setSaving(true);setError('');
    try{
      await result(db.rpc('prepare_accounting_month',{c:company,m:b.month}));
      const occurrence=await result<RoutineExpense>(db.from('routine_expenses').select('*').eq('company_id',company)
        .eq('obligation_id',b.schedule.id).eq('month',b.month).single());
      await refresh();setDetail(undefined);onPayment(occurrence);
    }catch{setError('Não foi possível preparar essa ocorrência. Confira a competência e tente novamente.');}
    finally{setSaving(false);}
  }
  function openDetail(b:CompanyBill){setError('');setDetail(b);}
  function indicators(title:string,bills:CompanyBill[]){
    const priced=bills.filter(b=>b.amount!==null),next=bills.filter(b=>!closed(b)&&b.due&&b.due>=current).sort((a,b)=>a.due!.localeCompare(b.due!))[0];
    const planned=totalKnown(priced.map(b=>b.amount)),paid=totalKnown(priced.map(b=>b.paid));
    return <div className="obligation-summary"><Panel title={title}><div className="bill-summary">{[
      ['Previsto',money(planned)],['Pago',money(paid)],['Pendente',money(totalKnown(priced.map(b=>Math.max(0,b.amount!-b.paid))))],
      ['Próximo vencimento',next?fmtDate(next.due!):'Sem data informada'],['Obrigações quitadas',bills.length?Math.round(100*bills.filter(closed).length/bills.length)+'%':'—']
    ].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div></Panel></div>;
  }
  function list(title:string,rows:CompanyBill[]){
    return <Panel title={title}><Table sticky headers={['Obrigação','Competência','Previsto','Pago','Situação','Pagamento','Pagador']}
      onRowClick={i=>openDetail(rows[i])} rows={rows.map(b=>[
        <button className="subtle" onClick={()=>openDetail(b)}>{b.label}</button>,monthLabel(b.month),money(b.amount),money(b.paid),status(b),
        <input className="payment-check" type="checkbox" aria-label={'Pagamento de '+b.label+' · '+monthLabel(b.month)}
          aria-checked={b.paid>0&&!closed(b)?'mixed':closed(b)} ref={el=>{if(el)el.indeterminate=b.paid>0&&!closed(b);}}
          disabled={saving||!writable||!!b.imported||b.amount===null||b.month>currentMonth} checked={closed(b)} onChange={()=>void pay(b)}/>,
        data.professionals.find(p=>p.id===b.expense?.payer_id)?.name??(b.paid?'Não informado':'—')
      ])}/></Panel>;
  }
  const schedule=detail?.schedule;
  const matching=(b:CompanyBill)=>schedule?b.schedule?.id===schedule.id:b.label===detail?.label;
  const previous=detail?[...new Set([...routine.expenses.map(b=>b.month),...history.flatMap(r=>r.competence?[r.competence]:[]),...data.titles.map(t=>t.competence.slice(0,7)+'-01')])]
    .filter(m=>m<detail.month).sort().reverse().flatMap(m=>billsForMonth(data,routine,history,m).filter(matching)):[];
  const refs=schedule?references.filter(r=>scheduleFor(r.label,routine.obligations)?.id===schedule.id):[];
  async function configure(form:HTMLFormElement,original:Obligation){
    const input=new FormData(form),period=input.get('period'),raw=input.get('amount');
    const value=String(raw??'').trim()===''?null:Number(String(raw).replace(',','.'));
    if(value!==null&&(!Number.isFinite(value)||value<=0)){setError('Informe um valor maior que zero.');return;}
    setSaving(true);setError('');
    try{
      let query=db.from('routine_obligations').update({active:period!=='review',annual_month:period==='annual'?Number(input.get('annualMonth')):null,value})
        .eq('company_id',company).eq('id',original.id).eq('active',original.active);
      query=original.annual_month===null?query.is('annual_month',null):query.eq('annual_month',original.annual_month);
      query=original.value===null?query.is('value',null):query.eq('value',original.value);
      await result(query.select('id').single());await refresh();setDetail(undefined);
    }catch{setError('Não foi possível salvar a agenda. Atualize os dados e confira o cadastro.');}
    finally{setSaving(false);}
  }
  return <>
    <div className="accounting-period"><label>Ano <input aria-label="Ano das obrigações" type="number" min="2000" max="9998" defaultValue={year} key={year}
      onBlur={e=>{if(e.currentTarget.checkValidity()&&e.target.value.length===4)setMonth(e.target.value+month.slice(4));}}/></label>
      {writable&&<button className="secondary" onClick={onAdd}><Plus size={15}/> Adicionar despesa</button>}</div>
    {error&&!detail&&<p role="alert" className="error">{error}</p>}
    {indicators(monthLabel(month),monthly)}{indicators('Ano de '+year,annual)}
    {list('Obrigações do mês',monthly.filter(b=>b.frequency!=='Anual'))}
    {list('Obrigações anuais',annual.filter(b=>b.frequency==='Anual'))}
    {annualHistory.some(r=>!annual.some(b=>b.imported===r))&&<details className="source-details">
      <summary>Registros anuais repetidos nas planilhas mensais</summary>
      <Table headers={['Obrigação','Planilha da competência','Valor registrado']} rows={annualHistory.filter(r=>!annual.some(b=>b.imported===r))
        .map(r=>[r.label,monthLabel(r.competence!),brl(Math.abs(Number(r.amount)))])}/></details>}
    {routine.obligations.some(o=>!o.active)&&<Panel title="Periodicidade a revisar"><div className="padded">{routine.obligations.filter(o=>!o.active).map(o=>
      <button key={o.id} className="subtle" onClick={()=>openDetail({key:o.id,label:o.label,month,amount:o.value===null?null:Number(o.value),paid:0,frequency:'A revisar',schedule:o})}>{o.label}</button>)}</div></Panel>}
    {detail&&<Modal title={detail.label} onClose={()=>{if(!saving)setDetail(undefined);}}><div className="dialog-form">
      <p>{detail.frequency} · {monthLabel(detail.month)} · {status(detail)}</p>
      <p>Previsto {money(detail.amount)} · Pago {money(detail.paid)}{detail.day?' em '+fmtDate(detail.day):''}</p>
      {detail.expense&&!detail.expense.payment_id&&writable&&<button className="secondary" onClick={()=>{setDetail(undefined);onEdit(detail.expense!);}}>Editar ocorrência</button>}
      {detail.title&&<button className="secondary" onClick={()=>onTitle(detail.title!)}>Consultar lançamento</button>}
      {previous.length>0&&<details><summary>Competências anteriores</summary><Table headers={['Mês','Previsto','Pago','Situação']} rows={previous.map(b=>[monthLabel(b.month),money(b.amount),money(b.paid),status(b)])}/></details>}
      {refs.map(r=><p key={r.id}>Planilha Geral · {r.details.timing as string} · {money(r.amount==null?null:Number(r.amount))} · {String(r.details.status??'')} (ano não informado)</p>)}
      {refs.some(r=>String(r.details.status??'').includes('11/12'))&&<small>A anotação 11/12 (PAGO) foi preservada como referência. O arquivo não identifica as parcelas ou a data de pagamento.</small>}
      {schedule?.note&&<p>{schedule.note}</p>}
      {schedule&&writable&&<form className="dialog-form" onSubmit={e=>{e.preventDefault();void configure(e.currentTarget,schedule);}}>
        <label>Periodicidade das próximas competências<select name="period" defaultValue={!schedule.active?'review':schedule.annual_month?'annual':'monthly'}>
          <option value="review">A revisar</option><option value="monthly">Mensal</option><option value="annual">Anual</option></select></label>
        <label>Mês da obrigação anual<select name="annualMonth" defaultValue={schedule.annual_month??Number(month.slice(5,7))}>
          {monthDates(year).map((m,i)=><option key={m} value={i+1}>{monthLabel(m)}</option>)}</select></label>
        <label>Valor de referência<input name="amount" inputMode="decimal" defaultValue={schedule.value??''}/></label>
        <button className="secondary" disabled={saving}>{saving?'Salvando…':'Salvar agenda'}</button></form>}
      {error&&<p role="alert" className="error">{error}</p>}
    </div></Modal>}
  </>;
}
