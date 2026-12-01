import type {Data,Title,Work} from './data';
import {centsTotal,dueInMonth,savings} from './personal-finance-model.ts';
import type {Range} from './ui';
import {holidayName,worksOnHoliday,type PersonalHoliday} from './holidays.ts';
import {accountingRules,calculateSalary,shiftGross,type SalaryDeduction} from '../supabase/functions/financial-assistant/salary.ts';
import {effectiveIncomeTerm} from '../supabase/functions/financial-assistant/hourly.ts';

type Money=number|string;
export type IncomeSource={id:string;company_id:string;name:string;starts_on:string;ends_on:string|null;active:boolean;import_key?:string|null;
  shared_company_id?:string|null;accounting_note?:string|null};
export type IncomeTerm={source_id:string;effective:string;mode:'fixed'|'hourly'|'variable'|'recurring';gross:Money|null;net:Money|null;
  hourly:Money|null;overtime:Money|null;fixed_deduction:Money;percent_deduction:Money;payday:number|null;interval_months:number;
  start_time:string|null;end_time:string|null;break_minutes:number|null;weekdays:number|null;month_only?:boolean;deduction_rules?:SalaryDeduction[];
  deduction_origin?:'manual'|'historical_estimate';override_shared?:boolean;carry_hourly?:boolean|null};
export type IncomeHistory={source_id:string;competence:string;gross:Money|null;net:Money|null;hourly:Money|null;
  deductions:Record<string,number>;origin:string;note:string;revision:number};
export type SharedSalary={source_id:string;competence:string;gross:Money|null;net:Money|null;hourly:Money;hours:Money|null;tax:Money|null;
  tax_rate:Money;deductions:Money|null;inss:Money;business:Money;bonus:Money;other:Money;revision:number;deductions_checked:boolean;closed:boolean};
export type BonusPosition={source_id:string;reserve_id:string;balance:Money;last_day:string|null};
export type BonusMovement={source_id:string;id:string;day:string;reference_month:string|null;kind:string;amount:Money};
export type IncomeData={sources:IncomeSource[];terms:IncomeTerm[];history:IncomeHistory[];accounting?:SharedSalary[];
  bonuses?:BonusPosition[];bonusMovements?:BonusMovement[];holidays?:PersonalHoliday[];nonWorkingDays?:string[];historicalWorkDays?:string[];
  historicalHours?:Record<string,number>};
export const noIncome:IncomeData={sources:[],terms:[],history:[]};
export const DIRECT_INCOME=new Set(['personal_extra','personal_salary','income_recurring','income_variable']);
export const asNumber=(value:Money|null|undefined)=>value==null?null:Number(value);
const dayMs=86_400_000;
const atMonth=(day:string,delta=0)=>new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-1+delta,1)).toISOString().slice(0,10);
export const monthEnd=(day:string)=>new Date(Date.parse(atMonth(day,1))-dayMs).toISOString().slice(0,10);
export const monthsIn=(range:Range)=>Array.from({length:Math.max(0,Math.min(120,monthDiff(range.start,range.end)+1))},(_,i)=>atMonth(range.start,i));
export const pastMonths=(month:string,count:number):Range=>({start:atMonth(month,1-count),end:monthEnd(month)});
const monthDiff=(a:string,b:string)=>(Number(b.slice(0,4))-Number(a.slice(0,4)))*12+Number(b.slice(5,7))-Number(a.slice(5,7));
export const termAt=(data:IncomeData,id:string,day:string)=>effectiveIncomeTerm(data.terms,id,day)?.term;
const minutes=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3,5));

export function sourceForecast(income:IncomeData,month:string,work:Work[]=[]){
  const end=monthEnd(month);
  return income.sources.filter(s=>s.active&&s.starts_on<=end&&(!s.ends_on||s.ends_on>=month)).flatMap(source=>{
    const resolved=effectiveIncomeTerm(income.terms,source.id,end);
    if(!resolved)return [];
    const {term,rateMonth}=resolved;
    if(term.mode==='recurring'&&monthDiff(term.effective,month)%term.interval_months!==0)return [];
    const hourly=term.mode==='hourly';
    const start=source.starts_on>month?source.starts_on:month;
    const last=source.ends_on&&source.ends_on<end?source.ends_on:end;
    const span=Math.max(0,Math.floor((Date.parse(last)-Date.parse(start))/dayMs)+1);
    const scheduled=hourly?Array.from({length:span},(_,i)=>new Date(Date.parse(start)+dayMs*i).toISOString().slice(0,10)).flatMap(day=>{
      const dayTerm=termAt(income,source.id,day);
      if(dayTerm?.mode!=='hourly'||!dayTerm.start_time||!dayTerm.end_time)return [];
      const eligible=holidayName(day,income.holidays)?worksOnHoliday(day,income.holidays??[]):Boolean((dayTerm.weekdays??0)&(1<<new Date(day).getUTCDay()));
      if(!eligible||income.nonWorkingDays?.includes(day)||income.historicalWorkDays?.includes(day))return [];
      const hours=((minutes(dayTerm.end_time)-minutes(dayTerm.start_time)+1440)%1440-(dayTerm.break_minutes??0))/60;
      return [{day,hours,gross:hours*Number(dayTerm.hourly)}];
    }):[];
    const registered=work.filter(w=>w.income_source_id===source.id&&w.day>=start&&w.day<=last);
    const remaining=scheduled.filter(shift=>!registered.some(w=>w.day===shift.day));
    const hours=hourly?registered.reduce((total,w)=>total+Number(w.total_hours),0)+remaining.reduce((total,shift)=>total+shift.hours,0):null;
    const registeredGross=hourly&&registered.length?centsTotal(registered,w=>{
      const rate=termAt(income,source.id,w.day);
      return rate?.hourly!=null?shiftGross(Number(w.total_hours),Number(w.extra),Number(rate.hourly),asNumber(rate.overtime)):w.gross;
    }):null;
    const gross=hourly?(registeredGross??0)+centsTotal(remaining,shift=>shift.gross):asNumber(term.gross);
    const shared=income.accounting?.find(row=>row.source_id===source.id&&row.competence===month);
    const rules:SalaryDeduction[]=[...(term.deduction_rules??[])];
    if(Number(term.fixed_deduction)>0)rules.push({name:'Desconto fixo',kind:'fixed',value:Number(term.fixed_deduction)});
    if(Number(term.percent_deduction)>0)rules.push({name:'Imposto',kind:'percent',value:Number(term.percent_deduction)});
    const usingShared=Boolean(shared&&!term.override_shared);
    const deductions=shared&&usingShared?accountingRules(shared):rules.length||term.override_shared?rules:null;
    const projected=calculateSalary(gross,deductions,month),recorded=calculateSalary(registeredGross,deductions,month);
    const net=asNumber(term.net)??projected.net;
    const origin=usingShared?'Contabilidade':term.deduction_origin==='historical_estimate'?'Premissa histórica':'Configuração manual';
    const day=term.payday?dueInMonth(month.slice(0,8)+String(term.payday).padStart(2,'0'),0):null;
    return [{source,term,rateMonth,gross:projected.gross,net,hours,day,projected,recorded,shared,origin}];
  });
}

export function recordedSalaryRows(income:IncomeData,months:string[],work:Work[]){
  return months.flatMap(competence=>sourceForecast(income,competence,work).flatMap(item=>
    item.recorded.gross===null?[]:[{source_id:item.source.id,competence,hourly:item.term.hourly,gross:item.recorded.gross,
      net:item.recorded.net,discounts:item.recorded.discounts,
      hours:centsTotal(work.filter(w=>w.income_source_id===item.source.id&&w.day.startsWith(competence.slice(0,7))),w=>w.total_hours)}]));
}

export function bankBalance(data:Pick<Data,'accounts'|'cash'>,end:string){
  const cash=data.cash.filter(c=>c.day<=end);
  const accounts=data.accounts.filter(a=>a.active);
  if(!accounts.length||accounts.some(a=>!cash.some(c=>c.kind==='opening'&&c.destination_id===a.id)))return null;
  const ids=new Set(accounts.map(a=>a.id));
  return centsTotal(cash,c=>Number(c.amount)*(Number(ids.has(c.destination_id??''))-Number(ids.has(c.source_id??''))));
}

export function actualReceipts(data:Pick<Data,'titles'|'cash'>,range:Range,source?:string){
  const titles=new Map(data.titles.filter(t=>t.direction==='in'&&(!source||t.income_source_id===source)).map(t=>[t.id,t]));
  const direct=[...titles.values()].filter(t=>t.status!=='cancelled'&&DIRECT_INCOME.has(t.origin??'')&&t.due>=range.start&&t.due<=range.end);
  const entries=data.cash.filter(c=>c.day>=range.start&&c.day<=range.end&&c.title_id&&titles.has(c.title_id)&&(c.kind==='receipt'||c.kind==='reversal'));
  const records=[...direct.map(t=>({id:t.id,title:t,day:t.due,amount:Number(t.amount),editable:true})),
    ...entries.map(c=>({id:c.id,title:titles.get(c.title_id!)!,day:c.day,amount:Number(c.amount)*(c.kind==='reversal'?-1:1),editable:false}))];
  return {records,total:records.length?centsTotal(records,r=>r.amount):null};
}

export function expenseRecords(titles:Title[],range:Range,category?:string){
  return titles.filter(t=>t.direction==='out'&&t.status!=='cancelled'&&t.competence>=atMonth(range.start)&&t.competence<=range.end&&
    (t.origin==='personal_expense'||t.purchased_on||Number(t.settled)>0)&&(!category||(t.category_id??'none')===category)&&
    (!t.purchased_on||(t.purchased_on>=range.start&&t.purchased_on<=range.end)));
}
export const savingSeries=(moves:Data['moves'],month:string)=>monthsIn(pastMonths(month,6)).map(start=>{
  const value=savings(moves,start,monthEnd(start));
  return {month:start,values:[value.count?value.net:null]};
});
export function parseMoney(value:string){
  const cleaned=value.replace(/R\$|%|\s/g,'');
  if(!cleaned)return null;
  const normalized=cleaned.includes(',')?cleaned.replaceAll('.','').replace(',','.'):
    /^-?\d{1,3}(\.\d{3})+$/.test(cleaned)?cleaned.replaceAll('.',''):cleaned;
  return /^-?\d+(\.\d+)?$/.test(normalized)?Number(normalized):NaN;
}
