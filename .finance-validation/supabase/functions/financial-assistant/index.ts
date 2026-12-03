import {createClient} from '@supabase/supabase-js';
import {externalAllowed,getProvider,providerStatus,type HistoryMessage} from './provider.ts';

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
    const body=await req.json().catch(()=>null) as {action?:string;companyId?:string;conversationId?:string;message?:string;enabled?:boolean;provider?:string}|null;
    if(!body||typeof body.companyId!=='string')return json({error:'Requisição inválida.'},400,corsHeaders);
    const db=supabase.schema('financas');
    const {data:workspace}=await db.from('companies').select('id,kind,personal_owner').eq('id',body.companyId).maybeSingle();
    if(!workspace||workspace.kind!=='personal'||workspace.personal_owner!==user.id)return json({error:'O Finance AI está disponível somente no espaço pessoal do titular.'},403,corsHeaders);
    const status=providerStatus();
    const {data:preference,error:prefError}=await db.from('ai_preferences').select('external_processing_enabled,consented_provider,consented_at,updated_at').eq('company_id',body.companyId).eq('user_id',user.id).maybeSingle();

    if(prefError)throw prefError;
    const useExternal=externalAllowed(status.active,preference);
    if(body.action==='status')return json({provider:status,consent:preference??{external_processing_enabled:false},limits:{message_chars:Number(Deno.env.get('FINANCE_AI_MESSAGE_LIMIT')??12000),history_messages:Number(Deno.env.get('FINANCE_AI_HISTORY_MESSAGES')??16)}},200,corsHeaders);
    if(body.action==='consent'){
      const enabled=body.enabled===true,provider=enabled?status.active:null;
      if(enabled&&(provider==='native'||body.provider!==provider))return json({error:'Confira o provedor atual nas preferências.'},409,corsHeaders);
      const {error}=await db.rpc('set_ai_preference',{c:body.companyId,provider});
      if(error){console.error('ai_preference',error.code);return json({error:'Não foi possível gravar a preferência neste espaço.',code:error.code},500,corsHeaders);}
      return json({external_processing_enabled:enabled,consented_provider:provider},200,corsHeaders);
    }
    if(body.action==='test'){
      if(!status.configured)return json({error:'O provedor solicitado não está configurado nos Secrets.'},503,corsHeaders);
      const started=Date.now();
      const empty={accounts:[],reserves:[],titles:[],categories:[],incomeSources:[],incomeTerms:[],incomeHistory:[],reminders:[]};
      try{const reply=await getProvider().answer({message:'Responda somente: conexão de teste concluída.',history:[],data:empty});return json({ok:true,provider:reply.provider,model:reply.model,latency_ms:Date.now()-started,result:reply.content.slice(0,200)},200,corsHeaders);}
      catch(error){const code=(error as Error&{status?:number}).status;return json({error:code===429?'A cota do provedor foi atingida.':'Não foi possível conectar ao provedor.',code:code??'provider_error'},code===429?429:502,corsHeaders);}
    }
    if(body.action!=='chat'||typeof body.message!=='string')return json({error:'Requisição inválida.'},400,corsHeaders);
    const message=body.message.trim(),messageLimit=Math.max(1000,Math.min(50000,Number(Deno.env.get('FINANCE_AI_MESSAGE_LIMIT')??12000)));
    if(!message||message.length>messageLimit)return json({error:`A mensagem deve ter entre 1 e ${messageLimit} caracteres.`},400,corsHeaders);

    const now=Date.now(),hourSince=new Date(now-3600000).toISOString(),daySince=new Date(now-86400000).toISOString();
    const [{count:hourCount},{count:dayCount}]=await Promise.all([
      db.from('ai_usage').select('id',{count:'exact',head:true}).eq('user_id',user.id).gte('requested_at',hourSince),
      db.from('ai_usage').select('id',{count:'exact',head:true}).eq('user_id',user.id).gte('requested_at',daySince),
    ]);
    const hourly=Math.max(1,Math.min(1000,Number(Deno.env.get('FINANCE_AI_HOURLY_LIMIT')??60)),),daily=Math.max(hourly,Math.min(5000,Number(Deno.env.get('FINANCE_AI_DAILY_LIMIT')??500)));
    if((hourCount??0)>=hourly||(dayCount??0)>=daily)return json({error:'Limite técnico temporário atingido. Tente novamente mais tarde.'},429,{...corsHeaders,'Retry-After':'3600'});

    let conversationId=body.conversationId;
    if(conversationId){const {data:existing}=await db.from('ai_conversations').select('id').eq('id',conversationId).eq('company_id',body.companyId).maybeSingle();if(!existing)return json({error:'Conversa não encontrada.'},404,corsHeaders);}
    const newConversation=async()=>{const {data:created,error}=await db.from('ai_conversations').insert({company_id:body.companyId,user_id:user.id,title:safeTitle(message)}).select('id').single();if(error)throw error;return created.id as string;};
    const {data:historyRows,error:historyError}=conversationId?await db.from('ai_messages').select('role,content').eq('conversation_id',conversationId).order('created_at',{ascending:false}).limit(40):{data:[],error:null};
    if(historyError)throw historyError;
    const history=(historyRows??[]).reverse() as HistoryMessage[];
    const localDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bahia'}).format(new Date()),period=localDay.slice(0,7)+'-01';
    const until=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toISOString().slice(0,10);
    const [accounts,reserves,titles,categories,payTerms,work,movements,cash,openings,sources,terms,incomeHistory,reminders,accounting,attendance,holidays,workedHistory]=await Promise.all([
      db.from('account_balances').select('id,name,balance,active').eq('company_id',body.companyId),
      db.from('reserve_balances').select('name,purpose,target,monthly,balance').eq('company_id',body.companyId),
      db.from('title_balances').select('id,title,direction,amount,due,competence,status,payment_status,origin,purchased_on,settled,outstanding,category_id,installment_no,installment_count,income_source_id').eq('company_id',body.companyId),
      db.from('categories').select('id,name,direction').eq('company_id',body.companyId),
      db.from('personal_pay_terms').select('valid_from,mode,monthly_amount').eq('company_id',body.companyId).lte('valid_from',period).order('valid_from',{ascending:false}).limit(1),
      db.from('work_values').select('day,total_hours,gross,income_source_id').eq('company_id',body.companyId).gte('day',period).lt('day',until),
      db.from('reserve_moves').select('day,reference_month,kind,amount').eq('company_id',body.companyId),
      db.from('cash').select('kind,amount,title_id').eq('company_id',body.companyId).gte('day',period).lt('day',until).not('title_id','is',null),
      db.from('cash').select('destination_id').eq('company_id',body.companyId).eq('kind','opening').lte('day',localDay).not('destination_id','is',null),
      db.from('income_sources').select('id,name,starts_on,ends_on,active').eq('company_id',body.companyId),
      db.from('income_terms').select('*').eq('company_id',body.companyId).order('effective',{ascending:false}),
      db.from('income_history').select('source_id,competence,gross,net').eq('company_id',body.companyId).order('competence',{ascending:false}).limit(120),
      db.from('reminders').select('day,done,event_kind,event_amount,repeat_rule,repeat_interval,repeat_until,excluded_days').eq('company_id',body.companyId).eq('done',false),
      db.from('income_accounting').select('source_id,competence,net,tax_rate,inss,business,bonus,other,closed').eq('company_id',body.companyId),
      db.from('personal_day_status').select('day').eq('company_id',body.companyId).gte('day',period).lt('day',until),
      db.from('personal_holidays').select('day,name,works').gte('day',period).lt('day',until),
      db.from('history_entries').select('confirmed_day').eq('company_id',body.companyId).eq('kind','hours').gte('confirmed_day',period).lt('confirmed_day',until),
    ]);
    for(const query of [accounts,reserves,titles,categories,payTerms,work,movements,cash,openings,sources,terms,incomeHistory,reminders,accounting,attendance,holidays,workedHistory])if(query.error)throw query.error;
    const provider=getProvider(useExternal),started=Date.now();
    let answer;
    try{
      answer=await provider.answer({message,history,data:{accounts:accounts.data??[],reserves:reserves.data??[],titles:titles.data??[],categories:categories.data??[],payTerms:payTerms.data??[],work:work.data??[],movements:movements.data??[],cash:cash.data??[],openings:openings.data??[],incomeSources:sources.data??[],incomeTerms:terms.data??[],incomeHistory:incomeHistory.data??[],reminders:reminders.data??[],accounting:accounting.data??[],holidays:holidays.data??[],blockedDays:[...(attendance.data??[]).map(x=>x.day),...(workedHistory.data??[]).map(x=>x.confirmed_day)]}});
    }catch(error){
      const code=(error as Error&{status?:number}).status,statusName=code===429?'rate_limited':'error';
      await db.from('ai_usage').insert({company_id:body.companyId,user_id:user.id,provider:status.active,model:status.model,operation:'chat',status:statusName,error_code:code?String(code):'provider_error',latency_ms:Date.now()-started});
      return json({error:code===401||code===403?'A credencial do provedor foi recusada.':code===429?'A cota do provedor foi atingida. Tente novamente mais tarde.':'O provedor generativo não conseguiu responder agora.',provider:status.active},code===429?429:502,corsHeaders);
    }
    if(!conversationId)conversationId=await newConversation();
    const {error:messageError}=await db.from('ai_messages').insert([{conversation_id:conversationId,role:'user',content:message,payload:{}},{conversation_id:conversationId,role:'assistant',content:answer.content,payload:answer.payload}]);
    if(messageError)throw messageError;
    await Promise.all([
      db.from('ai_conversations').update({updated_at:new Date().toISOString()}).eq('id',conversationId),
      db.from('ai_usage').insert({company_id:body.companyId,user_id:user.id,provider:answer.provider,model:answer.model,operation:'chat',status:'success',prompt_tokens:answer.usage?.prompt_tokens??null,completion_tokens:answer.usage?.completion_tokens??null,latency_ms:Date.now()-started}),
    ]);
    return json({conversationId,...answer},200,corsHeaders);
  }catch(error){console.error(error instanceof Error?error.message:'financial-assistant error');return json({error:'Não foi possível processar a solicitação agora.'},500,cors(req));}
});
