import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {prepareHistory,historySql} from '../scripts/historical-import.mjs';

const db = new PGlite();
const admin = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const request = '00000000-0000-4000-8000-000000000003';
let company;
let otherCompany;
const row = async (sql, params) => (await db.query(sql,params)).rows[0];
const rpc = (name, args) => row('select financas.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') value',args);
const role = async (id) => db.exec("reset role; set role authenticated; set request.jwt.claim.sub = '"+id+"'");
before(async () => {
  await db.exec(`create role authenticated; create role anon; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key, encrypted_password text, email text, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to public;
  create schema storage; grant usage on schema storage to authenticated;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(bucket_id text references storage.buckets,name text,primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  grant select,insert,delete on storage.objects to authenticated;
  insert into auth.users(id,encrypted_password) values ('${admin}','temporary-hash'),('${other}','other-hash');`);
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
  company=(await row('select id from financas.companies')).id;
  await db.query("insert into financas.members(company_id,user_id,name,role) values($1,$2,'Luiz','admin')",[company,admin]);
  otherCompany=(await row("insert into financas.companies(name) values('Empresa isolada') returning id")).id;
  await db.query("insert into financas.members(company_id,user_id,name,role,password_pending) values($1,$2,'Operador','operator',false)",[otherCompany,other]);
});
after(async () => db.close());

test('primeiro acesso, RLS, privilégios e autenticação de funções',async()=>{
  await role(admin);
  assert.equal((await row('select count(*)::int n from financas.companies')).n,0);
  await assert.rejects(rpc('complete_password_change',[]),/Atualize a senha/);
  await assert.rejects(row('select initial_password_hash from financas.members'),/permission denied/);
  await db.exec("reset role; update auth.users set encrypted_password='changed' where id='"+admin+"'");
  await role(admin);
  await rpc('complete_password_change',[]);
  assert.equal((await row('select count(*)::int n from financas.companies')).n,1);
  await assert.rejects(rpc('set_member_role',[company,admin,'operator']),/pelo menos um administrador/);
  await role(other);
  assert.equal((await row('select id from financas.companies')).id,otherCompany);
  assert.equal((await row('select count(*)::int n from financas.title_balances')).n,0);
  assert.equal((await row('select count(*)::int n from financas.reserve_balances')).n,0);
  assert.equal((await row('select count(*)::int n from financas.audit')).n,0);
  await assert.rejects(row("insert into financas.categories(company_id,name,direction) values($1,'Categoria alheia','in')",[company]),/row-level security/);
  await assert.rejects(rpc('save_closing',[company,'2025-01-01','closed']),/administradores/);
  await assert.rejects(rpc('set_member_role',[otherCompany,other,'admin']),/administradores/);
  await db.exec('reset role; set role anon');
  await assert.rejects(row('select * from financas.companies'),/permission denied/);
});
test('critérios de aceite calculados no Postgres',async()=>{
  await role(admin);
  await db.query(`insert into financas.work_entries(company_id,professional_id,day,mode,days)
    select company_id,id,'2025-01-01','monthly',case name when 'Giovanni' then 14 else 20 end from financas.professionals`);
  const {rows} = await db.query('select p.name,w.gross,w.tax,w.deductions,w.net from financas.payroll w join financas.professionals p on p.id=w.professional_id order by p.name');
  assert.deepEqual(rows.map(x=>[x.name,...['gross','tax','deductions','net'].map(k=>Number(x[k]))]),[
    ['Giovanni',7125.30,498.77,1418.77,5706.53],['Luiz',11340,793.80,1713.80,9626.20]]);
  const totals=await row('select sum(gross) gross,sum(tax) tax,sum(net) net from financas.payroll');
  assert.deepEqual(Object.values(totals).map(Number),[18465.30,1292.57,15332.73]);
  const annual=await row("select sum(amount) annual,round(sum(amount)/12,2) monthly from financas.recurring");
  assert.deepEqual(Object.values(annual).map(Number),[4687.56,390.63]);
  assert.equal(Number((await row('select (select sum(monthly) from financas.reserves)+(select sum(tax) from financas.payroll) planned')).planned),2792.57);
});
test('reserva pessoal, vigências e feriados respeitam a titularidade',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const {id:box}=await row("insert into financas.reserves(company_id,name) values($1,'Meta Fase 2') returning id",[personal]);
  const id=crypto.randomUUID();
  await rpc('save_personal_saving',[personal,id,box,'2026-02-10','2026-02-01','deposit',500,'',false]);
  await rpc('save_personal_saving',[personal,crypto.randomUUID(),box,'2026-02-12','2026-02-01','withdrawal',100,'',false]);
  const balance=()=>row("select balance from financas.reserve_balances where id=$1",[box]);
  assert.equal(Number((await balance()).balance),400);
  await assert.rejects(rpc('save_personal_saving',[personal,id,box,null,null,'delete',null,'',true]),/Saldo insuficiente/);
  assert.equal(Number((await balance()).balance),400);
  await rpc('save_personal_saving',[personal,id,box,'2026-02-10','2026-02-01','deposit',600,'',true]);
  assert.equal(Number((await balance()).balance),500);
  await row("insert into financas.personal_pay_terms(company_id,valid_from,mode,monthly_amount,payday) values($1,'2026-11-01','fixed',3500,30)",[personal]);
  await row("insert into financas.personal_holidays(day,name,works) values('2026-07-02','Independência da Bahia',false)");
  await role(other);
  assert.equal((await row('select count(*)::int n from financas.personal_pay_terms')).n,0);
  assert.equal((await row('select count(*)::int n from financas.personal_holidays')).n,0);
  await assert.rejects(rpc('save_personal_saving',[personal,id,box,'2026-02-10','2026-02-01','deposit',600,'',true]),/Acesso negado/);
});

test('edição de evento recorrente preserva o restante da série',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const reminder=await row("insert into financas.reminders(company_id,day,label,repeat_rule) values($1,'2026-01-01','Revisão','monthly') returning id,revision",[personal]);
  await rpc('edit_reminder_occurrence',[personal,reminder.id,reminder.revision,'2026-02-01','once',
    JSON.stringify({day:'2026-02-02',label:'Revisão remarcada'})]);
  const original=await row('select revision,excluded_days::text days from financas.reminders where id=$1',[reminder.id]);
  assert.equal(original.days,'{2026-02-01}');
  assert.equal((await row("select repeat_rule from financas.reminders where company_id=$1 and label='Revisão remarcada'",[personal])).repeat_rule,'none');
  await role(other);
  await assert.rejects(rpc('edit_reminder_occurrence',[personal,reminder.id,original.revision,'2026-03-01','future',null]),/Série indisponível/);
  await role(admin);
  await rpc('edit_reminder_occurrence',[personal,reminder.id,original.revision,'2026-03-01','future',null]);
  assert.equal((await row('select repeat_until::text until from financas.reminders where id=$1',[reminder.id])).until,'2026-02-28');
});
test('baixas, reservas, transferências, estorno e fechamento',async()=>{
  await role(admin);
  const acct=(await row("insert into financas.accounts(company_id,name,kind) values($1,'Banco','bank') returning id",[company])).id;
  const {rows:boxes}=await db.query('select id from financas.reserves order by name limit 2');
  await rpc('create_installments',[company,request,'Serviço','Cliente','in',100,2,'2025-01-10','2025-01-01',null,'']);
  const {id:title}=await row("select id from financas.titles order by due limit 1");
  const cash=[company,crypto.randomUUID(),'2025-01-10','receipt',30,null,acct,title];
  await rpc('post_cash',cash);
  await rpc('post_cash',cash);
  await rpc('post_cash',[company,crypto.randomUUID(),'2025-02-01','receipt',20,null,acct,title]);
  const {value:asOf}=await rpc('monthly_statement',[company,'2025-01-01']);
  assert.equal(asOf.pending.find(x=>x.id===title).outstanding,20);
  await assert.rejects(rpc('post_cash',[company,crypto.randomUUID(),'2025-01-10','receipt',21,null,acct,title]),/incompatível/);
  await rpc('move_reserve',[company,crypto.randomUUID(),'2025-01-10','deposit',20,null,boxes[0].id]);
  const transfer=[company,crypto.randomUUID(),'2025-01-12','transfer',12,boxes[0].id,boxes[1].id];
  await rpc('move_reserve',transfer);
  await rpc('move_reserve',transfer);
  await assert.rejects(rpc('move_reserve',[company,crypto.randomUUID(),'2025-01-12','withdrawal',9,boxes[0].id]),/Saldo insuficiente/);
  assert.equal(Number((await row('select sum(balance) value from financas.reserve_balances where company_id=$1',[company])).value),20);
  assert.equal(Number((await row('select sum(balance) value from financas.account_balances')).value),50);
  const {value:report}=await rpc('save_closing',[company,'2025-01-01','closed']);
  assert.equal(report.received,30);
  assert.equal(report.deposits,20);
  await assert.rejects(row("update financas.titles set notes='mudança' where id=$1",[title]),/fechamento confirmado/);
  await rpc('save_closing',[company,'2025-01-01','reopen','Corrigir baixa']);
  await rpc('post_cash',[company,crypto.randomUUID(),'2025-01-11','reversal',30,null,null,null,cash[1],'Baixa em duplicidade']);
  assert.equal(Number((await row('select settled from financas.title_balances where id=$1',[title])).settled),20);
  assert.equal((await row("select count(*)::int n from financas.audit where entity='closings'")).n,2);
});

test('cadastro rápido reutiliza o mesmo título e a edição inline preserva a baixa',async()=>{
  await role(admin);
  const id=crypto.randomUUID(), settlement=crypto.randomUUID();
  const create=`insert into financas.titles(company_id,id,title,direction,amount,competence,due)
    values($1,$2,'Material de escritório','out',21.50,'2025-03-04','2025-03-04')
    on conflict(company_id,id) do nothing`;
  await db.query(create,[company,id]);
  await db.query(create,[company,id]);
  const account=(await row("select id from financas.accounts where name='Banco'")).id;
  await rpc('post_cash',[company,settlement,'2025-03-04','payment',21.50,account,null,id]);
  await rpc('post_cash',[company,settlement,'2025-03-04','payment',21.50,account,null,id]);
  await db.query('update financas.titles set title=$1 where company_id=$2 and id=$3',['Material atualizado',company,id]);
  const item=await row('select title,payment_status,settled from financas.title_balances where id=$1',[id]);
  assert.equal(item.title,'Material atualizado');
  assert.equal(item.payment_status,'settled');
  assert.equal(Number(item.settled),21.50);
  assert.equal((await row('select count(*)::int n from financas.cash where title_id=$1',[id])).n,1);
});

test('importa fontes reais uma única vez e preserva as divergências sem lançar caixa',async()=>{
  await db.exec('reset role; reset request.jwt.claim.sub');
  await db.query("update auth.users set email='luiz.sntn@outlook.com' where id=$1",[admin]);
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  await db.exec('reset role; reset request.jwt.claim.sub');
  const bundle=prepareHistory();
  const priorCash=(await row('select count(*)::int n from financas.cash')).n;
  assert.equal(bundle.files.length,11);
  assert.equal(bundle.duplicates.length,3);
  const initial=await row(historySql(bundle));
  assert.equal(Number(initial.workspace_count),1);
  assert.equal(initial.files.reduce((n,f)=>n+f.inserted,0),bundle.files.reduce((n,f)=>n+f.entries.length,0));
  const repeat=await row(historySql(bundle));
  assert.equal(repeat.files.reduce((n,f)=>n+f.inserted,0),0);
  assert.equal((await row('select count(*)::int n from financas.cash')).n,priorCash);
  assert.equal((await row("select count(*)::int n from financas.history_entries where kind='hours' and confirmed_day is null")).n,1);
  assert.equal((await row("select sum((details->>'hours')::numeric) n from financas.history_entries where kind='hours'")).n,'160');
  const april=await row("select amount,details from financas.history_entries where kind='payroll' and person='Luiz' and competence='2026-04-01'");
  assert.equal(Number(april.amount),7200);
  assert.equal(april.details.hourly,45);
  assert.equal(april.details.tax_rate,6);
  const oct=await row("select amount,issue from financas.history_entries where kind='statement' and person='Giovanni' and competence='2026-10-01' and label='Abatimento - Empresa'");
  assert.equal(Number(oct.amount),2000);
  assert.match(oct.issue,/diverge/);
  await role(admin);
  assert.equal((await row("select role from financas.members where company_id=$1 and user_id=$2",[company,admin])).role,'owner');
  assert.equal((await rpc('ensure_personal_workspace',[])).value,personal);
  assert.equal((await row("select count(*)::int n from financas.history_entries where company_id=$1",[personal])).n,25);
  assert.equal((await row("select count(*)::int n from financas.history_entries where company_id=$1 and kind='hours'",[company])).n,0);
  await role(other);
  assert.equal((await row("select count(*)::int n from financas.companies where id=$1",[personal])).n,0);
  assert.equal((await row("select count(*)::int n from financas.history_entries where company_id=$1",[company])).n,0);
});

test('convite vincula o e-mail confirmado e visualizador não grava no espaço compartilhado',async()=>{
  await db.exec('reset role; reset request.jwt.claim.sub');
  await db.query("update auth.users set email='editor@example.test',email_confirmed_at=now() where id=$1",[other]);
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  await assert.rejects(rpc('create_workspace_invite',[personal,'editor@example.test','viewer']),/espaços compartilhados/);
  const token=(await rpc('create_workspace_invite',[company,'editor@example.test','viewer'])).value;
  await assert.rejects(rpc('accept_workspace_invite',[token]),/inválido/);
  await role(other);
  assert.equal((await rpc('accept_workspace_invite',[token])).value,company);
  await assert.rejects(rpc('accept_workspace_invite',[token]),/inválido/);
  assert.ok((await row('select count(*)::int n from financas.history_entries where company_id=$1',[company])).n>0);
  await assert.rejects(row("insert into financas.titles(company_id,title,direction,amount,competence,due) values($1,'Não','in',10,'2025-02-01','2025-02-01')",[company]),/row-level security/);
  const {id}=await row("select id from financas.reserves where company_id=$1 limit 1",[company]);
  await assert.rejects(rpc('move_reserve',[company,crypto.randomUUID(),'2025-03-01','deposit',1,null,id]),/somente leitura/);
  await assert.rejects(rpc('set_member_role',[company,other,'admin']),/administradores/);
  const secondPersonal=(await rpc('ensure_personal_workspace',[])).value;
  assert.notEqual(secondPersonal,personal);
  assert.equal((await row('select count(*)::int n from financas.companies where id=$1',[personal])).n,0);
});

test('planilha isola células, valida tipos e conserva revisões; preferências são privadas',async()=>{
  await role(admin);
  const p=(await rpc('ensure_personal_workspace',[])).value;
  const sheet=(await row("insert into financas.custom_sheets(company_id,name,columns) values($1,'Pessoal',$2) returning id",
    [p,JSON.stringify([{id:'cost',name:'Valor',type:'currency'},{id:'paid',name:'Pago',type:'boolean'}])])).id;
  const inserted=(await db.query("insert into financas.custom_rows(company_id,sheet_id,cells) values($1,$2,$3),($1,$2,$4) returning id,revision",
    [p,sheet,'{"cost":12.5,"paid":false}','{"cost":20,"paid":true}'])).rows;
  assert.equal(inserted.length,2);
  await assert.rejects(row("insert into financas.custom_rows(company_id,sheet_id,cells) values($1,$2,'{\"cost\":\"texto\"}')",
    [p,sheet]),/Valor inválido/);
  const change=await row("update financas.custom_rows set cells='{\"cost\":14}' where company_id=$1 and sheet_id=$2 and id=$3 and revision=1 returning revision",
    [p,sheet,inserted[0].id]);
  assert.equal(change.revision,2);
  assert.equal(await row("update financas.custom_rows set cells='{\"cost\":90}' where company_id=$1 and sheet_id=$2 and id=$3 and revision=1 returning id",
    [p,sheet,inserted[0].id]),undefined);
  await row("insert into financas.user_preferences(user_id,theme,accent,phone) values($1,'light','#ABCDEF','privado')",[admin]);
  assert.equal((await row('select theme,accent from financas.user_preferences where user_id=$1',[admin])).accent,'#ABCDEF');
  await role(other);
  for(const table of ['custom_rows','custom_sheets','user_preferences'])
    assert.equal((await row('select count(*)::int n from financas.'+table)).n,0);
  const otherPrivate=(await rpc('ensure_personal_workspace',[])).value;
  await assert.rejects(row("insert into financas.custom_rows(company_id,sheet_id,cells) values($1,$2,'{}')",[otherPrivate,sheet]),/planilha está indisponível/);
});

test('jornada calcula intervalo e impede duplicação de horas adicionais incluídas',async()=>{
  await role(admin);
  const {id}=await row("select id from financas.professionals where name='Luiz'");
  const write=await row("insert into financas.work_entries(company_id,professional_id,day,mode,hours,extra,started_at,ended_at,break_minutes,extra_in_total) values($1,$2,'2025-04-14','daily',0,2,'07:30','16:30',60,true) returning id",
    [company,id]);
  const values=await row('select total_hours,gross from financas.work_values where id=$1',[write.id]);
  assert.equal(Number(values.total_hours),8);
  assert.equal(Number(values.gross),504);
});

test('perfil grava patches parciais e bloqueia troca de titular',async()=>{
  await role(admin);
  const profile=await row("select (financas.save_my_preferences($1)).*",[JSON.stringify({full_name:'Luiz Teste',display_name:'Luiz',phone:'555',birthday:'1989-04-02',bio:'Perfil',theme:'dark',accent:'#ee7766',avatar_path:admin+'/profile'})]);
  assert.equal(profile.display_name,'Luiz');
  await rpc('save_my_preferences',[JSON.stringify({theme:'system',sidebar_style:'tinted',workweek:31})]);
  const appearance=await row('select theme,sidebar_style,workweek from financas.user_preferences where user_id=$1',[admin]);
  assert.deepEqual(appearance,{theme:'system',sidebar_style:'tinted',workweek:31});
  await rpc('save_my_preferences',[JSON.stringify({theme:'light',phone:''})]);
  const stored=await row('select * from financas.user_preferences where user_id=$1',[admin]);
  assert.equal(stored.full_name,'Luiz Teste');
  assert.equal(stored.accent,'#ee7766');
  assert.equal(stored.theme,'light');
  assert.equal(stored.avatar_path,admin+'/profile');
  await assert.rejects(rpc('save_my_preferences',[JSON.stringify({user_id:other})]),/Preferência inválida/);
});

test('rotina prepara a competência sem duplicar pagamentos, reservas ou revelar horas',async()=>{
  await db.exec('reset role; reset request.jwt.claim.sub');
  await db.query("update financas.professionals set user_id=$1 where company_id=$2 and name='Luiz'",[admin,company]);
  await db.exec(readFileSync('scripts/seed-accounting-routine.sql','utf8'));
  await role(admin);
  const month='2025-12-01';
  await rpc('prepare_accounting_month',[company,month]);
  await rpc('prepare_accounting_month',[company,month]);
  const expense=(await row("select id from financas.routine_expenses where company_id=$1 and month=$2 and label='Contabilidade'",[company,month])).id;
  assert.equal((await row('select count(*)::int n from financas.routine_payroll where company_id=$1 and month=$2',[company,month])).n,2);
  const account=(await row("insert into financas.accounts(company_id,name,kind) values($1,'Conta rotina','bank') returning id",[company])).id;
  await rpc('post_cash',[company,crypto.randomUUID(),month,'opening',2000,null,account]);
  const check=await rpc('pay_routine_expense',[company,expense,account,month]);
  assert.equal((await rpc('pay_routine_expense',[company,expense,account,month])).value,check.value);
  const box=(await row('select bonus_reserve from financas.routine_people where company_id=$1 limit 1',[company])).bonus_reserve;
  const reserveBefore=Number((await row('select balance from financas.reserve_balances where company_id=$1 and id=$2',[company,box])).balance);
  await rpc('confirm_routine_deposit',[company,month,box,500,month]);
  await rpc('confirm_routine_deposit',[company,month,box,500,month]);
  assert.equal(Number((await row('select balance from financas.reserve_balances where company_id=$1 and id=$2',[company,box])).balance),reserveBefore+500);
  await rpc('confirm_routine_deposit',[company,month,box,null,month,'Correção de teste']);
  await rpc('confirm_routine_deposit',[company,month,box,450,month]);
  await assert.rejects(rpc('confirm_annual_withdrawal',[company,box,2025,450,'2026-02-01']),/janeiro/);
  await rpc('confirm_annual_withdrawal',[company,box,2025,400,'2026-01-01']);
  await rpc('confirm_annual_withdrawal',[company,box,2025,400,'2026-01-01']);
  assert.equal(Number((await row('select balance from financas.reserve_balances where company_id=$1 and id=$2',[company,box])).balance),reserveBefore+50);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  await rpc('save_private_days',[personal,JSON.stringify([{day:'2025-12-02',status:'worked',entry_at:'07:30',exit_at:'16:30',interval_minutes:60,notes:'Nota particular'}])]);
  assert.equal(Number((await row('select total_hours from financas.work_values where company_id=$1',[personal])).total_hours),8);
  await rpc('share_private_month',[personal,company,month,'hours']);
  assert.equal(Number((await row('select hours from financas.routine_payroll where company_id=$1 and month=$2 and hours is not null',[company,month])).hours),8);
  await assert.rejects(rpc('share_private_month',[personal,company,month,'gross']),/já foi preenchida/);
  await assert.rejects(db.query("insert into financas.work_entries(company_id,professional_id,day,mode,hours) select company_id,id,'2025-12-03','daily',8 from financas.professionals where company_id=$1 and name='Luiz'",
    [company]),/espaço pessoal/);
  assert.equal((await row("select count(*)::int n from financas.history_entries where company_id=$1 and kind='expense' and details->>'confirmed_paid'='true'",[company])).n,16);
  await role(other);
  assert.equal((await row('select count(*)::int n from financas.personal_clock where company_id=$1',[personal])).n,0);
  assert.equal((await row('select count(*)::int n from financas.work_values where company_id=$1',[personal])).n,0);
  await assert.rejects(rpc('save_private_days',[personal,'[]']),/privado/);
});

test('pastas e arquivos privados respeitam o espaço, e a criação de grupos está fechada',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  await assert.rejects(()=>rpc('create_shared_workspace',['Teste temporário']),/permission denied/);
  const parent=(await row("insert into financas.sheet_folders(company_id,name) values($1,'Pasta') returning id",[personal])).id;
  const child=(await row("insert into financas.sheet_folders(company_id,parent_id,name) values($1,$2,'Subpasta') returning id",[personal,parent])).id;
  await assert.rejects(()=>db.query('update financas.sheet_folders set parent_id=$1 where company_id=$2 and id=$3',[child,personal,parent]),/si mesma/);
  const sheet=(await row("insert into financas.custom_sheets(company_id,folder_id,name,original_ext) values($1,$2,'Consulta','csv') returning id",[personal,parent])).id;
  const path=personal+'/'+sheet+'.csv';
  await db.query("insert into storage.objects values('finance-sheet-originals',$1)",[path]);
  assert.equal((await row('select name from storage.objects where name=$1',[path])).name,path);
  await assert.rejects(()=>db.query("insert into storage.objects values('finance-sheet-originals',$1)",[path+'.csv']),/row-level security/);
  await rpc('remove_sheet_folder',[personal,parent]);
  assert.equal((await row('select parent_id from financas.sheet_folders where company_id=$1 and id=$2',[personal,child])).parent_id,null);
  assert.equal((await row('select folder_id from financas.custom_sheets where company_id=$1 and id=$2',[personal,sheet])).folder_id,null);
  await role(other);
  assert.equal(await row('select name from storage.objects where name=$1',[path]),undefined);
  assert.equal(await row('select id from financas.custom_sheets where company_id=$1 and id=$2',[personal,sheet]),undefined);
});

test('competência compartilhada herda parâmetros sem copiar pagamentos e mantém override do calendário',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const previous='2025-12-01', month='2026-01-01';
  const {id}=await row("select id from financas.professionals where company_id=$1 and name='Luiz'",[company]);
  const readPay=m=>row('select * from financas.routine_payroll_values where company_id=$1 and month=$2 and professional_id=$3',[company,m,id]);
  const earlier=await readPay(previous);
  await rpc('edit_routine_rate',[company,previous,id,'hourly',56,earlier.revision,false]);
  await db.query('update financas.routine_payroll set inss=123,other=99 where company_id=$1 and month=$2 and professional_id=$3',[company,previous,id]);
  await rpc('prepare_accounting_month',[company,month]);
  let payroll=await readPay(month);
  assert.equal(Number(payroll.hourly),56);
  assert.equal(Number(payroll.inss),123);
  assert.equal(Number(payroll.other),99);
  assert.equal(payroll.effective_hours,null);
  const recurring=await row("select inherited_from::text inherited,payment_id from financas.routine_expenses where company_id=$1 and month=$2 and label='Contabilidade'",[company,month]);
  assert.deepEqual(recurring,{inherited:previous,payment_id:null});

  const jornada=(day,exit_at='16:30')=>({day,status:'worked',entry_at:'07:30',exit_at,interval_minutes:60,notes:'Nota privada'});
  await rpc('save_private_days',[personal,JSON.stringify([jornada('2026-01-07')])]);
  assert.equal((await readPay(month)).work_origin,null);
  await rpc('connect_payroll_calendar',[personal,company,month,true]);
  payroll=await readPay(month);
  assert.deepEqual([payroll.work_origin,Number(payroll.effective_days),Number(payroll.effective_hours),Number(payroll.gross)],['calendar',1,8,448]);
  await db.query("update financas.routine_payroll set manual_days=2 where company_id=$1 and month=$2 and professional_id=$3",[company,month,id]);
  await rpc('save_private_days',[personal,JSON.stringify([jornada('2026-01-08','17:30')])]);
  payroll=await readPay(month);
  assert.deepEqual([payroll.work_origin,Number(payroll.effective_hours),Number(payroll.calendar_hours)],['manual',2*Number(payroll.daily_hours),17]);
  await db.query('update financas.routine_payroll set manual_days=null where company_id=$1 and month=$2 and professional_id=$3',[company,month,id]);
  assert.equal(Number((await readPay(month)).effective_hours),17);
  await rpc('connect_payroll_calendar',[personal,company,month,false]);
  assert.equal((await readPay(month)).calendar_hours,null);
  await role(other);
  await assert.rejects(rpc('connect_payroll_calendar',[personal,company,month,true]),/indisponível/);
  assert.equal((await row('select count(*)::int as n from financas.work_values where company_id=$1',[personal])).n,0);
});

test('gastos sem data e receitas extras são realizados e têm isolamento',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const expense=(await row(`insert into financas.titles(company_id,title,direction,amount,competence,due,origin)
    values($1,'Compra','out',150,'2026-11-01','2026-11-01','personal_expense') returning id`,[personal])).id;
  const saved=await row("select purchased_on,settled,outstanding,created_at,payment_status from financas.title_balances where company_id=$1 and id=$2",[personal,expense]);
  assert.equal(saved.purchased_on,null);
  assert.equal(Number(saved.settled),150);
  assert.equal(Number(saved.outstanding),0);
  assert.equal(saved.payment_status,'settled');
  assert.ok(saved.created_at);
  const extra=(await row(`insert into financas.titles(company_id,title,direction,amount,competence,due,origin)
    values($1,'Trabalho extra','in',180,'2026-11-01','2026-11-15','personal_extra') returning id`,[personal])).id;
  await db.query("update financas.titles set due='2026-11-16',amount=190 where company_id=$1 and id=$2",[personal,extra]);
  assert.equal(Number((await row("select settled from financas.title_balances where company_id=$1 and id=$2",[personal,extra])).settled),190);
  await assert.rejects(()=>db.query(`insert into financas.titles(company_id,title,direction,amount,competence,due,origin)
    values($1,'Compra','out',150,'2026-11-01','2026-11-01','personal_expense')`,[company]),/Registro realizado inválido/);
  await role(other);
  assert.equal(await row('select id from financas.title_balances where company_id=$1 and id=$2',[personal,expense]),undefined);
});

test('remuneração, salário confirmado e saldo inicial reutilizam dados do espaço pessoal',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const effective=(await row("select (date_trunc('month',now() at time zone 'America/Bahia') + interval '3 months')::date::text value")).value;
  await rpc('save_personal_compensation',[personal,effective,'hourly',null,null,42,35,'08:00','17:00',60,62]);
  assert.equal(Number((await row('select hourly from financas.rates where company_id=$1 and valid_from=$2',[personal,effective])).hourly),35);
  assert.equal((await row('select interval_minutes from financas.personal_clock where company_id=$1',[personal])).interval_minutes,60);
  const goal=crypto.randomUUID();
  await rpc('create_personal_goal',[personal,goal,{name:'Meta Fase 3',purpose:'',icon:'travel',color:'#913a58',target:1200},50,'2026-11-02']);
  assert.equal(Number((await row('select balance from financas.reserve_balances where company_id=$1 and id=$2',[personal,goal])).balance),50);
  const sql=`insert into financas.titles(company_id,title,direction,amount,competence,due,origin)
    values($1,'Salário','in',2500,'2026-12-01','2026-12-05','personal_salary')`;
  await db.query(sql,[personal]);
  await assert.rejects(()=>db.query(sql,[personal]),/personal_salary_confirmed_once/);
});

test('fontes simultâneas isolam jornada, histórico e recebimentos confirmados',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const primary=crypto.randomUUID(),secondary=crypto.randomUUID();
  for(const [id,name,hourly] of [[primary,'Principal',55],[secondary,'Segundo trabalho',80]]){
    await rpc('save_income_source',[personal,id,{name,starts_on:'2026-01-01',active:true},
      {effective:'2026-01-01',mode:'hourly',hourly,overtime:100,fixed_deduction:0,percent_deduction:0,interval_months:1,
        start_time:'08:00',end_time:'17:00',break_minutes:60,weekdays:62}]);
  }
  const change={day:'2026-01-17',status:'worked',entry_at:'08:00',exit_at:'17:00',interval_minutes:60,extra:1};
  await rpc('save_income_days',[personal,primary,[change]]);
  await rpc('save_income_days',[personal,secondary,[change]]);
  const shifts=(await db.query("select income_source_id,gross from financas.work_values where company_id=$1 and day='2026-01-17'",[personal])).rows;
  assert.deepEqual(shifts.map(r=>[r.income_source_id,Number(r.gross)]),[[secondary,740]]);
  await db.query("insert into financas.income_history(company_id,source_id,competence,gross,net) values($1,$2,'2026-01-01',2500,2000)",[personal,primary]);
  const insert=`insert into financas.titles(company_id,income_source_id,title,direction,amount,competence,due,origin)
    values($1,$2,'Recebimento','in',2000,'2026-01-01','2026-01-11','income_recurring')`;
  await db.query(insert,[personal,primary]);
  await assert.rejects(()=>db.query(insert,[personal,primary]),/income_month_receipt/);
  await db.query(insert,[personal,secondary]);
  assert.equal((await row("select count(*)::int n from financas.title_balances where company_id=$1 and origin='income_recurring' and outstanding=0",[personal])).n,2);
  await role(other);
  assert.equal((await row('select count(*)::int n from financas.income_history where company_id=$1',[personal])).n,0);
  await assert.rejects(()=>rpc('save_income_days',[personal,primary,[change]]),/privado/);
});

test('provisionamento administrativo cria apenas espaço pessoal, é idempotente e preserva preferências',async()=>{
  await role(other);
  await assert.rejects(()=>rpc('provision_personal_workspace',[other,'Conta privada']),/permission denied/);
  await db.exec('reset role');
  const id=crypto.randomUUID();
  await db.query("insert into auth.users(id,email) values($1,'conta-de-teste@example.invalid')",[id]);
  const workspace=(await rpc('provision_personal_workspace',[id,'Conta privada'])).value;
  assert.equal((await rpc('provision_personal_workspace',[id,'Outro nome'])).value,workspace);
  await role(id);
  assert.equal((await row('select count(*)::int n from financas.companies')).n,1);
  assert.equal((await row('select display_name from financas.user_preferences where user_id=$1',[id])).display_name,'Conta privada');
  assert.equal((await row('select count(*)::int n from financas.title_balances')).n,0);
});

test('valor da hora pessoal é herdado, recalcula jornadas e mantém o histórico e termos independentes',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const source=crypto.randomUUID(), february='2026-02-01';
  const terms={effective:'2026-02-01',mode:'hourly',hourly:40,fixed_deduction:12,percent_deduction:0,
    interval_months:1,start_time:'08:00',end_time:'17:00',break_minutes:60,weekdays:62};
  await rpc('save_income_source',[personal,source,{name:'Hora de teste',starts_on:february,active:true},terms]);
  await rpc('save_hourly_month',[personal,source,'2026-03-01',60]);
  await db.query("update financas.income_terms set fixed_deduction=25 where company_id=$1 and source_id=$2 and month_only",[personal,source]);
  const term=day=>row('select hourly,fixed_deduction from financas.income_term_for_day($1,$2,$3)',[personal,source,day]);
  assert.deepEqual(Object.values(await term('2026-02-15')).map(Number),[40,12]);
  assert.deepEqual(Object.values(await term('2026-03-15')).map(Number),[60,25]);
  assert.deepEqual(Object.values(await term('2026-04-15')).map(Number),[60,12]);
  await rpc('save_income_days',[personal,source,[{day:'2026-04-05',status:'worked',entry_at:'08:00',exit_at:'17:00',interval_minutes:60}]]);
  assert.equal(Number((await row("select gross from financas.work_values where company_id=$1 and day='2026-04-05'",[personal])).gross),480);
  await rpc('save_income_months',[personal,source,['2026-04-01'],{hourly:55}]);
  assert.equal(Number((await term('2026-04-15')).hourly),55);
  await rpc('save_income_months',[personal,source,['2026-05-01'],{fixed_deduction:10}]);
  await rpc('save_hourly_month',[personal,source,'2026-04-01',57]);
  assert.deepEqual(Object.values(await term('2026-05-15')).map(Number),[57,10]);
  await role(other);
  await assert.rejects(rpc('save_hourly_month',[personal,source,'2026-04-01',99]),/indisponível/);
});


test('vínculo contínuo recalcula meses novos e a revogação interrompe o compartilhamento',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  const person=(await row("select id from financas.professionals where company_id=$1 and name='Luiz'",[company])).id;
  const status=m=>row('select calendar_enabled,calendar_hours from financas.routine_payroll where company_id=$1 and professional_id=$2 and month=$3',[company,person,m]);
  await rpc('connect_future_payroll',[personal,company,'2026-01-01',true]);
  await rpc('save_private_days',[personal,JSON.stringify([{day:'2026-11-03',status:'worked',entry_at:'07:30',exit_at:'16:30',interval_minutes:60,notes:''}])]);
  await rpc('prepare_accounting_month',[company,'2026-11-01']);
  assert.equal(Number((await status('2026-11-01')).calendar_hours),8);
  const inherited=await row("select inherited_from::text source,hourly,business from financas.routine_payroll_values where company_id=$1 and professional_id=$2 and month='2026-11-01'",[company,person]);
  assert.equal(inherited.source,'2026-10-01');
  assert.equal(Number(inherited.hourly),45);
  assert.equal(Number(inherited.business),250);
  await rpc('connect_future_payroll',[personal,company,'2026-01-01',false]);
  assert.deepEqual(await status('2026-11-01'),{calendar_enabled:false,calendar_hours:null});
  await role(other);
  assert.equal((await row('select count(*)::int n from financas.payroll_calendar_links')).n,0);
  await assert.rejects(rpc('connect_future_payroll',[personal,company,'2026-01-01',true]),/indisponível/);
});

test('obrigação anual só vence no mês cadastrado e atribui o pagador uma única vez',async()=>{
  await role(admin);
  const month='2026-11-01';
  const person=(await row("select id from financas.professionals where company_id=$1 and name='Luiz'",[company])).id;
  const account=(await row("select id from financas.accounts where company_id=$1 and name='Conta rotina'",[company])).id;
  await rpc('register_routine_bill',[company,month,'Licença anual para teste',85,'Referência municipal','annual']);
  const bills=()=>row("select id,payment_id,payer_id from financas.routine_expenses where company_id=$1 and month=$2 and label='Licença anual para teste'",[company,month]);
  const bill=await bills();
  await db.query('update financas.routine_months set accounts_checked=true where company_id=$1 and month=$2',[company,month]);
  const tx=(await rpc('pay_bill_with_payer',[company,bill.id,account,month,person])).value;
  assert.equal((await rpc('pay_bill_with_payer',[company,bill.id,account,month,null])).value,tx);
  assert.equal((await bills()).payer_id,person);
  assert.equal((await row('select accounts_checked from financas.routine_months where company_id=$1 and month=$2',[company,month])).accounts_checked,false);
  assert.equal((await row("select count(*)::int n from financas.routine_expenses where label='Licença anual para teste' and month='2026-12-01'")).n,0);
  await rpc('undo_routine_expense',[company,bill.id,month,'Correção do pagador']);
  assert.equal((await bills()).payer_id,null);
  await db.query('insert into financas.routine_contribution_plans(company_id,month,professional_id,amount) values($1,$2,$3,321) on conflict(company_id,month,professional_id) do update set amount=321',[company,month,person]);
  await rpc('prepare_accounting_month',[company,'2027-01-01']);
  assert.equal(Number((await row("select amount from financas.routine_contribution_plans where company_id=$1 and professional_id=$2 and month='2027-01-01'",[company,person])).amount),321);
});

test('preferência da IA persiste por titular e provedor e aceita revogação',async()=>{
  await role(admin);
  const personal=(await rpc('ensure_personal_workspace',[])).value;
  for(const provider of ['groq','gemini','openai',null]){
    await rpc('set_ai_preference',[personal,provider]);
    const pref=await row('select consented_provider,external_processing_enabled from financas.ai_preferences where company_id=$1',[personal]);
    assert.deepEqual(pref,{consented_provider:provider,external_processing_enabled:provider!==null});
  }
  await role(other);
  await assert.rejects(rpc('set_ai_preference',[personal,'openai']),/row-level security/);
});

test('histórico da IA grava cada par em ordem e de forma atômica por titular', async () => {
  await role(admin);
  const personal = (await rpc('ensure_personal_workspace', [])).value;
  const save = (space, conversation, question, answer) => rpc('save_ai_turn', [space, conversation, question, answer, '{}']);
  const countConversations = () => row('select count(*)::int n from financas.ai_conversations');
  const before = await countConversations();
  await assert.rejects(save(personal, null, 'Teste incompleto', ''), /check constraint/);
  assert.deepEqual(await countConversations(), before);

  const { value: conversation } = await save(personal, null, 'Qual  a\ncor?', 'Azul.');
  assert.equal((await row('select title from financas.ai_conversations where id=$1', [conversation])).title, 'Qual a cor?');
  assert.equal((await save(personal, conversation, 'E o número?', 'Sete.')).value, conversation);
  await assert.rejects(save(personal, conversation, 'Resposta inválida', ''), /check constraint/);
  const messages = () => db.query('select role, content, created_at::text from financas.ai_messages where conversation_id=$1 order by created_at', [conversation]);
  const { rows } = await messages();
  assert.deepEqual(rows.map(r => [r.role, r.content]), [
    ['user', 'Qual  a\ncor?'], ['assistant', 'Azul.'], ['user', 'E o número?'], ['assistant', 'Sete.'],
  ]);
  assert.equal(new Set(rows.map(r => r.created_at)).size, 4);
  assert.equal((await row('select updated_at::text from financas.ai_conversations where id=$1', [conversation])).updated_at, rows[3].created_at);
  await assert.rejects(save(company, conversation, 'Outro espaço', 'Teste'), /Conversa indisponível/);

  await role(other);
  assert.equal((await messages()).rows.length, 0);
  await assert.rejects(save(personal, conversation, 'Outro titular', 'Teste'), /Conversa indisponível/);
});

test('imposto informado é editável, altera o líquido e não é copiado para o mês seguinte',async()=>{
  await role(admin);
  const month='2026-12-01';
  await rpc('prepare_accounting_month',[company,month]);
  const {professional_id}=await row('select professional_id from financas.routine_payroll where company_id=$1 and month=$2 limit 1',[company,month]);
  const fields=[company,month,professional_id];
  await db.query('update financas.routine_payroll set hours=null,manual_days=null,gross_input=1000,reported_tax=0 where company_id=$1 and month=$2 and professional_id=$3',fields);
  const payroll=()=>row('select tax,estimated_tax,reported_tax,net from financas.routine_payroll_values where company_id=$1 and month=$2 and professional_id=$3',fields);
  const first=await payroll();
  assert.equal(Number(first.tax),0);
  assert.ok(Number(first.estimated_tax)>0);
  await db.query('update financas.routine_payroll set reported_tax=27 where company_id=$1 and month=$2 and professional_id=$3',fields);
  assert.equal(Number((await payroll()).net),Number(first.net)-27);
  await rpc('prepare_accounting_month',[company,'2027-02-01']);
  assert.equal((await row("select reported_tax from financas.routine_payroll where company_id=$1 and month='2027-02-01' and professional_id=$2",[company,professional_id])).reported_tax,null);
});
