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
  return obligations.find(o=>normalized(o.label)===match);
}
export function historicalPaid(record:History){
  return record.details.confirmed_paid===true||normalized(String(record.details.status??''))==='pago';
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
  for(const imported of history.filter(r=>r.kind==='expense'&&r.competence===month&&r.amount!=null&&Number(r.amount)!==0)){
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
      const prior=routine.expenses.filter(r=>r.obligation_id===schedule.id&&r.month<month).sort((a,b)=>b.month.localeCompare(a.month))[0];
      rows.push({key:schedule.id+month,label:schedule.label,month,amount:prior?Number(prior.amount):schedule.value==null?null:Number(schedule.value),paid:0,frequency:frequency(schedule),schedule});
    }
  }
  return rows;
}
