import type {SupabaseClient} from '@supabase/supabase-js';
import type {Snapshot} from './native.ts';
import type {FinanceToolCall} from './tools.ts';

export const emptySnapshot = (): Snapshot => ({accounts: [], reserves: [], titles: [], categories: []});

type Row = Record<string, unknown>;
type Query<T> = {range(from: number, to: number): PromiseLike<{data: T[] | null; error: {code: string} | null}>};

// PostgREST limits the number of rows per response. Totals must include every page.
async function rows<T>(relation: string, query: Query<T>, limit = Infinity): Promise<T[]> {
  const data: T[] = [];
  while (data.length < limit) {
    const size = Math.min(500, limit - data.length);
    const page = await query.range(data.length, data.length + size - 1);
    if (page.error) {
      console.error('finance_ai_read', relation, page.error.code);
      throw new Error('Não foi possível consultar os registros desta conta.');
    }
    data.push(...(page.data ?? []));
    if (!page.data || page.data.length < size) break;
  }
  return data;
}

export async function loadSnapshot(client: SupabaseClient, company: string, user: string, call?: FinanceToolCall): Promise<Snapshot> {
  const db = client.schema('financas');
  const name = call?.name;
  const args = call?.arguments ?? {};
  const native = !call;
  const overview = native || name === 'financial_overview';
  const categories = native || name === 'recent_transactions' || name === 'spending_by_category';
  const salary = native || name === 'salary_forecast';
  const history = native || name === 'income_history';
  const day = new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Bahia'}).format(new Date());
  const month = day.slice(0, 7) + '-01';
  const next = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1)).toISOString().slice(0, 10);
  const data = emptySnapshot();
  const reads: Promise<void>[] = [];
  function read(field: string, query: Query<Row>, limit?: number) {
    reads.push(rows(field, query, limit).then(result => { Object.assign(data, {[field]: result}); }));
  }
  if (overview) {
    read('accounts', db.from('account_balances').select('id,balance,active').eq('company_id', company).eq('active', true).order('id'));
    read('openings', db.from('cash').select('destination_id').eq('company_id', company).eq('kind', 'opening').lte('day', day).not('destination_id', 'is', null).order('id'));
    read('reserves', db.from('reserve_balances').select('name,target,balance').eq('company_id', company).order('id'));
  }
  if (overview || categories) {
    let query = db.from('title_balances').select('id,title,direction,amount,due,competence,status,payment_status,origin,purchased_on,settled,outstanding,category_id,installment_no,installment_count').eq('company_id', company).neq('status', 'cancelled');
    if (typeof args.from === 'string') query = query.gte('due', args.from);
    if (typeof args.to === 'string') query = query.lte('due', args.to);
    if (name === 'spending_by_category') query = query.eq('direction', 'out');
    if (name === 'recent_transactions' && (args.direction === 'in' || args.direction === 'out')) query = query.eq('direction', args.direction);
    read('titles', query.order('due', {ascending: false}).order('id'), name === 'recent_transactions' ? 30 : undefined);
  }
  if (categories) read('categories', db.from('categories').select('id,name').eq('company_id', company).order('id'));
  if (overview || history || salary) read('incomeSources', db.from('income_sources').select('id,name,starts_on,ends_on,active').eq('company_id', company).order('id'));
  if (history) {
    let query = db.from('income_history').select('source_id,competence,gross,net').eq('company_id', company);
    if (typeof args.from_month === 'string') query = query.gte('competence', args.from_month + '-01');
    if (typeof args.to_month === 'string') query = query.lte('competence', args.to_month + '-01');
    read('incomeHistory', query.order('competence', {ascending: false}).order('source_id'), native ? undefined : 36);
  }
  if (salary) {
    read('incomeTerms', db.from('income_terms').select('*').eq('company_id', company).lt('effective', next).order('effective', {ascending: false}).order('source_id'));
    read('work', db.from('work_values').select('day,total_hours,gross,income_source_id').eq('company_id', company).eq('cancelled', false).gte('day', month).lt('day', next).order('id'));
    read('accounting', db.from('income_accounting').select('source_id,competence,net,tax_rate,inss,business,bonus,other,closed').eq('company_id', company).eq('competence', month).order('source_id'));
    read('holidays', db.from('personal_holidays').select('day,name,works').eq('user_id', user).gte('day', month).lt('day', next).order('day'));
    reads.push(Promise.all([
      rows('personal_day_status', db.from('personal_day_status').select('day').eq('company_id', company).gte('day', month).lt('day', next).order('day')),
      rows('history_entries', db.from('history_entries').select('confirmed_day').eq('company_id', company).eq('kind', 'hours').gte('confirmed_day', month).lt('confirmed_day', next).order('id')),
    ]).then(([absences, worked]) => { data.blockedDays = [...absences.map(row => row.day), ...worked.map(row => row.confirmed_day)]; }));
  }
  if (native) {
    read('payTerms', db.from('personal_pay_terms').select('valid_from,mode,monthly_amount').eq('company_id', company).lte('valid_from', month).order('valid_from', {ascending: false}), 1);
    read('movements', db.from('reserve_moves').select('day,reference_month,kind,amount').eq('company_id', company).order('id'));
    read('cash', db.from('cash').select('kind,amount,title_id').eq('company_id', company).gte('day', month).lt('day', next).not('title_id', 'is', null).order('id'));
    read('reminders', db.from('reminders').select('day,done,event_kind,event_amount,repeat_rule,repeat_interval,repeat_until,excluded_days').eq('company_id', company).eq('done', false).order('id'));
  }
  await Promise.all(reads);
  return data;
}
