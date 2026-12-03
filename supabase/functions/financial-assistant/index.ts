import {createClient} from '@supabase/supabase-js';
import {corsHeaders as sdkCorsHeaders} from '@supabase/supabase-js/cors';
import {externalAllowed,getProvider,providerStatus,type HistoryMessage} from './provider.ts';
import {emptySnapshot,loadSnapshot} from './snapshot.ts';

const json=(body:unknown,status=200,headers:HeadersInit={})=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json',...headers}});
const origins=()=>new Set((Deno.env.get('FINANCE_APP_ORIGINS')??'http://localhost:5173,http://127.0.0.1:5173').split(',').map(x=>x.trim()).filter(Boolean));
const cors=(req:Request):Record<string,string>=>{const origin=req.headers.get('origin')??'';return origins().has(origin)?{...sdkCorsHeaders,'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}:{}};

const messageLimit=()=>Math.max(1,Math.min(20000,Number(Deno.env.get('FINANCE_AI_MESSAGE_LIMIT'))||12000));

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
    const body=await req.json().catch(()=>null) as {action?:string;companyId?:string;conversationId?:string;message?:string;enabled?:boolean;provider?:string;expectedProvider?:string}|null;
    if(!body||typeof body.companyId!=='string')return json({error:'Requisição inválida.'},400,corsHeaders);
    const db=supabase.schema('financas');
    const {data:workspace,error:workspaceError}=await db.from('companies').select('id,kind,personal_owner').eq('id',body.companyId).maybeSingle();
    if(workspaceError)throw workspaceError;
    if(!workspace||workspace.kind!=='personal'||workspace.personal_owner!==user.id)return json({error:'O Finance AI está disponível somente no espaço pessoal do titular.'},403,corsHeaders);
    const status=providerStatus();
    const {data:preference,error:prefError}=await db.from('ai_preferences').select('external_processing_enabled,consented_provider,consented_at,updated_at').eq('company_id',body.companyId).eq('user_id',user.id).maybeSingle();

    if(prefError)throw prefError;
    const useExternal=body.expectedProvider!=='native'&&externalAllowed(status.active,preference);
    if(body.action==='status')return json({provider:status,consent:preference??{external_processing_enabled:false},limits:{message_chars:messageLimit(),history_messages:Number(Deno.env.get('FINANCE_AI_HISTORY_MESSAGES')??16)}},200,corsHeaders);
    if(body.action==='consent'){
      if(typeof body.enabled!=='boolean')return json({error:'Informe a preferência da IA.'},400,corsHeaders);
      const enabled=body.enabled===true,provider=enabled?status.active:null;
      if(enabled&&(provider==='native'||body.provider!==provider))return json({error:'Confira o provedor atual nas preferências.'},409,corsHeaders);
      const {error}=await db.rpc('set_ai_preference',{c:body.companyId,provider});
      if(error){console.error('ai_preference',error.code);return json({error:'Não foi possível gravar a preferência neste espaço.',code:error.code},500,corsHeaders);}
      return json({external_processing_enabled:enabled,consented_provider:provider},200,corsHeaders);
    }
    if(body.action==='test'){
      if(!status.configured||status.active==='native')return json({error:'Nenhum provedor generativo está configurado para este teste.'},503,corsHeaders);
      const started=Date.now();
      try{const reply=await getProvider().answer({message:'Responda somente: conexão de teste concluída.',history:[],data:emptySnapshot()});return json({ok:true,provider:reply.provider,model:reply.model,latency_ms:Date.now()-started,result:reply.content.slice(0,200)},200,corsHeaders);}
      catch(error){const code=(error as Error&{status?:number}).status;return json({error:code===429?'A cota do provedor foi atingida.':'Não foi possível conectar ao provedor.',code:code??'provider_error'},code===429?429:502,corsHeaders);}
    }
    if(body.action!=='chat'||typeof body.message!=='string')return json({error:'Requisição inválida.'},400,corsHeaders);
    if(body.expectedProvider!==undefined&&body.expectedProvider!=='native'&&(body.expectedProvider!==status.active||!useExternal)){
      return json({error:'A autorização ou o provedor mudou. Confira a preferência da IA antes de enviar.'},409,corsHeaders);
    }
    const message=body.message.trim(),limit=messageLimit();
    if(!message||message.length>limit)return json({error:`A mensagem deve ter entre 1 e ${limit} caracteres.`},400,corsHeaders);

    const now=Date.now(),hourSince=new Date(now-3600000).toISOString(),daySince=new Date(now-86400000).toISOString();
    const [hourUsage,dayUsage]=await Promise.all([
      db.from('ai_usage').select('id',{count:'exact',head:true}).eq('user_id',user.id).gte('requested_at',hourSince),
      db.from('ai_usage').select('id',{count:'exact',head:true}).eq('user_id',user.id).gte('requested_at',daySince),
    ]);
    if(hourUsage.error||dayUsage.error)throw hourUsage.error??dayUsage.error;
    const hourly=Math.max(1,Math.min(1000,Number(Deno.env.get('FINANCE_AI_HOURLY_LIMIT')??60))),daily=Math.max(hourly,Math.min(5000,Number(Deno.env.get('FINANCE_AI_DAILY_LIMIT')??500)));
    if((hourUsage.count??0)>=hourly||(dayUsage.count??0)>=daily)return json({error:'Limite técnico temporário atingido. Tente novamente mais tarde.'},429,{...corsHeaders,'Retry-After':'3600'});

    const conversation = body.conversationId;
    if (conversation) {
      const {data, error} = await db.from('ai_conversations').select('id')
        .eq('id', conversation).eq('user_id', user.id).eq('company_id', body.companyId).maybeSingle();
      if (error) throw error;
      if (!data) return json({error:'Conversa não encontrada.'}, 404, corsHeaders);
    }
    const {data: historyRows, error: historyError} = conversation
      ? await db.from('ai_messages').select('role,content').eq('conversation_id', conversation)
        .order('created_at', {ascending:false}).order('role', {ascending:true}).limit(40)
      : {data:[], error:null};
    if (historyError) throw historyError;
    const history = (historyRows ?? []).reverse() as HistoryMessage[];
    const company = body.companyId;
    const provider = getProvider(useExternal);
    const providerName = useExternal ? status.active : 'native';
    const started = Date.now();
    let answer;
    try {
      answer = await provider.answer({message, history, data: tool => loadSnapshot(supabase, company, user.id, tool)});
    } catch (error) {
      const http = (error as {status?:number}).status;
      const timeout = error instanceof Error && ['TimeoutError','AbortError'].includes(error.name);
      console.error('finance_ai_provider', providerName, http ?? (timeout ? 'timeout' : 'unavailable'));
      await db.from('ai_usage').insert({company_id:company, user_id:user.id, provider:providerName,
        model:useExternal ? status.model : 'deterministic-v1', operation:'chat', status:http===429?'rate_limited':'error',
        error_code: http ? String(http) : timeout?'timeout':'provider_error', latency_ms:Date.now()-started});
      const reason = http===401||http===403 ? 'A credencial do provedor foi recusada.'
        : http===429 ? 'A cota do provedor foi atingida. Tente novamente mais tarde.'
        : timeout ? 'O provedor demorou para responder. Tente novamente.'
        : useExternal ? 'O provedor generativo não conseguiu responder agora.' : 'Não foi possível consultar os dados para esta resposta.';
      return json({error:reason, provider:providerName}, http===429 ? 429 : 502, corsHeaders);
    }
    if (Array.from(answer.content).length > 20000) {
      return json({error:'A resposta ultrapassou o tamanho permitido. Peça uma resposta mais curta.'}, 502, corsHeaders);
    }
    const {data: conversationId, error: turnError} = await db.rpc('save_ai_turn', {
      c:company, conversation:conversation ?? null, question:message, answer:answer.content,
      answer_payload:{...answer.payload,provider:answer.provider,model:answer.model},
    });
    if (turnError) throw turnError;
    const {error: usageError} = await db.from('ai_usage').insert({company_id:company, user_id:user.id,
      provider:answer.provider, model:answer.model, operation:'chat', status:'success',
      prompt_tokens:answer.usage?.prompt_tokens??null, completion_tokens:answer.usage?.completion_tokens??null,
      latency_ms:Date.now()-started});
    if (usageError) console.error('finance_ai_usage', usageError.code);
    return json({conversationId, ...answer}, 200, corsHeaders);
  } catch (error) {
    console.error('financial_assistant', (error as {code?:string})?.code ?? 'unexpected_error');
    return json({error:'Não foi possível processar a solicitação agora.'}, 500, corsHeaders);
  }
});
