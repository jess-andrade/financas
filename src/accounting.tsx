import {billsForMonth,historicalPaid,importedBills,scheduleFor} from './company-bills';
import {monthlyMatrix,reportedTax,sourceMatrix,type SourceRow} from './accounting-export';
import {ObligationBoard} from './obligation-board';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useQuery} from '@tanstack/react-query';
import {CalendarDays,Check,ChevronLeft,ChevronRight,Copy,Download,Plus,TriangleAlert} from 'lucide-react';
import {brl,csv,db,fmtDate,isAdmin,monthLabel,nameOf,result,shifted,today,type Data,type Member} from './data';
import {HistoricalGrid,type HistoryContext} from './history';
import {loadRoutine,latestReportedReserve,moneyNumber,monthDates,periodFigures,totalKnown,type DeductionKey,type MonthlyPerson,
  type Contribution,type RoutineConfig,type RoutineExpense,type RoutinePay} from './routine-data';
import type {History} from './workspace-data';
import {Modal,Panel,Table} from './ui';
import type {Open} from './desk';
import {pendingEdit} from './edit-state';
import {AnnualDashboard} from './annual-dashboard';
import {exportCsv,exportXlsx,type ExportCell} from './finance-export';
import {MonthStatus} from './monthly-rate';

const amount=(n:number|null)=>n===null?'—':brl(n);
const numeric=(value:unknown)=>{const text=String(value??'').trim();return text?(Number(text.includes(',')?text.replaceAll('.','').replace(',','.'):text)):null;};
const labels:Record<DeductionKey,string>={inss:'INSS',business:'Empresa',tax:'Impostos',bonus:'Caixinha',other:'Outros'};
const keys=['inss','business','tax','bonus','other'] as const;
const paid=<span className="paid-mark"><Check size={15}/> Pago</span>;
const pending=<span className="waiting-mark">Pendente</span>;
type Context={config:RoutineConfig;month:string;setMonth:(v:string)=>void;section:string;data:Data;history:History[];
  member:Member;historyCtx:HistoryContext;open:Open;gotoMonth:(v:string)=>void;refresh:()=>void};
type PayrollBasis='hours'|'days'|'gross';
type Overlay={kind:'payroll';person:MonthlyPerson;basis?:PayrollBasis}|{kind:'expense';expense?:RoutineExpense}|{kind:'payment';expense:RoutineExpense;undo?:boolean}
  |{kind:'deposit';box:string;value:number|null;undo?:boolean;month:string}
  |{kind:'contribution';person:MonthlyPerson;source:'bonus'|'expense';value:number|null;confirmed?:Contribution}
  |{kind:'withdrawal';box:string;year:number};
function InlineNumber({value,onSave,placeholder='Informar',missingHint='Informe as horas, os dias ou o bruto deste mês.',allowCarry=false,label='Valor editável',requiredMissing=false}:{
  value:number|null;onSave:(n:number|null,carry:boolean)=>Promise<void>;placeholder?:string;missingHint?:string;allowCarry?:boolean;label?:string;requiredMissing?:boolean}){
  const [draft,setDraft]=useState<string>(),[status,setStatus]=useState(''),[failure,setFailure]=useState(''),[carry,setCarry]=useState(false);
  const key=useRef(Symbol()),inFlight=useRef(false),skipBlur=useRef(false);
  useEffect(()=>{const id=key.current;return ()=>pendingEdit(id,false);},[]);
  async function commit(){
    if(skipBlur.current){skipBlur.current=false;return;}
    if(draft===undefined||inFlight.current)return;
    const parsed=numeric(draft);
    if(parsed===value&&!carry){setDraft(undefined);pendingEdit(key.current,false);return;}
    inFlight.current=true;setStatus('Salvando…');setFailure('');
    try{await onSave(parsed,carry);setDraft(undefined);setStatus('Salvo');pendingEdit(key.current,false);}
    catch(e){setStatus('Não foi possível salvar');setFailure(e instanceof Error?e.message:'Falha no salvamento.');}
    finally{inFlight.current=false;}
  }
  return <div className="inline-edit">
    <input className={'inline-money'+(requiredMissing?' missing-required':'')} title={requiredMissing?missingHint:label+' · '+(value??placeholder)}
      aria-label={label+(requiredMissing?' (preenchimento pendente)':'')} inputMode="decimal" placeholder={placeholder} readOnly={status==='Salvando…'}
      value={draft??(value===null?'':String(value))}
      onChange={e=>{setDraft(e.target.value);setStatus('');setFailure('');pendingEdit(key.current,true);}} onBlur={e=>{if(!e.currentTarget.parentElement?.contains(e.relatedTarget))void commit();}}
      onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void commit();}if(e.key==='Escape'&&!inFlight.current){
        skipBlur.current=true;setDraft(undefined);setStatus('');setFailure('');pendingEdit(key.current,false);e.currentTarget.blur();
      }}}/>
    {requiredMissing&&<TriangleAlert className="finance-alert" size={13} aria-label={missingHint}/>}
    {allowCarry&&draft!==undefined&&<label className="carry-rate"><input type="checkbox" checked={carry} onChange={e=>setCarry(e.target.checked)}/> Próximos meses</label>}
    {status&&<small role="status" title={failure||undefined}>{status}</small>}
    {(failure||allowCarry&&draft!==undefined)&&status!=='Salvando…'&&<button className="subtle" type="button" onClick={()=>void commit()}>{failure?'Tentar novamente':'Salvar valor'}</button>}
  </div>;
}
export function Accounting({config,month,setMonth,section,data,history,member,historyCtx,open,gotoMonth,refresh}:Context){
  const c=config.company_id, writable=member.role!=='viewer';
  const q=useQuery({queryKey:['routine-data',c],queryFn:()=>loadRoutine(c),refetchInterval:30000});
  const [overlay,setOverlay]=useState<Overlay>(),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [year,setYear]=useState(month.slice(0,4));
  const [celebration,setCelebration]=useState<number>(),[withdrawValue,setWithdrawValue]=useState('');
  const exists=q.data?.months.some(r=>r.month===month);
  const known=history.some(r=>r.competence===month&&r.kind==='payroll');
  const automatic=['mes','contas'].includes(section)&&month<=shifted(today().slice(0,7)+'-01',12);
  useEffect(()=>{
    if(!q.data||exists||known||!writable||!automatic)return;
    let running=true;
    void result(db.rpc('prepare_accounting_month',{c,m:month})).then(()=>{if(running)void q.refetch();})
      .catch(e=>{if(running)setError(e instanceof Error?e.message:'Não foi possível preparar o mês.');});
    return ()=>{running=false;};
  },[c,month,exists,known,writable,automatic,!!q.data]);
  if(q.error)return <p className="error" role="alert">{q.error.message}</p>;
  if(!q.data)return <div className="skeleton" role="status" aria-label="Carregando contabilidade"/>;
  const routine=q.data, report=periodFigures(data,routine,history,month);
  const yearRows=monthDates(year).map(m=>({m,...periodFigures(data,routine,history,m)}));
  const latest=[...new Set([
    ...history.flatMap(r=>r.kind==='payroll'&&r.competence?[r.competence]:[]),
    ...routine.payroll.filter(r=>r.gross!==null).map(r=>r.month),...data.payroll.map(r=>r.month),
  ])].filter(m=>m<=month).sort().map(m=>({m,...periodFigures(data,routine,history,m)})).at(-1);
  const people=report.people, currentMonth=routine.months.find(r=>r.month===month);
  const deductionState=people.some(({record})=>{
    if(!record?.inherited_from)return false;
    const previous=routine.payroll.find(p=>p.professional_id===record.professional_id&&p.month===record.inherited_from);
    return previous&&(['inss','business','bonus','other','tax_rate'] as const).some(key=>Number(previous[key])!==Number(record[key]));
  })?'edited':'inherited';
  async function downloadAccounting(format:'csv'|'xlsx'){
    const label='Contabilidade - '+(section==='anual'||section==='historico'?year:month.slice(0,7));
    const entries=billsForMonth(data,routine,history,month);
    const definitiveTax=(persons:MonthlyPerson[])=>persons.length&&persons.every(p=>reportedTax(p)!==null)?totalKnown(persons.map(reportedTax)):null;
    const bills:ExportCell[][]=[['CONTAS P/ PAGAR',null,null,null,null,null],
      ...entries.map(b=>[b.label,null,b.amount,b.amount!==null&&b.paid>=b.amount?'PAGO':b.paid>0?'PARCIAL':null,null,null]),
      ['Total',null,report.expenses,null,null,null]];
    const boxesRows:ExportCell[][]=[['Caixinhas - Depósito',null,null,null,null,null],
      ['Impostos',definitiveTax(people),null,null,null,null],
      ['Despesas',resolveReserve(config.expense_reserve,month),null,null,null,null],
      ...people.map(p=>['Décimo terceiro - '+p.name,resolveReserve(p.box,month),null,null,null,null])];
    const annual:ExportCell[][]=[['Competência',...people.map(p=>p.name+' · bruto'),'Despesas','Impostos'],
      ...yearRows.map(period=>[monthLabel(period.m),...people.map(p=>period.people.find(x=>x.id===p.id)?.gross??null),period.expenses,definitiveTax(period.people)])];
    try{
      let matrix=section==='anual'||section==='historico'?annual:section==='contas'?bills:section==='caixinhas'?boxesRows:
        monthlyMatrix(monthLabel(month),people,entries,p=>resolveReserve(p.box,month));
      if(section==='mes'&&known){
        const sources=await result<{fingerprint:string;raw_rows:SourceRow[]}[]>(db.from('history_sources').select('fingerprint,raw_rows')
          .eq('company_id',c).eq('competence',month).ilike('filename','Contabilidade%').order('filename'));
        const original=history.find(r=>r.competence===month&&r.kind==='payroll')?.fingerprint;
        const source=sources.find(s=>s.fingerprint===original)??sources[0];
        if(source){
          matrix=sourceMatrix(source.raw_rows);
          const extras=entries.filter(b=>!b.imported);
          if(extras.length)matrix.push([],['Lançamentos adicionais no Finance'],...extras.map(b=>[b.label,null,b.amount]),['Total atualizado',null,report.expenses]);
        }
      }
      if(format==='csv')exportCsv(label,matrix,section==='mes'?',':';');
      else await exportXlsx(label,[{name:'Contabilidade',rows:matrix}]);
    }catch(e){setError(e instanceof Error?e.message:'Falha ao exportar.');}
  }
  const boxes=[...people.map(p=>({id:p.box,label:'Décimo terceiro · '+p.name,person:p})),
    {id:config.expense_reserve,label:'Despesas empresariais',person:undefined},{id:config.tax_reserve,label:'Impostos',person:undefined}];
  const depositFor=(box:string,m:string)=>routine.deposits.find(d=>d.month===m&&d.reserve_id===box&&!d.correction_id);
  const contributionsFor=(box:string,m:string)=>routine.contributions.filter(d=>d.month===m&&d.reserve_id===box&&!d.cancelled_at);
  const confirmedTotal=(box:string,m:string)=>totalKnown([moneyNumber(depositFor(box,m)?.amount),...contributionsFor(box,m).map(d=>Number(d.amount))]);
  const contributionFor=(p:string,kind:'bonus'|'expense',m=month)=>routine.contributions.find(d=>d.month===m&&d.professional_id===p&&d.kind===kind&&!d.cancelled_at);
  const historyFor=(kind:string,m=month)=>history.filter(r=>r.kind===kind&&r.competence===m);
  const resolveReserve=(box:string,m:string)=>{
    const values=historyFor('reserve_plan',m);
    const person=people.find(p=>p.box===box);
    if(box===config.tax_reserve){
      const period=periodFigures(data,routine,history,m);
      return moneyNumber(values.find(r=>r.label==='Impostos')?.amount)??(period.people.every(p=>p.tax!==null)?period.tax:null);
    }
    if(box===config.expense_reserve)return totalKnown(periodFigures(data,routine,history,m).people.map(p=>p.planned.business??moneyNumber(contributionFor(p.id,'expense',m)?.amount)))
      ??moneyNumber(values.find(r=>r.label==='Despesas')?.amount)??moneyNumber(data.reserves.find(r=>r.id===box)?.monthly);
    const plan=routine.plans.find(x=>x.professional_id===person?.id&&x.month===m);
    if(plan)return Number(plan.amount);
    return moneyNumber(values.find(r=>person&&r.label.toLowerCase().endsWith(person.name.toLowerCase()))?.amount)
      ??periodFigures(data,routine,history,m).people.find(p=>p.id===person?.id)?.planned.bonus
      ??moneyNumber(data.reserves.find(r=>r.id===box)?.monthly);
  };
  async function save(run:()=>Promise<void>,close=false){
    setBusy(true);setError('');setMessage('');
    try{await run();if(close)setOverlay(undefined);await q.refetch();refresh();setMessage('Salvo no Supabase.');}
    catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{setBusy(false);}
  }
  async function changePay(record:RoutinePay,fields:Record<string,number|null>){
    for(const value of Object.values(fields))if(value!==null&&(!Number.isFinite(value)||value<0))throw new Error('Informe um valor válido.');
    const saved=await result<{professional_id:string}|null>(db.from('routine_payroll').update(fields).eq('company_id',c)
      .eq('month',month).eq('professional_id',record.professional_id).eq('revision',record.revision).select('professional_id').maybeSingle());
    if(!saved)throw new Error('O registro mudou. Atualize e confira os valores.');
  }
  async function saveEdit(run:()=>Promise<unknown>){
    await run();
    await q.refetch({throwOnError:true});
    refresh();
  }
  function editRate(record:RoutinePay,field_name:'hourly'|'tax_rate',new_value:number|null,carry:boolean){
    if(new_value===null||!Number.isFinite(new_value)||new_value<0||(field_name==='tax_rate'&&new_value>100))throw new Error('Informe um valor válido.');
    return saveEdit(()=>result(db.rpc('edit_routine_rate',{c,m:month,p:record.professional_id,field_name,new_value,expected:record.revision,carry})));
  }
  function editBonus(person:MonthlyPerson,value:number|null){
    if(value===null||!Number.isFinite(value)||value<0)throw new Error('Informe um valor válido.');
    const existing=routine.plans.find(p=>p.month===month&&p.professional_id===person.id);
    const table=db.from('routine_contribution_plans');
    return saveEdit(async()=>{
      const saved=await result(existing?table.update({amount:value}).eq('company_id',c).eq('month',month).eq('professional_id',person.id)
        .eq('amount',existing.amount).select('professional_id').maybeSingle():table.insert({company_id:c,month,professional_id:person.id,amount:value}).select('professional_id').single());
      if(!saved)throw new Error('O valor previsto mudou. Confira o valor atualizado antes de tentar novamente.');
    });
  }
  function checkMonth(key:'accounts_checked'|'deductions_checked',checked:boolean){
    void save(async()=>{await result(db.from('routine_months').update({[key]:checked}).eq('company_id',c).eq('month',month).select('month').single());});
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!overlay||busy)return;
    const form=new FormData(e.currentTarget), value=numeric(form.get('value'));
    await save(async()=>{
      const day=String(form.get('day')??'');
      if(overlay.kind==='payroll'){
        const record=overlay.person.record;
        if(!record||value===null||value<=0)throw new Error('Informe um valor maior que zero.');
        const basis=form.get('basis');
        await changePay(record,{gross_input:basis==='gross'?value:null,hours:basis==='hours'?value:null,manual_days:basis==='days'?value:null});
      }else if(overlay.kind==='expense'){
        if(value===null||value<=0)throw new Error('Informe um valor maior que zero.');
        if(!exists)await result(db.rpc('prepare_accounting_month',{c,m:month}));
        const fields={label:String(form.get('label')).trim(),amount:value,notes:String(form.get('notes')??'')};
        if(overlay.expense){
          const updated=await result(db.from('routine_expenses').update(fields).eq('company_id',c).eq('id',overlay.expense.id)
            .eq('revision',overlay.expense.revision).select('id').maybeSingle());
          if(!updated)throw new Error('A conta mudou. Atualize os dados antes de editar.');
        }else if(form.get('frequency')==='once')await result(db.from('routine_expenses').insert({company_id:c,month,...fields}));
        else await result(db.rpc('register_routine_bill',{c,m:month,bill_label:fields.label,bill_value:value,memo:fields.notes,frequency:form.get('frequency')}));
      }else if(overlay.kind==='payment'){
        if(overlay.undo)await result(db.rpc('undo_routine_expense',{c,expense:overlay.expense.id,d:day,memo:form.get('notes')}));
        else await result(db.rpc('pay_bill_with_payer',{c,expense:overlay.expense.id,account:form.get('account'),paid_on:day,payer:form.get('payer')||null}));
      }else if(overlay.kind==='deposit'){
        if(!overlay.undo&&(value===null||value<=0))throw new Error('Informe um depósito maior que zero.');
        await result(db.rpc('confirm_routine_deposit',{c,m:overlay.month,box:overlay.box,value:overlay.undo?null:value,posted:day,reason:form.get('notes')??''}));
      }else if(overlay.kind==='contribution'){
        await result(db.rpc('confirm_contribution',{c,m:month,p:overlay.person.id,k:overlay.source,
          value:overlay.confirmed?null:overlay.value,d:day||null,memo:form.get('notes')??''}));
      }else{
        if(value===null||value<=0)throw new Error('Informe um valor maior que zero.');
        const posted=await result<boolean>(db.rpc('register_annual_withdrawal',{c,box:overlay.box,year_ref:overlay.year,value,posted:day,reason:form.get('notes')??''}));
        if(posted)setCelebration(value);
      }
    },true);
  }
  const currentExpenses=routine.expenses.filter(r=>r.month===month);
  const linkedTitles=new Set(currentExpenses.flatMap(r=>r.payment_id?[data.cash.find(c=>c.id===r.payment_id)?.title_id]:[]));
  const otherExpenses=data.titles.filter(t=>t.direction==='out'&&t.competence.startsWith(month.slice(0,7))&&t.status!=='cancelled'&&!linkedTitles.has(t.id));
  const importedExpenses=importedBills(history,routine.obligations,month);
  const importedSavings=historyFor('balance').filter(r=>r.details.position==='final');
  const taxTitles=data.titles.filter(t=>t.direction==='out'&&t.competence.slice(0,7)===month.slice(0,7)&&
    t.status!=='cancelled'&&nameOf(data.categories,t.category_id)==='Impostos');
  const reportedTaxes=people.map(reportedTax);
  const taxSummary=[
    ['Estimativa pela alíquota',totalKnown(people.map(p=>moneyNumber(p.record?.estimated_tax)))],
    ['Valor informado',totalKnown(reportedTaxes)],
    ['Pagamentos de impostos registrados',totalKnown(taxTitles.map(t=>Number(t.settled)))],
  ] as const;

  const relevant=known||!!currentMonth;
  const alerts=[
    ...people.filter(p=>p.record&&!p.history&&p.record.reported_tax==null).map(p=>({label:'Informe o imposto de '+p.name,target:'tax-'+p.id,group:'Informações'})),
    ...people.filter(p=>!p.history&&p.gross===null).map(p=>({label:'Informe a remuneração de '+p.name,target:'pay-'+p.id,group:'Informações'})),
    ...currentExpenses.filter(r=>!r.payment_id).map(r=>({label:'Confirme o pagamento de '+r.label,target:'expense-'+r.id,group:'Pagamentos'})),
    ...otherExpenses.filter(r=>Number(r.outstanding)>0).map(r=>({label:'Confira o pagamento de '+r.title,target:'monthly-expenses',group:'Pagamentos'})),
    ...boxes.filter(b=>(resolveReserve(b.id,month)??0)>0&&(b.id===config.expense_reserve?
      !depositFor(b.id,month)&&people.some(p=>(p.planned.business??0)>0&&!contributionFor(p.id,'expense')):
      confirmedTotal(b.id,month)===null)).map(b=>({label:'Confirme a contribuição · '+b.label,target:'monthly-deposits',group:'Depósitos'})),
  ].filter(()=>relevant);
  const checkList=[...people.map(p=>({label:'Remuneração de '+p.name+' informada',done:p.gross!==null})),
    {label:'Abatimentos conferidos',done:known?!historyFor('statement').some(r=>r.issue&&!r.reviewed):!!currentMonth?.deductions_checked},
    {label:'Contas conferidas',done:known?importedExpenses.every(r=>historicalPaid(r)):!!currentMonth?.accounts_checked},
    {label:'Contribuições conferidas',done:relevant&&!alerts.some(a=>a.group==='Depósitos')}];
  const setupButton=writable&&!known&&!exists&&<button className="primary" onClick={()=>void save(async()=>{
    await result(db.rpc('prepare_accounting_month',{c,m:month}));
  })}>Preparar competência</button>;
  const monthBar=<div className="accounting-period">
    <button className="icon" aria-label="Mês anterior" onClick={()=>setMonth(shifted(month,-1))}><ChevronLeft size={18}/></button>
    <strong>{monthLabel(month)}</strong><button className="icon" aria-label="Mês seguinte" onClick={()=>setMonth(shifted(month,1))}><ChevronRight size={18}/></button>
    <button className="secondary" onClick={()=>setMonth(today())}>Mês atual</button>
    <label className="period-month"><CalendarDays size={16}/><input aria-label="Competência" type="month" value={month.slice(0,7)} onChange={e=>e.target.value&&setMonth(e.target.value+'-01')}/></label>
  </div>;
  const payerName=(bill:RoutineExpense)=>people.find(p=>p.id===bill.payer_id)?.name??'Não informado';
  const summary=<div className="bill-summary">{[
    ['Contas previstas',report.expenses],['Pago',report.paid??(report.expenses!==null?0:null)],['Falta pagar',report.pending??(report.expenses!==null?0:null)]
  ].map(([label,value])=><div key={label}><small>{label}</small><strong>{amount(value as number|null)}</strong></div>)}</div>;
  const personTotals=<Panel title="Acerto por pessoa" sub="Contribuições para despesas e décimo terceiro da competência.">
    <Table headers={['Pessoa','Previsto','Quitado','Falta contribuir','Contas pagas pela pessoa']} rows={people.map(p=>{
      const due=totalKnown([resolveReserve(p.box,month),p.planned.business]);
      const combined=depositFor(config.expense_reserve,month);
      const settled=totalKnown([moneyNumber(contributionFor(p.id,'expense')?.amount),confirmedTotal(p.box,month)]);
      const uncertain=!!combined&&!contributionFor(p.id,'expense');
      const attributed=currentExpenses.filter(b=>b.payment_id&&b.payer_id===p.id);
      const remaining=uncertain||due===null?null:Math.max(0,due-(settled??0));
      const complete=remaining===0&&settled!==null&&settled>0;
      return [p.name,amount(due),complete?<span className="paid-mark"><Check size={15}/> Quitado · {amount(settled)}</span>:amount(uncertain?null:settled??0),
        <strong className={complete?'paid-mark':remaining?'waiting-mark':''}>{amount(remaining)}</strong>,
        <span title="Pagamento registrado na conta financeira da empresa. O pagador identifica quem efetuou a operação.">{brl(attributed.reduce((total,b)=>total+Number(b.amount),0))}</span>];
    })}/>
  </Panel>;
  const expensesBlock=<div id="monthly-expenses"><Panel title="Contas da empresa" sub={report.expenses===null?'Nenhuma despesa informada':amount(report.expenses)+' em contas da competência'}
    action={writable&&<button className="secondary" onClick={()=>known?open({kind:'title',direction:'out'}):setOverlay({kind:'expense'})}><Plus size={16}/> Adicionar despesa</button>}>
    <Table sticky headers={['Conta','Frequência','Valor','Status','Pagamento','Pagador','Observação']} rows={[
      ...importedExpenses.map(r=>[r.label,scheduleFor(r.label,routine.obligations)?.annual_month?'Anual':'Histórico',
        brl(Math.abs(Number(r.amount))),historicalPaid(r)?paid:'Sem confirmação',
        r.confirmed_day?fmtDate(r.confirmed_day):'Data não informada','Não informado','Histórico · linha '+r.source_line]),
      ...currentExpenses.map(r=>[<span id={'expense-'+r.id} className="row-actions">{!r.payment_id&&relevant&&<TriangleAlert size={15} className="finance-alert" aria-label="Pagamento pendente"><title>Pagamento pendente</title></TriangleAlert>}{r.label}
        {r.inherited_from&&<MonthStatus kind={r.payment_id?'confirmed':r.revision>1?'edited':'inherited'} title={monthLabel(r.inherited_from)}/>}</span>,r.obligation_id?(routine.obligations.find(o=>o.id===r.obligation_id)?.annual_month?'Anual':'Mensal'):'Avulsa',
        writable&&!r.payment_id?<InlineNumber value={Number(r.amount)} onSave={value=>saveEdit(async()=>{
          if(value===null||value<=0||!Number.isFinite(value))throw new Error('Informe um valor maior que zero.');
          await result(db.from('routine_expenses').update({amount:value}).eq('company_id',c).eq('id',r.id).eq('revision',r.revision).select('id').single());
        })}/>:brl(r.amount),
        r.payment_id?paid:pending,writable?<label className="row-actions"><input className="payment-check" disabled={busy} aria-label={'Pagamento de '+r.label} type="checkbox" checked={!!r.payment_id}
          onChange={()=>setOverlay({kind:'payment',expense:r,undo:!!r.payment_id})}/>{r.payment_day?fmtDate(r.payment_day):'Confirmar'}</label>:
          r.payment_day?fmtDate(r.payment_day):'—',r.payment_id?payerName(r):'—',
          writable&&!r.payment_id?<button className="text" onClick={()=>setOverlay({kind:'expense',expense:r})}>{r.notes||'Editar observação'}</button>:r.notes||'—']),
      ...otherExpenses.map(r=>[r.title,r.recurring_id?'Recorrente':'Avulsa',brl(r.amount),r.payment_status==='settled'?paid:Number(r.settled)>0?<span className="waiting-mark">Parcial</span>:r.payment_status==='late'?<span className="badge late">Vencido</span>:pending,
        <button className="subtle" onClick={()=>open({kind:'entry',item:r})}>Detalhes</button>,'—',r.notes||'—']),
    ]}/>
  </Panel></div>;
  function boxCheckbox(box:string,m:string,value:number|null){
    const confirmed=depositFor(box,m), enabled=writable&&m<=today().slice(0,7)+'-01'&&(confirmed||value!==null&&value>0);
    return <label className="row-actions"><input aria-label={'Confirmação '+nameOf(data.reserves,box)+' '+monthLabel(m)}
      type="checkbox" checked={!!confirmed} disabled={!enabled} onChange={()=>setOverlay({kind:'deposit',box,value,month:m,undo:!!confirmed})}/>
      <span>{amount(confirmed?Number(confirmed.amount):value)}</span></label>;
  }
  function contributionStatus(box:string,m:string){
    const confirmed=confirmedTotal(box,m),expected=resolveReserve(box,m);
    if(confirmed!==null&&expected!==null&&confirmed<expected)return <span className="waiting-mark" title={'Falta '+amount(expected-confirmed)}>Parcial · {amount(confirmed)}</span>;
    return confirmed!==null?<span className="paid-mark"><Check size={15}/>{amount(confirmed)}</span>:
      <span className="muted">Não confirmado</span>;
  }
  const depositsBlock=<div id="monthly-deposits"><Panel title="Depósitos nas caixinhas" sub="Os valores previstos ficam separados das confirmações e dos saldos informados.">
    {section==='mes'&&<Table sticky headers={['Contribuição','Previsto','Confirmação','Status']} rows={[
      ...people.flatMap(p=>(['bonus','expense'] as const).map(source=>{
        const box=source==='bonus'?p.box:config.expense_reserve;
        const saved=contributionFor(p.id,source), legacy=depositFor(box,month);
        const expected=source==='bonus'?resolveReserve(p.box,month):p.planned.business??moneyNumber(saved?.amount);
        return [(source==='bonus'?'Décimo terceiro · ':'Despesas · ')+p.name,
          writable&&!legacy&&!saved&&(source==='bonus'&&relevant||source==='expense'&&p.record&&!p.history)?
            <InlineNumber value={expected} label={'Contribuição de '+p.name} onSave={n=>source==='bonus'?editBonus(p,n):
              saveEdit(()=>changePay(p.record!,{business:n??0}))}/>:amount(expected),
          writable&&!legacy&&(!!saved||relevant&&!!expected&&expected>0)?<input type="checkbox" aria-label={'Confirmar '+source+' de '+p.name}
            checked={!!saved} onChange={()=>setOverlay({kind:'contribution',person:p,source,value:expected,confirmed:saved})}/>:'—',
          saved?<span className="paid-mark"><Check size={15}/>{amount(Number(saved.amount))}{saved.historical?' · Histórico':''}</span>:
            legacy?'Consolidado anteriormente':expected&&relevant?<span className="waiting-mark"><TriangleAlert size={15}/> Pendente</span>:'—'];
      })),
      [<strong>Total de despesas empresariais</strong>,amount(resolveReserve(config.expense_reserve,month)),'—',contributionStatus(config.expense_reserve,month)],
      ['Impostos',amount(resolveReserve(config.tax_reserve,month)),boxCheckbox(config.tax_reserve,month,resolveReserve(config.tax_reserve,month)),
        contributionStatus(config.tax_reserve,month)],
    ]}/>}
    <Table sticky headers={['Caixinha','Previsto','Total confirmado','Saldo movimentado','Saldo histórico informado']} rows={boxes.map(b=>{
      const r=data.reserves.find(r=>r.id===b.id);
      const snapshot=b.person?latestReportedReserve(history,month,b.person.name):history.filter(h=>h.kind==='balance'&&h.details.position==='final'&&(
        b.id===config.expense_reserve&&h.competence!==null&&h.competence<=month&&h.label.toLowerCase().startsWith('resto')||
        b.id===config.tax_reserve&&h.competence===null&&h.label==='Impostos')).sort((a,b)=>(b.competence??'').localeCompare(a.competence??''))[0];
      return [b.label,amount(resolveReserve(b.id,month)),contributionStatus(b.id,month),
        data.moves.some(m=>m.source_id===b.id||m.destination_id===b.id)?amount(moneyNumber(r?.balance)):'—',
        snapshot&&snapshot.amount!==null?<span title={snapshot.issue??undefined}>{brl(snapshot.amount)} · {snapshot.competence?monthLabel(snapshot.competence):'Geral, sem data'}</span>:'—'];
    })}/>
  </Panel></div>;
  function statement(p:MonthlyPerson){
    const text=['Contabilidade — '+monthLabel(month),p.name,'Salário bruto: '+amount(p.gross),
      ...keys.map(k=>labels[k]+': '+amount(p.applied[k])),'Total líquido: '+amount(p.net)];
    return <Panel key={p.id} title={'Demonstrativo · '+p.name} sub={p.history?'Histórico importado':'Valores aplicados na competência'}
      action={p.gross!==null&&<div className="row-actions"><button className="secondary" onClick={async()=>{
        try{await navigator.clipboard.writeText(text.join('\n'));setMessage('Demonstrativo copiado.');}catch{setError('Não foi possível copiar neste navegador.');}
      }}><Copy size={15}/> Copiar</button><button className="icon" aria-label={'Exportar demonstrativo '+p.name}
        onClick={()=>csv('demonstrativo-'+p.name+'-'+month.slice(0,7),['Campo','Valor'],[['Salário bruto',p.gross??''],...keys.map(k=>[labels[k],p.applied[k]??'']),['Líquido',p.net??'']])}><Download size={17}/></button></div>}>
      <Table headers={['Descrição','Valor']} rows={[['Salário bruto',amount(p.gross)],...keys.map(k=>[labels[k],amount(p.applied[k])]),
        [<strong>Total líquido</strong>,<strong className="net-value">{amount(p.net)}</strong>]]}/></Panel>;
  }
  const yearSelector=<label className="filter"><span>Ano</span><input aria-label="Ano" type="number" min="2000" max="9998" value={year}
    onChange={e=>e.target.value.length===4&&setYear(e.target.value)}/></label>;
  const selectedYearRows=yearRows.filter(r=>r.hasData);
  const canOperate=writable&&section==='mes';
  const withdrawalBalance=overlay?.kind==='withdrawal'?moneyNumber(data.reserves.find(r=>r.id===overlay.box)?.balance):null;
  const withdrawalPerson=overlay?.kind==='withdrawal'?people.find(p=>p.box===overlay.box):undefined;
  const withdrawYear=Number(month.slice(0,4))-1;
  const payrollBasis=overlay?.kind==='payroll'?(overlay.basis??(overlay.person.hours===null?'gross':'hours')):undefined;
  const payrollValue=overlay?.kind==='payroll'?overlay.person[payrollBasis!]??'':'';
  return <>
    {message&&<p className="notice" role="status">{message}</p>}
    {error&&!overlay&&<p className="error" role="alert">{error}</p>}
    <div className="row-actions accounting-export"><button className="secondary" onClick={()=>void downloadAccounting('csv')}><Download size={15}/> CSV</button>
      <button className="secondary" onClick={()=>void downloadAccounting('xlsx')}><Download size={15}/> XLSX</button></div>
    {['mes','contas','caixinhas'].includes(section)&&monthBar}
    {section==='mes'&&<>
      <div className="competence-track">{monthDates(month.slice(0,4)).map(m=>{
        const filled=history.some(r=>r.competence===m)||routine.payroll.some(r=>r.month===m&&r.gross!==null);
        return <button className={m===month?'active':''} key={m} onClick={()=>setMonth(m)}>{monthLabel(m).split(' ')[0].slice(0,3)}{filled?' •':''}</button>;
      })}</div>
      {summary}
      <Panel title="Conferência do mês" sub={checkList.filter(x=>x.done).length+' de '+checkList.length+' etapas · '+Math.round(100*checkList.filter(x=>x.done).length/(checkList.length||1))+'% concluídas'} action={setupButton}>
        <div className="padded accounting-check"><progress aria-label="Progresso da conferência" max={checkList.length} value={checkList.filter(x=>x.done).length}/>
          {relevant&&<div className="row-actions">{['Informações','Pagamentos','Depósitos'].map(group=><span className="badge" key={group}>{group} · {alerts.filter(a=>a.group===group).length}</span>)}</div>}
          {alerts.length>0&&<div className="finance-pending">{alerts.map(a=><button key={a.label} className="subtle" title="Ir ao item pendente" onClick={()=>{
            const target=document.getElementById(a.target);target?.scrollIntoView({block:'center'});
            const field=target?.closest('tr')?.querySelector<HTMLElement>('input.missing-required,input[type=checkbox],button')??target?.querySelector<HTMLElement>('input,button');
            field?.focus({preventScroll:true});
          }}><TriangleAlert size={15}/>{a.label}</button>)}</div>}
          {relevant&&!alerts.length&&checkList.every(x=>x.done)&&<p className="paid-mark"><Check size={16}/> Tudo certo! A contabilidade deste mês está em dia.</p>}
          {currentMonth&&writable&&<div className="row-actions">
            <label><input type="checkbox" checked={currentMonth.deductions_checked} onChange={e=>checkMonth('deductions_checked',e.target.checked)}/> Conferir abatimentos</label>
            <label><input type="checkbox" checked={currentMonth.accounts_checked} onChange={e=>checkMonth('accounts_checked',e.target.checked)}/> Conferir contas</label>
          </div>}
        </div>
      </Panel>
      {report.people.every(p=>p.gross===null)&&latest&&latest.m!==month&&<Panel title="Última competência consolidada"
        sub={monthLabel(latest.m)} action={<button className="secondary" onClick={()=>setMonth(latest.m)}>Consultar mês</button>}>
        <Table headers={['Profissional','Bruto','Líquido']} rows={latest.people.map(p=>[p.name,amount(p.gross),amount(p.net)])}/>
        <div className="padded"><p>Bruto acumulado em {year}: {amount(totalKnown(yearRows.flatMap(r=>r.people.map(p=>p.gross))))} · Despesas: {amount(totalKnown(yearRows.map(r=>r.expenses)))}</p></div>
      </Panel>}
      <div className="monthly-payroll"><Panel title="Remunerações" sub="O valor da hora passa para as próximas competências. Cada profissional pode vincular seu calendário em Horas trabalhadas.">
        <Table sticky headers={['Profissional','Valor/hora','Dias','Horas','Bruto','Alíquota (%)','Imposto da competência','Líquido calculado','']} rows={people.map(p=>[
          <div id={'pay-'+p.id} className="month-cell"><strong>{p.name}</strong>
            {p.record?.work_origin==='calendar'?<MonthStatus kind="calendar"/>:p.record?.work_origin==='manual'?<MonthStatus kind="edited" title="Base manual desta competência"/>:
              relevant&&p.gross===null?<MonthStatus kind="missing" title="Informe dias, horas ou bruto da competência"/>:null}
          </div>,
          <div className="month-cell">{canOperate&&p.record&&!p.history?<InlineNumber value={p.hourly} label={'Valor da hora · '+p.name}
            onSave={v=>editRate(p.record!,'hourly',v,false)}/>:amount(p.hourly)}
            {p.record?.hourly_edited?<MonthStatus kind="edited"/>:p.record?.rate_month?<MonthStatus kind="inherited" title={monthLabel(p.record.rate_month)}/>:null}</div>,
          canOperate&&p.record&&!p.history?<InlineNumber value={p.days} label={'Dias · '+p.name} onSave={n=>saveEdit(()=>changePay(p.record!,{hours:null,gross_input:null,manual_days:n}))}/>:p.days??'—',
          canOperate&&p.record&&!p.history?<InlineNumber value={p.hours} label={'Horas · '+p.name} onSave={n=>saveEdit(()=>changePay(p.record!,{hours:n,gross_input:null,manual_days:null}))}/>:p.hours??'—',
          canOperate&&p.record&&!p.history?<InlineNumber value={moneyNumber(p.record.gross_input)} placeholder={p.gross===null?'Informar':brl(p.gross)} label={'Bruto · '+p.name} requiredMissing={relevant&&p.gross===null}
            onSave={n=>saveEdit(()=>changePay(p.record!,{gross_input:n,hours:null,manual_days:null}))}/>:amount(p.gross),
          canOperate&&p.record&&!p.history?<InlineNumber value={p.rate} label={'Alíquota · '+p.name} allowCarry={isAdmin(member)}
            onSave={(v,carry)=>editRate(p.record!,'tax_rate',v,carry)}/>:p.rate===null?'—':p.rate+'%',<div className="month-cell" id={'tax-'+p.id}>
            {canOperate&&p.record&&!p.history?<><InlineNumber value={moneyNumber(p.record.reported_tax)} label={'Imposto informado · '+p.name}
              requiredMissing={p.record.reported_tax==null} missingHint="Informe o imposto real desta competência, inclusive quando for zero."
              onSave={n=>saveEdit(()=>changePay(p.record!,{reported_tax:n}))}/>
              <small>{p.record.reported_tax!=null?'Informado':p.record.estimated_tax!=null?'Estimativa · '+brl(p.record.estimated_tax):'A informar'}</small></>:amount(p.tax)}
          </div>,amount(p.net),
          canOperate&&p.record&&!p.history?<div className="month-cell">
            <button className={p.gross===null?'primary':'secondary'} onClick={()=>setOverlay({kind:'payroll',person:p})}>{p.gross===null?'Informar':'Editar base'}</button>
            {p.record.calendar_enabled&&p.record.work_origin==='manual'&&<button className="text" disabled={busy} onClick={()=>void save(()=>changePay(p.record!,{hours:null,gross_input:null,manual_days:null}))}>Usar calendário</button>}
          </div>:p.history?'Histórico':'—',
        ])}/>
      </Panel></div>
      <Panel title="Abatimentos" sub="Os valores planejados são reaproveitados. Ajustes aplicados valem para esta competência."
        action={currentMonth?.deductions_checked?<MonthStatus kind="confirmed"/>:people.some(p=>p.record?.inherited_from)?<MonthStatus kind={deductionState}/> :undefined}>
        <Table sticky headers={['Abatimento',...people.flatMap(p=>[p.name+' · planejado',p.name+' · aplicado'])]} rows={[
          ...keys.map(k=>[labels[k],...people.flatMap(p=>{
            const record=p.record;
            const appliedField=k==='tax'?undefined:('applied_'+k) as 'applied_inss'|'applied_business'|'applied_bonus'|'applied_other';
            return [k!=='tax'&&record&&writable&&!p.history?<InlineNumber value={p.planned[k]} label={labels[k]+' planejado · '+p.name} onSave={n=>saveEdit(()=>changePay(record,{[k]:n??0}))}/>:amount(p.planned[k]),
              appliedField&&record&&writable?<InlineNumber value={moneyNumber(record[appliedField])} placeholder={p.applied[k]===null?'Informar':brl(p.applied[k]!)}
                label={labels[k]+' aplicado · '+p.name} onSave={n=>saveEdit(()=>changePay(record,{[appliedField]:n}))}/>:amount(p.applied[k])];
          })]),['Total',...people.flatMap(p=>[amount(totalKnown(Object.values(p.planned))),amount(totalKnown(Object.values(p.applied)))])],
        ]}/>
      </Panel>
      {expensesBlock}{personTotals}{depositsBlock}
      {month.slice(5,7)==='01'&&month<=today()&&<Panel title={'Retirada do décimo terceiro · '+withdrawYear}>
        <Table headers={['Profissional','Saldo disponível','Retirada']} rows={people.map(p=>{
          const done=routine.withdrawals.find(w=>w.reserve_id===p.box&&w.contribution_year===withdrawYear);
          const balance=moneyNumber(data.reserves.find(r=>r.id===p.box)?.balance);
          return [p.name,amount(balance),done?<span className="paid-mark"><Check size={15}/>{brl(done.amount)} · {fmtDate(done.posted_day)}</span>:
            canOperate?<button className="primary" disabled={!balance||balance<=0} onClick={()=>{setWithdrawValue('');setOverlay({kind:'withdrawal',box:p.box,year:withdrawYear});}}>Confirmar retirada da caixinha</button>:'Pendente'];
        })}/></Panel>}
      <div className="individual-grid">{people.map(statement)}</div>
      <Panel title="Saldo e controle financeiro" sub="Os saldos informados pelos CSVs precisam de conciliação."
        action={isAdmin(member)&&!data.cash.length&&<button className="secondary" onClick={()=>open(data.accounts.length?{kind:'cash',operation:'opening'}:{kind:'account'})}>
          {data.accounts.length?'Registrar saldo inicial':'Cadastrar conta financeira'}</button>}>
        <Table headers={['Indicador','Valor']} rows={[...taxSummary.map(([label,value])=>[label,amount(value)]),['Contas confirmadas como pagas',amount(report.paid)],
          ['Contas pendentes cadastradas',amount(report.pending)],['Contribuições confirmadas',amount(report.deposit)],
          ['Líquido informado ou calculado',amount(report.net)],...importedSavings.map(r=>[r.label+' · '+String(r.details.heading??''),amount(moneyNumber(r.amount))])]}/>
      </Panel>
      {historyFor('expense').some(r=>r.amount===null)&&<p className="padded">Referências sem valor permanecem disponíveis no histórico da importação.</p>}
    </>}
    {section==='contas'&&<><ObligationBoard {...{data,routine,history,month,setMonth,writable}} company={c}
      onPayment={expense=>setOverlay({kind:'payment',expense,undo:!!expense.payment_id})}
      onTitle={item=>open({kind:'entry',item})} onEdit={expense=>setOverlay({kind:'expense',expense})}
      onAdd={()=>known?open({kind:'title',direction:'out'}):setOverlay({kind:'expense'})}
      refresh={()=>saveEdit(async()=>{})}/>
      <Panel title="Impostos da competência" sub={monthLabel(month)}>
        <Table headers={['Registro','Valor']} rows={taxSummary.map(([label,value])=>[label,amount(value)])}/>
      </Panel>
      {personTotals}
      {history.some(r=>r.kind==='annual')&&<details className="source-details"><summary>Referências originais da planilha Geral</summary>
        <HistoricalGrid title="Origem dos valores" rows={history.filter(r=>r.kind==='annual')} ctx={historyCtx}
          columns={[{label:'Anotação original',render:r=>String(r.details.status??'')}]}/></details>}</>}
    {section==='caixinhas'&&<>{depositsBlock}<Panel title="Décimo terceiro · controle anual" action={yearSelector}>
      <Table sticky headers={['Mês',...people.map(p=>p.name),'Total confirmado']} rows={monthDates(year).map(m=>[
        monthLabel(m),...people.map(p=>contributionStatus(p.box,m)),
        amount(totalKnown(people.map(p=>confirmedTotal(p.box,m))))])}/>
      <div className="padded individual-grid">{people.map(p=>{
        const monthly=monthDates(year);
        const actual=monthly.map(m=>confirmedTotal(p.box,m)).filter(n=>n!==null);
        const expected=totalKnown(monthly.map(m=>resolveReserve(p.box,m))), total=totalKnown(actual);
        const done=routine.withdrawals.find(w=>w.reserve_id===p.box&&w.contribution_year===Number(year));
        const snapshot=latestReportedReserve(history,year+'-12-01',p.name);
        const throughSnapshot=snapshot?.competence?totalKnown(monthly.filter(m=>m<=snapshot.competence!).map(m=>confirmedTotal(p.box,m))):null;
        return <div className="reserve-routine" key={p.id}><strong>{p.name}</strong><p>Acumulado confirmado: {amount(total)} · {actual.length} de 12 meses</p>
          <p>Previsto: {amount(expected)} · Restante: {amount(expected===null?null:Math.max(0,expected-(total??0)))}</p>
          <p>{done?'Retirada confirmada: '+brl(done.amount)+' em '+fmtDate(done.posted_day):'Retirada prevista para janeiro de '+(Number(year)+1)}</p>
          {throughSnapshot!==null&&snapshot?.amount!=null&&snapshot.competence&&<p>Em {monthLabel(snapshot.competence)}, saldo informado {brl(snapshot.amount)} · Contribuições até a data {brl(throughSnapshot)} · Diferença a conciliar {brl(throughSnapshot-Number(snapshot.amount))}</p>}</div>;
      })}</div></Panel>
      <Panel title="Contribuições para despesas por profissional" action={yearSelector}><Table sticky headers={['Mês',...people.map(p=>p.name),'Total confirmado']} rows={monthDates(year).map(m=>[
        monthLabel(m),...people.map(p=>{const item=contributionFor(p.id,'expense',m);return item?<span className="paid-mark"><Check size={15}/>{brl(item.amount)}</span>:'—';}),
        contributionStatus(config.expense_reserve,m),
      ])}/></Panel>
      <Panel title="Despesas e impostos" sub="Use o controle mensal para confirmar depósitos pelo valor da competência.">
        <Table headers={['Descrição','Valor']} rows={[...people.map(p=>['Imposto calculado · '+p.name,amount(p.tax)]),['Impostos · total previsto',amount(report.tax)],
          ['Saldo anterior informado · despesas',amount(moneyNumber(historyFor('balance').find(r=>r.details.position==='anterior'&&r.label.toLowerCase().startsWith('resto'))?.amount))],
          ['Despesas do mês',amount(report.expenses)],['Depósito de despesas',amount(confirmedTotal(config.expense_reserve,month))],
          ['Depósito de impostos',amount(moneyNumber(depositFor(config.tax_reserve,month)?.amount))],
          ['Pagamentos de impostos registrados',amount(totalKnown(data.titles.filter(t=>t.competence.startsWith(month.slice(0,7))
            &&nameOf(data.categories,t.category_id)==='Impostos'&&Number(t.settled)>0).map(t=>Number(t.settled))))]]}/>
      </Panel></>}
    {section==='anual'&&<AnnualDashboard {...{year,yearRows,yearSelector,people,routine,history,data,gotoMonth}}/>}
    {section==='historico'&&<>
      <Panel title="Competências" action={yearSelector}><Table sticky headers={['Mês',...people.map(p=>p.name+' bruto'),'Despesas','Impostos','Depósitos confirmados','Conferência']}
        rows={selectedYearRows.map(r=>[<button className="subtle" onClick={()=>gotoMonth(r.m)}>{monthLabel(r.m)}</button>,...people.map(p=>amount(r.people.find(k=>k.id===p.id)?.gross??null)),
          amount(r.expenses),amount(r.tax),amount(r.deposit),r.people.some(p=>p.history)?'Histórico':routine.months.find(m=>m.month===r.m)?.accounts_checked?'Contas conferidas':'Em aberto'])}/></Panel>
    </>}
    {overlay&&<Modal title={overlay.kind==='payroll'?'Remuneração · '+overlay.person.name:overlay.kind==='expense'?(overlay.expense?'Editar conta':'Adicionar despesa'):
      overlay.kind==='payment'?(overlay.undo?'Estornar pagamento':'Confirmar pagamento'):overlay.kind==='withdrawal'?'Confirmar retirada anual':
        overlay.kind==='contribution'?(overlay.confirmed?'Corrigir contribuição':'Confirmar contribuição'):overlay.undo?'Corrigir depósito':'Confirmar depósito'}
      onClose={()=>{if(!busy){setOverlay(undefined);setError('');}}}><form className="dialog-form" onSubmit={submit}>
      {overlay.kind==='payroll'&&<label className="field"><span>Base</span><select name="basis" aria-label="Base da remuneração" value={payrollBasis}
        onChange={event=>setOverlay({...overlay,basis:event.target.value as PayrollBasis})}>
        <option value="gross">Remuneração bruta</option><option value="hours">Horas trabalhadas</option><option value="days">Dias trabalhados</option></select></label>}
      {overlay.kind==='expense'&&<label className="field"><span>Conta</span><input name="label" required maxLength={150} defaultValue={overlay.expense?.label}/></label>}
      {overlay.kind==='expense'&&!overlay.expense&&<label className="field">Frequência<select name="frequency" defaultValue="monthly"><option value="monthly">Mensal</option><option value="annual">Anual neste mês</option><option value="once">Somente esta competência</option></select></label>}
      {overlay.kind==='payment'&&!overlay.undo&&<label className="field">Quem pagou?<select name="payer" defaultValue={people.find(p=>data.professionals.find(v=>v.id===p.id)?.user_id===member.user_id)?.id??''}>
        <option value="">Não informado</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      {overlay.kind==='payment'&&<><strong>{overlay.expense.label} · {brl(overlay.expense.amount)}</strong>
        {overlay.undo?<p>O pagamento será estornado, com preservação do registro original.</p>:data.accounts.some(a=>a.active)?<label className="field"><span>Conta financeira</span><select name="account" required>
          {data.accounts.filter(a=>a.active).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>:
          <><p>Cadastre a conta usada no pagamento.</p>{isAdmin(member)&&<button className="secondary" type="button" onClick={()=>{setOverlay(undefined);open({kind:'account'});}}>Cadastrar conta</button>}</>}</>}
      {overlay.kind==='contribution'&&<p><strong>{overlay.person.name}</strong> · {overlay.source==='expense'?'Despesas empresariais':'Décimo terceiro'} · {amount(overlay.confirmed?Number(overlay.confirmed.amount):overlay.value)}</p>}
      {['payroll','expense','withdrawal'].includes(overlay.kind)||overlay.kind==='deposit'&&!overlay.undo?<label className="field"><span>{overlay.kind==='payroll'?'Valor da base':'Valor (R$)'}</span>
        <input key={payrollBasis} name="value" required inputMode="decimal" onChange={overlay.kind==='withdrawal'?e=>setWithdrawValue(e.target.value):undefined}
          defaultValue={overlay.kind==='deposit'?overlay.value??'':overlay.kind==='payroll'?payrollValue:
            overlay.kind==='expense'?overlay.expense?.amount??'':''}/></label>:null}
      {(['payment','deposit','withdrawal'].includes(overlay.kind)||overlay.kind==='contribution'&&!overlay.confirmed?.historical)&&
        <label className="field"><span>Data real</span><input type="date" max={overlay.kind==='withdrawal'?((overlay.year+1)+'-01-31'<today()?(overlay.year+1)+'-01-31':today()):today()}
          min={overlay.kind==='withdrawal'?(overlay.year+1)+'-01-01':undefined} name="day" required
          defaultValue={overlay.kind==='withdrawal'&&today().slice(0,7)!==(overlay.year+1)+'-01'?'':today()}/></label>}
      {overlay.kind==='withdrawal'&&<div><p>{withdrawalPerson?.name} · Reserva de {overlay.year}</p>
        <p>Disponível: {amount(withdrawalBalance)} · Saldo restante: {amount(withdrawalBalance===null||!Number.isFinite(numeric(withdrawValue)??0)?null:withdrawalBalance-(numeric(withdrawValue)??0))}</p></div>}
      {overlay.kind==='deposit'&&!overlay.undo&&!data.cash.length&&<div className="notice">
        <p>Registre primeiro o saldo financeiro disponível. Os saldos históricos não entram automaticamente no caixa registrado.</p>
        {isAdmin(member)&&<button type="button" className="secondary" onClick={()=>{setOverlay(undefined);
          open(data.accounts.length?{kind:'cash',operation:'opening'}:{kind:'account'});}}>
          {data.accounts.length?'Registrar saldo inicial':'Cadastrar conta financeira'}</button>}
      </div>}
      {overlay.kind!=='payroll'&&(overlay.kind!=='payment'||overlay.undo)&&<label className="field"><span>{('undo' in overlay&&overlay.undo)||overlay.kind==='contribution'&&overlay.confirmed?'Motivo da correção':'Observação'}</span>
        <textarea name="notes" defaultValue={overlay.kind==='expense'?overlay.expense?.notes:undefined}
          required={!!(('undo' in overlay&&overlay.undo)||overlay.kind==='contribution'&&overlay.confirmed)}/></label>}
      {error&&<p className="error" role="alert">{error}</p>}
      <footer><button className={'primary'+(overlay.kind==='payment'&&!overlay.undo?' confirm':'')} aria-busy={busy} disabled={busy||overlay.kind==='payment'&&!overlay.undo&&!data.accounts.some(a=>a.active)}>{busy?'Salvando…':'Confirmar'}</button></footer>
    </form></Modal>}
    {celebration!==undefined&&!overlay&&<Modal title="Meta concluída!" onClose={()=>setCelebration(undefined)}>
      <div className="padded withdrawal-celebration"><Check size={40}/><strong>{brl(celebration)}</strong>
        <p>Você concluiu mais um ciclo de economia. Seu décimo terceiro está disponível para aproveitar.</p>
        <button className="primary" onClick={()=>setCelebration(undefined)}>Fechar</button></div>
    </Modal>}
  </>;
}
