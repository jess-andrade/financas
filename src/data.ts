import {createClient} from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const configured = Boolean(url && key);
export const initialAuthLocation = {search:location.search,hash:location.hash};
export const supabase = createClient(url || 'https://example.invalid', key || 'unconfigured');
export const db = supabase.schema('financas');
export type Amount = number | string;
export type Base = {id:string; company_id:string};
export type Named = Base & {name:string; active:boolean};
export type Professional = Named & {user_id:string|null};
export type Member = {company_id:string; user_id:string; name:string; role:'owner'|'admin'|'operator'|'viewer'; password_pending:boolean};
export const isAdmin=(m:Member)=>m.role==='admin'||m.role==='owner';
export const roleName:Record<Member['role'],string>={owner:'Proprietário',admin:'Administrador',operator:'Editor',viewer:'Visualizador'};
export type Account = Named & {kind:string; balance:Amount};
export type Reserve = Named & {purpose:string; color:string; icon:string; target:Amount; monthly:Amount; balance:Amount;target_day?:string|null;completed_on?:string|null;cover?:string|null;hidden_at?:string|null};
export type Category = Base & {name:string; direction:'in'|'out';color?:string;icon?:string;archived?:boolean};
export type Title = Base & {title:string; party:string; direction:'in'|'out'; amount:Amount; due:string; competence:string;
  notes:string; status:string; payment_status:string; settled:Amount; outstanding:Amount; category_id:string|null;
  payroll_professional_id:string|null; payroll_month:string|null; responsible:string;recurring_id?:string|null;
  purchased_on?:string|null;payment_method?:string|null;purchase_id?:string|null;origin?:string;income_source_id?:string|null;
  installment_no?:number|null;installment_count?:number|null;purchase_total?:Amount|null};
export type Cash = Base & {day:string; kind:string; amount:Amount; source_id:string|null; destination_id:string|null;
  title_id:string|null; reverses:string|null; notes:string; created_by:string};
export type ReserveMove = Omit<Cash,'title_id'|'reverses'>&{reference_month?:string|null;personal_entry?:boolean};
export type Recurring = Base & {title:string; party:string; direction:'in'|'out'; amount:Amount; every_months:number;
  first_due:string|null; category_id:string|null; active:boolean;fixed_bill?:boolean;ends_on?:string|null};
export type Work = Base & {professional_id:string; day:string; mode:string; days:Amount|null; hours:Amount|null; extra:Amount; notes:string;
  total_hours:Amount; gross:Amount;started_at:string|null;ended_at:string|null;break_minutes:number|null;extra_in_total:boolean;income_source_id?:string|null};
export type Rate = {professional_id:string; valid_from:string; hourly:Amount; daily_hours:Amount; tax_rate:Amount};
export type Rule = Base & {professional_id:string; name:string; kind:string; treatment:string; amount:Amount; reserve_id:string|null;
  valid_from:string; valid_until:string|null};
export type Payroll = {professional_id:string; month:string; hours:Amount; gross:Amount; tax:Amount; deductions:Amount;
  additions:Amount; net:Amount; allocated:Amount; paid:Amount};
export type Deduction = {professional_id:string; month:string; id:string; name:string; treatment:string; amount:Amount; reserve_id:string|null};
export async function result<T>(promise: PromiseLike<{data:unknown;error:{message:string}|null}>):Promise<T> {
  const {data,error}=await promise;
  if(error) throw new Error(error.message);
  return data as T;
}
export async function list<T>(table:string, company:string, sort:string) {
  const rows:T[]=[];
  for(let start=0;;start+=500){
    const batch=await result<T[]>(db.from(table).select('*').eq('company_id',company).order(sort).range(start,start+499));
    rows.push(...batch);
    if(batch.length<500) return rows;
  }
}
export async function loadCompany(c:string){
  const [company,accounts,reserves,categories,titles,cash,moves,recurring,professionals,rates,work,payroll,deductions,rules,members]=await Promise.all([
    result<{name:string;icon:string}>(db.from('companies').select('name,icon').eq('id',c).single()),list<Account>('account_balances',c,'id'),
    list<Reserve>('reserve_balances',c,'id'),list<Category>('categories',c,'id'),list<Title>('title_balances',c,'id'),
    list<Cash>('cash',c,'id'),list<ReserveMove>('reserve_moves',c,'id'),list<Recurring>('recurring',c,'id'),
    list<Professional>('professionals',c,'id'),list<Rate>('rates',c,'valid_from'),list<Work>('work_values',c,'id'),
    list<Payroll>('payroll',c,'month'),list<Deduction>('payroll_deductions',c,'month'),list<Rule>('deduction_rules',c,'id'),
    result<Member[]>(db.from('members').select('company_id,user_id,name,role,password_pending').eq('company_id',c).order('name')),
  ]);
  return {company,accounts,reserves,categories,titles,cash,moves,recurring,professionals,rates,work,payroll,deductions,rules,members};
}
export type Data=Awaited<ReturnType<typeof loadCompany>>;
export const brl=(value:Amount)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value));
export const fmtDate=(value:string)=>value==='-infinity'?'Parâmetro inicial':new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Bahia'}).format(new Date(value.length===10?value+'T12:00:00Z':value));
export const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bahia'}).format(new Date());
export const shifted=(day:string,months:number)=>new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-1+months,1)).toISOString().slice(0,10);
export const lastDay=(day:string)=>new Date(Date.parse(shifted(day,1))-86400000).toISOString().slice(0,10);
export const monthLabel=(day:string)=>new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'America/Bahia'}).format(new Date(day.slice(0,7)+'-15T12:00:00Z'));
export const sum=<T,>(items:T[], value:(item:T)=>Amount)=>items.reduce((total,item)=>total+Math.round(Number(value(item))*100),0)/100;
export const nameOf=(items:{id:string;name:string}[],id:string|null)=>items.find(x=>x.id===id)?.name ?? '—';
export const statusNames:Record<string,string>={open:'Pendente',late:'Vencido',partial:'Parcial',settled:'Liquidado',cancelled:'Cancelado'};
export const operations:Record<string,string>={receipt:'Recebimento',payment:'Pagamento',opening:'Saldo inicial',transfer:'Transferência',reversal:'Estorno',
  deposit:'Depósito',withdrawal:'Retirada',adjustment:'Ajuste'};
export function csv(filename:string, header:string[], rows:(string|number)[][]) {
  const safe=(value:string|number) => {
    const field=String(value);
    return '"'+(typeof value==='string'&&/^[\s\u0000-\u0020]*[=+@-]/.test(field)?"'":'')+field.replaceAll('"','""')+'"';
  };
  const url=URL.createObjectURL(new Blob(['\uFEFF',...[header,...rows].map(row=>row.map(safe).join(';')+'\r\n')],{type:'text/csv;charset=utf-8;'}));
  const link=document.createElement('a'); link.href=url; link.download=filename+'.csv'; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
