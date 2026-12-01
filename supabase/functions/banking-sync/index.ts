import {createClient} from '@supabase/supabase-js';

type Credentials={client_id:string;client_secret:string;item_id:string;company_id:string};
type PluggyPage<T>={results:T[];next:string|null};
type PluggyAccount={id:string;name?:string;type?:string;subtype?:string;currencyCode?:string;balance?:number;creditData?:{creditLimit?:number};institution?:{name?:string}};
type PluggyTransaction={id:string;accountId:string;date:string;description:string;descriptionRaw?:string|null;amount:number;type:'CREDIT'|'DEBIT';status?:string;operationType?:string|null;createdAt?:string};
const api='https://api.pluggy.ai';
const allowedOrigins=()=>new Set((Deno.env.get('FINANCE_APP_ORIGINS')??'http://localhost:5173,http://127.0.0.1:5173').split(',').map(x=>x.trim()).filter(Boolean));
const cors=(req:Request)=>{const origin=req.headers.get('origin')??'';return allowedOrigins().has(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}:{}};
const adminKey=()=>Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'';

async function pluggy<T>(url:string,key:string){
  const response=await fetch(url,{headers:{'X-API-KEY':key,Accept:'application/json'}});
  const body=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(`Pluggy HTTP ${response.status}`);(error as Error&{status?:number;body?:unknown}).status=response.status;(error as Error&{body?:unknown}).body=body;throw error;}
  return body as T;
}
async function authenticate(clientId:string,clientSecret:string){
  const response=await fetch(api+'/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,clientSecret})});
  const body=await response.json().catch(()=>({})) as {apiKey?:string};
  if(!response.ok||!body.apiKey)throw new Error(`Pluggy auth HTTP ${response.status}`);
  return body.apiKey;
}

Deno.serve(async req=>{
  const requestHeaders=cors(req),respond=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store',...requestHeaders}});
  if(req.method==='OPTIONS')return new Response('ok',{headers:requestHeaders});
  if(req.method!=='POST')return respond({error:'Método não permitido.'},405);
  try{
    const authorization=req.headers.get('Authorization');if(!authorization?.startsWith('Bearer '))return respond({error:'Sessão obrigatória.'},401);
    const url=Deno.env.get('SUPABASE_URL')??'',client=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')??'',{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
    const {data:{user},error:userError}=await client.auth.getUser(authorization.slice(7));if(userError||!user)return respond({error:'Sessão inválida.'},401);
    const body=await req.json().catch(()=>null) as {action?:string;companyId?:string;connectionId?:string}|null;
    if(!body?.companyId)return respond({error:'Requisição inválida.'},400);
    const db=client.schema('financas'),{data:workspace}=await db.from('companies').select('id,kind,personal_owner').eq('id',body.companyId).maybeSingle();
    if(!workspace||workspace.kind!=='personal'||workspace.personal_owner!==user.id)return respond({error:'Integração disponível somente no espaço pessoal.'},403);
    if(body.action==='status'){
      const {data,error}=await db.from('bank_connections').select('id,provider,institution_name,status,consent_expires_at,last_synced_at,last_error_code').eq('company_id',body.companyId).order('created_at');if(error)throw error;
      return respond({connections:data??[],personal_use_requires_individual_approval:true});
    }
    if(!body.connectionId)return respond({error:'Selecione uma conexão.'},400);
    if(body.action==='disconnect'){
      const {error}=await db.from('bank_connections').update({status:'disconnected',updated_at:new Date().toISOString()}).eq('id',body.connectionId).eq('company_id',body.companyId);if(error)throw error;
      return respond({ok:true});
    }
    if(body.action!=='sync')return respond({error:'Ação inválida.'},400);
    if(!adminKey())return respond({error:'Chave interna do Supabase indisponível.'},503);
    const admin=createClient(url,adminKey(),{auth:{persistSession:false}}),adb=admin.schema('financas');
    const {data:secretRows,error:secretError}=await adb.rpc('get_bank_connection_credentials',{connection:body.connectionId,expected_user:user.id});
    if(secretError)throw secretError;
    const credentials=(secretRows as Credentials[]|null)?.[0];if(!credentials||credentials.company_id!==body.companyId)return respond({error:'Credenciais da conexão indisponíveis.'},404);
    const apiKey=await authenticate(credentials.client_id,credentials.client_secret);
    const item=await pluggy<{status?:string;consentExpiresAt?:string;error?:{code?:string};connector?:{name?:string}}>(`${api}/items/${encodeURIComponent(credentials.item_id)}`,apiKey);
    if(item.consentExpiresAt&&Date.parse(item.consentExpiresAt)<Date.now()){
      await adb.from('bank_connections').update({status:'consent_expired',consent_expires_at:item.consentExpiresAt,last_error_code:'USER_AUTHORIZATION_EXPIRED',updated_at:new Date().toISOString()}).eq('id',body.connectionId);
      return respond({error:'O consentimento do Meu Pluggy expirou. Renove-o no Dashboard da Pluggy.',code:'USER_AUTHORIZATION_EXPIRED'},409);
    }
    const accounts=await pluggy<{results:PluggyAccount[]}>(`${api}/accounts?itemId=${encodeURIComponent(credentials.item_id)}`,apiKey),now=new Date().toISOString();
    let imported=0;
    for(const account of accounts.results??[]){
      const {data:saved,error:accountError}=await adb.from('bank_accounts').upsert({company_id:body.companyId,connection_id:body.connectionId,provider:'pluggy',external_id:account.id,name:account.name||'Conta',institution_name:account.institution?.name||item.connector?.name||null,type:account.type||null,subtype:account.subtype||null,currency:account.currencyCode||'BRL',balance:account.balance??null,credit_limit:account.creditData?.creditLimit??null,last_synced_at:now},{onConflict:'provider,connection_id,external_id'}).select('id').single();
      if(accountError)throw accountError;
      let next:string|null=`${api}/v2/transactions?accountId=${encodeURIComponent(account.id)}`;
      for(let page=0;next&&page<24;page++){
        const response:PluggyPage<PluggyTransaction>=await pluggy<PluggyPage<PluggyTransaction>>(next.startsWith('http')?next:`${api}/v2/transactions?accountId=${encodeURIComponent(account.id)}&after=${encodeURIComponent(next)}`,apiKey);
        const rows=(response.results??[]).filter(t=>t.id&&t.date&&t.description&&Number(t.amount)!==0).map(t=>({company_id:body.companyId,user_id:user.id,connection_id:body.connectionId,account_id:saved.id,provider:'pluggy',external_id:t.id,transaction_date:t.date.slice(0,10),original_description:(t.descriptionRaw||t.description).slice(0,500),amount:Math.abs(Number(t.amount)),direction:t.type==='CREDIT'?'in':'out',source_payload:{status:t.status??null,operationType:t.operationType??null,createdAt:t.createdAt??null}}));
        if(rows.length){const {error}=await adb.from('bank_transactions').upsert(rows,{onConflict:'provider,account_id,external_id',ignoreDuplicates:false});if(error)throw error;imported+=rows.length;}
        next=response.next;
      }
    }
    await adb.from('bank_connections').update({institution_name:item.connector?.name??null,status:item.status==='LOGIN_ERROR'?'login_error':'updated',consent_expires_at:item.consentExpiresAt??null,last_synced_at:now,last_error_code:item.error?.code??null,updated_at:now}).eq('id',body.connectionId);
    return respond({ok:true,accounts:accounts.results?.length??0,transactions_processed:imported,last_synced_at:now});
  }catch(error){console.error(error instanceof Error?error.message:'banking-sync error');const status=(error as Error&{status?:number}).status;return respond({error:status===429?'A cota da Pluggy foi atingida.':'Não foi possível sincronizar os dados bancários agora.'},status===429?429:502);}
});
