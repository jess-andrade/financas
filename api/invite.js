import {createClient} from '@supabase/supabase-js';
import {z} from 'zod';

const requestSchema=z.object({
  companyId:z.uuid(),
  name:z.string().trim().min(2).max(120),
  email:z.email().max(254),
  role:z.enum(['admin','operator','viewer'])
});
const auth={persistSession:false,autoRefreshToken:false};
export async function invite({method,authorization,body},env=process.env){
  if(method!=='POST')return {status:405,body:{error:'Método não permitido.'}};
  const url=env.SUPABASE_URL??env.VITE_SUPABASE_URL;
  const publishable=env.SUPABASE_PUBLISHABLE_KEY??env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const secret=env.SUPABASE_SERVICE_ROLE_KEY;
  const appOrigin=env.APP_ORIGIN;
  if(!url||!publishable||!secret||!appOrigin)return {status:503,body:{error:'Configure o serviço de convites no servidor.'}};
  const token=authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!token)return {status:401,body:{error:'Entre novamente para continuar.'}};
  const parsed=requestSchema.safeParse(body);
  if(!parsed.success)return {status:400,body:{error:'Informe nome, e-mail e perfil válidos.'}};
  const {companyId,name,email,role}=parsed.data;
  const caller=createClient(url,publishable,{auth,global:{headers:{Authorization:'Bearer '+token}}});
  const {data:user,error:userError}=await caller.auth.getUser(token);
  if(userError||!user.user)return {status:401,body:{error:'Sessão inválida.'}};
  const {data:membership}=await caller.schema('financas').from('members').select('role,password_pending')
    .eq('company_id',companyId).eq('user_id',user.user.id).maybeSingle();
  const {data:workspace}=await caller.schema('financas').from('companies').select('kind').eq('id',companyId).maybeSingle();
  if(!membership||!['owner','admin'].includes(membership.role)||membership.password_pending||workspace?.kind!=='shared'||
    (role==='admin'&&membership.role!=='owner'))return {status:403,body:{error:'Permissão de convite insuficiente para este espaço ou função.'}};
  const server=createClient(url,secret,{auth});
  const {data,error}=await server.auth.admin.inviteUserByEmail(email.toLowerCase(),{data:{name},redirectTo:new URL('/?auth=reset',appOrigin).href});
  if(error||!data.user)return {status:422,body:{error:'O Supabase não enviou o convite. Confira se a conta já existe e a configuração de envio de e-mail.'}};
  const {error:insertError}=await server.schema('financas').from('members').insert({company_id:companyId,user_id:data.user.id,name,role});
  if(insertError)return {status:409,body:{error:'Convite enviado. O acesso depende da correção do vínculo com a empresa.'}};
  return {status:201,body:{ok:true}};
}
export default async function handler(req,res){
  try{
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    const response=await invite({method:req.method,authorization:req.headers.authorization,body});
    return res.status(response.status).json(response.body);
  }catch{
    return res.status(400).json({error:'Não foi possível processar o convite.'});
  }
}
