import {createClient} from '@supabase/supabase-js';

const url=process.env.SUPABASE_URL??process.env.VITE_SUPABASE_URL;
const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
const email='luiz.sntn@outlook.com';
const name='Luiz';
const password=process.env.FINANCAS_INITIAL_PASSWORD;
delete process.env.FINANCAS_INITIAL_PASSWORD;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
if(url!=='https://lewnbkdrbwndvwuoejyz.supabase.co'||!secret||!password){
  console.error('Confirme a URL do projeto e informe a chave administrativa e a senha inicial em variáveis temporárias.');
  process.exit(1);
}
const client=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const db=client.schema('financas');
const {data:company,error:companyError}=await db.from('companies').select('id').single();
if(companyError||!company){console.error('Não foi possível identificar a empresa inicial.');process.exit(1);}
const {data:members,error:membersError}=await db.from('members').select('user_id,name,role').eq('company_id',company.id);
if(membersError){console.error('Não foi possível conferir os membros da empresa.');process.exit(1);}
if(members.some(m=>m.name===name&&m.role==='admin')){console.log('Administrador inicial já vinculado.');process.exit(0);}
const {data,error}=await client.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{name}});
if(error||!data.user){
  const passwordRejected=error?.code==='weak_password'||/password/i.test(error?.message??'');
  console.error(passwordRejected?'O Supabase rejeitou a senha. Informe uma senha temporária mais forte.':'O Supabase Auth não criou o usuário. Confira acesso administrativo e duplicidade do e-mail.');
  process.exit(1);
}
const {error:membershipError}=await db.from('members').insert({company_id:company.id,user_id:data.user.id,name,role:'admin'});
if(membershipError){
  console.error('Usuário Auth criado. O vínculo administrativo falhou e precisa de revisão.');
  process.exit(1);
}
const {error:linkError}=await db.from('professionals').update({user_id:data.user.id}).eq('company_id',company.id).eq('name',name);
if(linkError){console.error('Administrador pronto. O vínculo profissional ainda precisa de revisão.');process.exit(1);}
console.log('Luiz provisionado como administrador. A troca de senha no primeiro acesso é obrigatória.');
