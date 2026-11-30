import {createClient} from '@supabase/supabase-js';
import {getProvider} from './provider.ts';

const json=(body:unknown,status=200,headers:HeadersInit={})=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json',...headers}});
const origins=()=>new Set((Deno.env.get('FINANCE_APP_ORIGINS')??'http://localhost:5173,http://127.0.0.1:5173').split(',').map(x=>x.trim()).filter(Boolean));
const cors=(req:Request):Record<string,string>=>{const origin=req.headers.get('origin')??'';return origins().has(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}:{}};
const safeTitle=(message:string)=>message.replace(/\s+/g,' ').trim().slice(0,80)||'Nova conversa';

Deno.serve(async(req:Request)=>{
  const corsHeaders=cors(req);
  if(req.method==='OPTIONS')return new Response('ok',{headers:corsHeaders});
  if(req.method!=='POST')return json({error:'Método não permitido.'},405,corsHeaders);
  try{
    const authorization=req.headers.get('Authorization');
    if(!authorization?.startsWith('Bearer '))return json({error:'Sessão obrigatória.'},401,corsHeaders);
    const supabase=createClient(Deno.env.get('SUPABASE_URL')??'',Deno.env.get('SUPABASE_ANON_KEY')??'',{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
    const {data:{user},error:userError}=await supabase.auth.getUser(authorization.slice(7));
    if(userError||!user)return json({error:'Sessão inválida ou expirada.'},401,corsHeaders);
    const body=await req.json().catch(()=>null) as {action?:string;companyId?:string;conversationId?:string;message?:string}|null;
    if(!body||body.action!=='chat'||typeof body.companyId!=='string'||typeof body.message!=='string')return json({error:'Requisição inválida.'},400,corsHeaders);
    const message=body.message.trim();
    if(!message||message.length>600)return json({error:'A mensagem deve ter entre 1 e 600 caracteres.'},400,corsHeaders);
    const {data:workspace}=await supabase.schema('financas').from('companies').select('id,kind,personal_owner').eq('id',body.companyId).maybeSingle();
    if(!workspace||workspace.kind!=='personal'||workspace.personal_owner!==user.id)return json({error:'O Finance AI está disponível somente no espaço pessoal do titular.'},403,corsHeaders);
    const since=new Date(Date.now()-3600000).toISOString();
    const {count}=await supabase.schema('financas').from('ai_usage').select('id',{count:'exact',head:true}).eq('user_id',user.id).gte('requested_at',since);
    const limit=Math.max(1,Math.min(100,Number(Deno.env.get('FINANCE_AI_HOURLY_LIMIT')??20)));
    if((count??0)>=limit)return json({error:'Limite temporário atingido. Tente novamente em até uma hora.'},429,{...corsHeaders,'Retry-After':'3600'});
    let conversationId=body.conversationId;
    if(conversationId){const {data:existing}=await supabase.schema('financas').from('ai_conversations').select('id').eq('id',conversationId).eq('company_id',body.companyId).maybeSingle();if(!existing)return json({error:'Conversa não encontrada.'},404,corsHeaders);}
    else{const {data:created,error}=await supabase.schema('financas').from('ai_conversations').insert({company_id:body.companyId,user_id:user.id,title:safeTitle(message)}).select('id').single();if(error)throw error;conversationId=created.id;}
    const db=supabase.schema('financas');
    const localDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bahia'}).format(new Date());
    const period=localDay.slice(0,7)+'-01';
    const until=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toISOString().slice(0,10);
    const [accounts,reserves,titles,categories,payTerms,work,movements,cash,openings,sources,terms,history,reminders,accounting,attendance,holidays,workedHistory]=await Promise.all([
      db.from('account_balances').select('id,name,balance,active').eq('company_id',body.companyId),
      db.from('reserve_balances').select('name,purpose,target,monthly,balance').eq('company_id',body.companyId),
      db.from('title_balances').select('id,title,direction,amount,due,competence,status,origin,purchased_on,settled,outstanding,category_id,installment_no,installment_count,income_source_id').eq('company_id',body.companyId),
      db.from('categories').select('id,name,direction').eq('company_id',body.companyId),
      db.from('personal_pay_terms').select('valid_from,mode,monthly_amount').eq('company_id',body.companyId).lte('valid_from',period).order('valid_from',{ascending:false}).limit(1),
      db.from('work_values').select('day,total_hours,gross,income_source_id').eq('company_id',body.companyId).gte('day',period).lt('day',until),
      db.from('reserve_moves').select('day,reference_month,kind,amount').eq('company_id',body.companyId).or('and(reference_month.gte.'+period+',reference_month.lt.'+until+'),and(reference_month.is.null,day.gte.'+period+',day.lt.'+until+')'),
      db.from('cash').select('kind,amount,title_id').eq('company_id',body.companyId).gte('day',period).lt('day',until).not('title_id','is',null),
      db.from('cash').select('destination_id').eq('company_id',body.companyId).eq('kind','opening').lte('day',localDay).not('destination_id','is',null),
      db.from('income_sources').select('id,name,starts_on,ends_on,active').eq('company_id',body.companyId),
      db.from('income_terms').select('source_id,effective,mode,net,gross,hourly,weekdays,start_time,end_time,break_minutes,fixed_deduction,percent_deduction,interval_months,month_only,deduction_rules,override_shared').eq('company_id',body.companyId).lt('effective',until).order('effective',{ascending:false}),
      db.from('income_history').select('source_id,competence,gross,net').eq('company_id',body.companyId).lt('competence',period).order('competence',{ascending:false}),
      db.from('reminders').select('day,done,event_kind,event_amount,repeat_rule,repeat_interval,repeat_until,excluded_days').eq('company_id',body.companyId).eq('done',false),
      db.from('income_accounting').select('source_id,competence,net,tax_rate,inss,business,bonus,other,closed').eq('company_id',body.companyId),
      db.from('personal_day_status').select('day').eq('company_id',body.companyId).gte('day',period).lt('day',until),
      db.from('personal_holidays').select('day,name,works').gte('day',period).lt('day',until),
      db.from('history_entries').select('confirmed_day').eq('company_id',body.companyId).eq('kind','hours').gte('confirmed_day',period).lt('confirmed_day',until),
    ]);
    for(const query of [accounts,reserves,titles,categories,payTerms,work,movements,cash,openings,sources,terms,history,reminders,accounting,attendance,holidays,workedHistory])if(query.error)throw query.error;
    const answer=await getProvider().answer({message,data:{accounts:accounts.data??[],reserves:reserves.data??[],titles:titles.data??[],categories:categories.data??[],
      payTerms:payTerms.data??[],work:work.data??[],movements:movements.data??[],cash:cash.data??[],openings:openings.data??[],
      incomeSources:sources.data??[],incomeTerms:terms.data??[],incomeHistory:history.data??[],reminders:reminders.data??[],
      accounting:accounting.data??[],holidays:holidays.data??[],blockedDays:[...(attendance.data??[]).map(x=>x.day),...(workedHistory.data??[]).map(x=>x.confirmed_day)]}});
    const {error:messageError}=await db.from('ai_messages').insert([
      {conversation_id:conversationId,role:'user',content:message,payload:{}},
      {conversation_id:conversationId,role:'assistant',content:answer.content,payload:answer.payload},
    ]);
    if(messageError)throw messageError;
    await Promise.all([db.from('ai_conversations').update({updated_at:new Date().toISOString()}).eq('id',conversationId),db.from('ai_usage').insert({company_id:body.companyId,user_id:user.id,provider:'native',operation:'chat'})]);
    return json({conversationId,...answer,provider:'native'},200,corsHeaders);
  }catch(error){console.error(error instanceof Error?error.message:'financial-assistant error');return json({error:'Não foi possível processar a solicitação agora.'},500,cors(req));}
});
