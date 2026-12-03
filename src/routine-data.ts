import {db,list,result,type Amount} from './data';

export type RoutineConfig={company_id:string;tax_reserve:string;expense_reserve:string};
export type RoutinePerson={professional_id:string;bonus_reserve:string};
export type RoutineMonth={month:string;accounts_checked:boolean;deductions_checked:boolean};
export type RoutinePay={professional_id:string;month:string;hourly:Amount;daily_hours:Amount;tax_rate:Amount;
  hours:Amount|null;gross_input:Amount|null;gross:Amount|null;net:Amount|null;tax:Amount|null;reported_tax?:Amount|null;estimated_tax?:Amount|null;deductions:Amount|null;
  inss:Amount;business:Amount;bonus:Amount;other:Amount;applied_inss:Amount|null;applied_business:Amount|null;
  applied_bonus:Amount|null;applied_other:Amount|null;revision:number;
  inherited_from?:string|null;rate_month?:string|null;hourly_edited?:boolean;manual_days?:Amount|null;
  calendar_enabled?:boolean;calendar_days?:number|null;calendar_hours?:Amount|null;
  effective_days?:Amount|null;effective_hours?:Amount|null;work_origin?:'calendar'|'manual'|null};
export type RoutineExpense={id:string;month:string;label:string;obligation_id?:string|null;payer_id?:string|null;amount:Amount;notes:string;payment_id:string|null;payment_day:string|null;revision:number;inherited_from?:string|null};
export type Obligation={id:string;label:string;value:Amount|null;annual_month:number|null;starts_on?:string|null;active:boolean;note:string};
export type Deposit={month:string;reserve_id:string;amount:Amount;posted_day:string;correction_id:string|null;confirmed_by:string};
export type Withdrawal={reserve_id:string;contribution_year:number;amount:Amount;posted_day:string};
export type Contribution={month:string;professional_id:string;kind:'bonus'|'expense';reserve_id:string;amount:Amount;
  posted_day:string|null;historical:boolean;cancelled_at:string|null;confirmed_at:string;confirmed_by:string};
export type ContributionPlan={month:string;professional_id:string;amount:Amount};
export type Clock={company_id:string;professional_id:string;entry_at:string;exit_at:string;interval_minutes:number};
export type DayStatus={day:string;status:'off'|'absent';notes:string};
export const getRoutine=(c:string)=>result<RoutineConfig|null>(db.from('routine').select('*').eq('company_id',c).maybeSingle());
export const getClock=(c:string)=>result<Clock|null>(db.from('personal_clock').select('*').eq('company_id',c).maybeSingle());
export async function loadRoutine(c:string){
  const [people,months,payroll,expenses,obligations,deposits,withdrawals,contributions,plans]=await Promise.all([
    list<RoutinePerson>('routine_people',c,'professional_id'),list<RoutineMonth>('routine_months',c,'month'),
    list<RoutinePay>('routine_payroll_values',c,'month'),list<RoutineExpense>('routine_expenses',c,'month'),
    list<Obligation>('routine_obligations',c,'label'),list<Deposit>('routine_deposits',c,'month'),
    list<Withdrawal>('routine_withdrawals',c,'contribution_year'),
    list<Contribution>('routine_contributions',c,'month'),list<ContributionPlan>('routine_contribution_plans',c,'month'),
  ]);
  return {people,months,payroll,expenses,obligations,deposits,withdrawals,contributions,plans};
}
export type RoutineData=Awaited<ReturnType<typeof loadRoutine>>;
export * from './routine-model';
