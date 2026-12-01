import type {Data} from './data';
import type {History} from './workspace-data';
import type {RoutineData,RoutinePay} from './routine-data';

const normalize=(s:string)=>s.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
export const monthDates=(year:string)=>Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0')+'-01');
export const moneyNumber=(value:unknown):number|null=>value==null||value===''||!Number.isFinite(Number(value))?null:Number(value);
export const totalKnown=(values:(number|null)[]):number|null=>values.some(v=>v!==null)?values.reduce<number>((n,v)=>n+Math.round((v??0)*100),0)/100:null;
export type DeductionKey='inss'|'business'|'tax'|'bonus'|'other';
export type MonthlyPerson={id:string;name:string;box:string;hourly:number|null;days:number|null;hours:number|null;gross:number|null;rate:number|null;tax:number|null;
  net:number|null;planned:Record<DeductionKey,number|null>;applied:Record<DeductionKey,number|null>;record?:RoutinePay;history:boolean};
export function peopleForMonth(data:Data,routine:RoutineData,history:History[],m:string):MonthlyPerson[]{
  return routine.people.map(v=>{
    const name=data.professionals.find(p=>p.id===v.professional_id)?.name??'Profissional';
    const samePerson=(r:History)=>r.competence===m&&r.person!==null&&normalize(r.person)===normalize(name);
    const historic=history.find(r=>samePerson(r)&&r.kind==='payroll');
    const planned=history.find(r=>samePerson(r)&&r.kind==='planned_deduction');
    const statement=history.filter(r=>samePerson(r)&&r.kind==='statement');
    const getStatement=(key:string)=>moneyNumber(statement.find(r=>normalize(r.label)===key)?.amount);
    const r=routine.payroll.find(p=>p.professional_id===v.professional_id&&p.month===m);
    const standard=data.rates.filter(a=>a.professional_id===v.professional_id&&(a.valid_from==='-infinity'||a.valid_from<=m))
      .sort((a,b)=>a.valid_from.localeCompare(b.valid_from)).at(-1);
    const old=data.payroll.find(p=>p.professional_id===v.professional_id&&p.month===m);
    const fields=historic?{
      inss:moneyNumber(planned?.details.inss),business:moneyNumber(planned?.details.help),tax:moneyNumber(planned?.details.tax),
      bonus:moneyNumber(planned?.details.bonus),other:null,
    }:{inss:moneyNumber(r?.inss),business:moneyNumber(r?.business),tax:moneyNumber(r?.tax??old?.tax),bonus:moneyNumber(r?.bonus),other:moneyNumber(r?.other)};
    const applied=historic?{
      inss:getStatement('abatimento - inss'),business:getStatement('abatimento - empresa'),tax:getStatement('abatimento - imposto'),
      bonus:getStatement('abatimento - caixinha'),other:null,
    }:{inss:moneyNumber(r?.applied_inss)??fields.inss,business:moneyNumber(r?.applied_business)??fields.business,tax:fields.tax,
      bonus:moneyNumber(r?.applied_bonus)??fields.bonus,other:moneyNumber(r?.applied_other)??fields.other};
    return {id:v.professional_id,name,box:v.bonus_reserve,history:!!historic,record:r,
      hourly:moneyNumber(historic?historic.details.hourly:r?.hourly??standard?.hourly),
      days:moneyNumber(historic?.details.days)??moneyNumber(r?.effective_days)??(r?.hours!=null&&Number(r.daily_hours)>0?Number(r.hours)/Number(r.daily_hours):null),
      hours:moneyNumber(historic?historic.details.hours:r?.effective_hours??r?.hours??old?.hours),gross:moneyNumber(historic?historic.amount:r?.gross??old?.gross),
      rate:moneyNumber(historic?historic.details.tax_rate:r?.tax_rate??standard?.tax_rate),
      tax:moneyNumber(historic?historic.details.tax:r?.tax??old?.tax),
      net:historic?getStatement('total'):moneyNumber(r?.net??old?.net),planned:fields,applied};
  }).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
}
export function periodFigures(data:Data,routine:RoutineData,history:History[],m:string){
  const people=peopleForMonth(data,routine,history,m);
  const archived=history.filter(r=>r.kind==='expense'&&r.competence===m&&r.amount!==null&&Number(r.amount)!==0);
  const current=routine.expenses.filter(r=>r.month===m);
  const cashById=new Map(data.cash.map(r=>[r.id,r]));
  const linked=new Set(current.flatMap(r=>r.payment_id?[cashById.get(r.payment_id)?.title_id]:[]));
  const titles=data.titles.filter(t=>t.direction==='out'&&t.status!=='cancelled'&&t.competence.startsWith(m.slice(0,7))&&!linked.has(t.id));
  const expenses=totalKnown([...archived.map(r=>Math.abs(Number(r.amount))),...current.map(r=>Number(r.amount)),...titles.map(t=>Number(t.amount))]);
  const paid=totalKnown([...archived.filter(r=>r.details.confirmed_paid===true).map(r=>Math.abs(Number(r.amount))),
    ...current.filter(r=>r.payment_id).map(r=>Number(r.amount)),...titles.filter(t=>Number(t.settled)>0).map(t=>Number(t.settled))]);
  const pending=totalKnown([...archived.filter(r=>r.details.confirmed_paid!==true).map(r=>Math.abs(Number(r.amount))),...current.filter(r=>!r.payment_id).map(r=>Number(r.amount)),...titles.filter(t=>Number(t.outstanding)>0).map(t=>Number(t.outstanding))]);
  const deposit=totalKnown([...routine.deposits.filter(r=>r.month===m&&!r.correction_id).map(r=>Number(r.amount)),
    ...(routine.contributions??[]).filter(r=>r.month===m&&!r.cancelled_at).map(r=>Number(r.amount))]);
  return {people,expenses,paid,pending,deposit,tax:totalKnown(people.map(p=>p.tax)),net:totalKnown(people.map(p=>p.net)),hasData:people.some(p=>p.gross!==null)||expenses!==null||deposit!==null};
}
export function latestReportedReserve(history:History[],m:string,label:string){
  return history.filter(r=>r.kind==='balance'&&r.competence&&r.competence<=m&&r.details.position==='final'&&
    normalize(r.label).startsWith(normalize(label))&&r.amount!==null)
    .sort((a,b)=>b.competence!.localeCompare(a.competence!))[0];
}
