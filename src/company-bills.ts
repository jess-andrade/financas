import type {Data,Title} from './data';
import type {Obligation,RoutineData,RoutineExpense} from './routine-data';
import type {History} from './workspace-data';

export type CompanyBill={
  key:string; label:string; month:string; amount:number|null; paid:number;
  frequency:'Mensal'|'Anual'|'Avulsa'|'A revisar'; due?:string; day?:string|null;
  schedule?:Obligation; expense?:RoutineExpense; title?:Title; imported?:History;
};
const normalized=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function scheduleFor(label:string,obligations:Obligation[]){
  const match=normalized(label);
  const key=match==='crea taxa pgr'?'taxa crea pgr':match;
  return obligations.find(o=>normalized(o.label)===key);
}
export function historicalPaid(record:History){
  return record.details.confirmed_paid===true||normalized(String(record.details.status??''))==='pago';
}
export function importedBills(history:History[],schedules:Obligation[],month:string){
  return history.filter(record=>{
    if(record.kind!=='expense'||record.competence!==month||record.amount==null||!Number(record.amount))return false;
    const schedule=scheduleFor(record.label,schedules);
    if(!schedule?.annual_month||!historicalPaid(record))return true;
    // The same undated, paid annual amount can be repeated on multiple monthly tabs.
    const candidates=history.filter(other=>other.kind==='expense'&&other.competence?.slice(0,4)===month.slice(0,4)&&
      Number(other.amount)===Number(record.amount)&&scheduleFor(other.label,schedules)?.id===schedule.id&&historicalPaid(other));
    const dated=candidates.filter(other=>other.confirmed_day);
    if(record.confirmed_day)return true;
    if(dated.length)return false;
    const scheduled=candidates.find(other=>Number(other.competence?.slice(5,7))===schedule.annual_month);
    return record===(scheduled??candidates.sort((a,b)=>a.competence!.localeCompare(b.competence!))[0]);
  });
}
export function billsForMonth(data:Data,routine:RoutineData,history:History[],month:string,forecast=false):CompanyBill[]{
  const rows:CompanyBill[]=[];
  const schedules=routine.obligations??[];
  const frequency=(o?:Obligation)=>o?.annual_month?'Anual':o?.active?'Mensal':'A revisar';
  const realized=routine.expenses.filter(r=>r.month===month);
  const linked=new Set(realized.flatMap(r=>r.payment_id?[data.cash.find(c=>c.id===r.payment_id)?.title_id]:[]));
  for(const expense of realized){
    const schedule=schedules.find(o=>o.id===expense.obligation_id);
    rows.push({key:expense.id,label:expense.label,month,amount:Number(expense.amount),paid:expense.payment_id?Number(expense.amount):0,
      frequency:schedule?frequency(schedule):'Avulsa',schedule,expense,day:expense.payment_day});
  }
  for(const imported of importedBills(history,schedules,month)){
    const schedule=scheduleFor(imported.label,schedules),amount=Math.abs(Number(imported.amount));
    rows.push({key:imported.id,label:imported.label,month,amount,paid:historicalPaid(imported)?amount:0,
      frequency:frequency(schedule),schedule,imported,day:imported.confirmed_day});
  }
  for(const title of data.titles.filter(t=>t.direction==='out'&&t.status!=='cancelled'&&t.competence.slice(0,7)===month.slice(0,7)&&!linked.has(t.id))){
    const recurrence=data.recurring?.find(r=>r.id===title.recurring_id);
    const frequency=recurrence?.every_months===1?'Mensal':recurrence?.every_months===12?'Anual':title.recurring_id?'A revisar':'Avulsa';
    rows.push({key:title.id,label:title.title,month,amount:Number(title.amount),paid:Number(title.settled),frequency,title,due:title.due});
  }
  if(forecast&&!history.some(r=>r.kind==='payroll'&&r.competence===month)&&!routine.months?.some(r=>r.month===month)){
    for(const schedule of schedules.filter(o=>o.active&&(!o.starts_on||o.starts_on<=month)&&(!o.annual_month||o.annual_month===Number(month.slice(5,7))))){
      if(rows.some(r=>r.schedule?.id===schedule.id))continue;
      if(schedule.annual_month&&(routine.expenses.some(r=>r.obligation_id===schedule.id&&r.month.slice(0,4)===month.slice(0,4))||
        history.some(r=>r.kind==='expense'&&r.competence?.slice(0,4)===month.slice(0,4)&&historicalPaid(r)&&scheduleFor(r.label,schedules)?.id===schedule.id)))continue;
      const prior=routine.expenses.filter(r=>r.obligation_id===schedule.id&&r.month<month).sort((a,b)=>b.month.localeCompare(a.month))[0];
      rows.push({key:schedule.id+month,label:schedule.label,month,amount:prior?Number(prior.amount):schedule.value==null?null:Number(schedule.value),paid:0,frequency:frequency(schedule),schedule});
    }
  }
  return rows;
}
