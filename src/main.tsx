import {lazy,StrictMode,Suspense,useEffect,useRef,useState,type FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider,useQuery,useQueryClient} from '@tanstack/react-query';
import type {Session} from '@supabase/supabase-js';
import {Eye,EyeOff,LoaderCircle,ShieldCheck} from 'lucide-react';
import {configured,db,initialAuthLocation,result,supabase,type Member} from './data';
import {Brand,Empty} from './ui';
import {authMessage,recoveryCallback} from './auth-feedback';
import './styles.css';
import './design-system.css';

const qClient=new QueryClient({defaultOptions:{queries:{staleTime:20_000,retry:false}}});
const Workspace=lazy(()=>import('./workspace'));
type AuthMode='login'|'forgot'|'change';
function AuthScreen({mode,onMode,onSubmit,onLogout,notice,initialError=''}:{mode:AuthMode;onMode:(m:'login'|'forgot')=>void;
  onSubmit:(data:FormData,mode:AuthMode)=>Promise<string|void>;onLogout?:()=>void;notice?:string;initialError?:string}){
  const [error,setError]=useState(initialError),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [showPassword,setShowPassword]=useState(false);
  const submitting=useRef(false);
  async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(submitting.current)return;
    submitting.current=true;setBusy(true);setError('');setMessage('');
    try{const feedback=await onSubmit(new FormData(e.currentTarget),mode);if(feedback)setMessage(feedback);}
    catch(e){setError(e instanceof Error?e.message:'Não foi possível continuar.');}finally{submitting.current=false;setBusy(false);}}
  return <main className="auth-screen"><div className="auth-aside"><Brand/><div className="auth-graphic" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/><i/></div>
    <div><h1>Seu financeiro<br/>em ordem.</h1><p>Caixa, remunerações e reservas em um só lugar.</p></div></div>
    <div className="auth-main"><div className="auth-mobile"><Brand/></div>
      <form className="auth-form" onSubmit={submit} onChange={()=>{if(error)setError('');}} aria-busy={busy}>
        <span className="auth-mark"><ShieldCheck size={24}/></span>
        <h2>{mode==='login'?'Entre na sua conta':mode==='forgot'?'Recupere seu acesso':'Defina uma nova senha'}</h2>
        <p>{mode==='login'?'Use as credenciais do seu espaço de trabalho.':mode==='forgot'?'Informe o e-mail cadastrado para solicitar um link.':'Escolha uma senha pessoal para liberar o seu acesso.'}</p>
        {notice&&<p className="notice">{notice}</p>}
        {mode!=='change'&&<label className="field"><span>E-mail</span><input name="email" type="email" placeholder="nome@empresa.com.br" autoComplete="username" required/></label>}
        {mode!=='forgot'&&<div className="field"><label htmlFor="auth-password">{mode==='login'?'Senha':'Nova senha'}</label>
          <div className="auth-password"><input id="auth-password" name="password" type={showPassword?'text':'password'} required
            minLength={mode==='change'?8:undefined} autoComplete={mode==='login'?'current-password':'new-password'} placeholder="••••••••"/>
            <button type="button" className="icon" aria-label={showPassword?'Ocultar senha':'Mostrar senha'} aria-controls="auth-password"
              onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff size={18}/>:<Eye size={18}/>}</button></div></div>}
        {mode==='change'&&<label className="field"><span>Confirme a nova senha</span><input name="repeat" type="password" required minLength={8} autoComplete="new-password"/></label>}
        {error&&<p className="error" role="alert">{error}</p>}{message&&<p className="notice" role="status">{message}</p>}
        <button type="submit" className="primary" disabled={busy||!configured}>{busy&&<LoaderCircle className="auth-spinner" size={17} aria-hidden="true"/>}
          {busy?(mode==='login'?'Entrando…':'Aguarde…'):mode==='login'?'Entrar':mode==='forgot'?'Enviar link':'Salvar nova senha'}</button>
        {mode==='change'?<button className="text" type="button" disabled={busy} onClick={onLogout}>Sair</button>:<button className="text" type="button" disabled={busy} onClick={()=>onMode(mode==='login'?'forgot':'login')}>
          {mode==='login'?'Esqueci minha senha':'Voltar ao login'}</button>}
      </form></div></main>;
}

function App(){
  const queryClient=useQueryClient();
  const [session,setSession]=useState<Session|null|undefined>(undefined);
  const [callback]=useState(()=>recoveryCallback(initialAuthLocation.search,initialAuthLocation.hash));
  const [recovery,setRecovery]=useState(callback.awaitingSession);
  const [forgot,setForgot]=useState(Boolean(callback.error));
  const [callbackError,setCallbackError]=useState(callback.error);
  const [theme,setTheme]=useState('dark');
  useEffect(()=>{
    document.documentElement.dataset.theme=theme;
    localStorage.setItem('financas:theme',theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  },[theme]);
  useEffect(()=>{
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,current)=>{
      setSession(current);
      if(event==='PASSWORD_RECOVERY')setRecovery(true);
      if(event==='INITIAL_SESSION'&&!current){setRecovery(false);
        if(callback.awaitingSession){setForgot(true);setCallbackError('Não foi possível usar o link. Solicite um novo link de recuperação.');}}
      if(event==='SIGNED_OUT'){setRecovery(false);queryClient.clear();}
    });
    return ()=>subscription.unsubscribe();
  },[queryClient,callback.awaitingSession]);
  const members=useQuery({queryKey:['membership',session?.user.id],enabled:!!session,queryFn:async()=>{
    const fetchMembers=()=>result<Member[]>(db.from('members').select('company_id,user_id,name,role,password_pending').eq('user_id',session!.user.id).order('company_id'));
    const initial=await fetchMembers();
    if(initial.some(m=>!m.password_pending)){
      await result(db.rpc('ensure_personal_workspace'));
      return fetchMembers();
    }
    return initial;
  }});
  async function authSubmit(form:FormData,mode:AuthMode){
    const email=String(form.get('email')??'').trim(),password=String(form.get('password')??'');
    if(mode==='change'){
      if(form.get('password')!==form.get('repeat'))throw new Error('As senhas precisam ser iguais.');
      const {error}=await supabase.auth.updateUser({password});
      if(error&&!(error.code==='same_password'&&members.data?.some(m=>m.password_pending)))throw new Error(authMessage(error,'Não foi possível atualizar a senha.'));
      if(members.data?.some(m=>m.password_pending)){
        const {error}=await db.rpc('complete_password_change');
        if(error)throw new Error('Não foi possível liberar o acesso. Informe uma senha diferente da temporária e tente novamente.');
      }
      setRecovery(false);
      if(callback.attempted)history.replaceState(null,'',location.pathname);
      await queryClient.invalidateQueries({queryKey:['membership']});
    }else if(mode==='forgot'){
      const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:location.origin+'/?auth=reset'});
      if(error&&error.code!=='user_not_found')throw new Error(authMessage(error,'Não foi possível solicitar a recuperação da senha.'));
      return 'Se houver uma conta com esse e-mail, você receberá o link de recuperação.';
    }else{
      setRecovery(false);
      const {error}=await supabase.auth.signInWithPassword({email,password});
      if(error)throw new Error(authMessage(error,'Não foi possível entrar. Tente novamente.'));
      if(callback.attempted)history.replaceState(null,'',location.pathname);
    }
  }
  const logout=()=>{void supabase.auth.signOut();};
  if(session===undefined||(session&&members.isPending))return <div className="launch"><Brand/><p role="status">Preparando seu espaço…</p></div>;
  if(!session)return <AuthScreen key={String(forgot)+callbackError} mode={forgot?'forgot':'login'} onMode={m=>{setCallbackError('');setForgot(m==='forgot');}} onSubmit={authSubmit}
    initialError={callbackError}
    notice={configured?undefined:'Configure a conexão com o Supabase para acessar.'}/>;
  if(members.error)return <div className="launch"><Brand/><p className="error" role="alert">Não foi possível validar o vínculo com a empresa.</p>
    <button className="secondary" onClick={()=>void members.refetch()}>Tentar novamente</button><button className="text" onClick={logout}>Sair</button></div>;
  if(recovery||members.data?.some(m=>m.password_pending))return <AuthScreen mode="change" onMode={()=>{}} onSubmit={authSubmit} onLogout={logout}/>;
  const inviteToken=new URLSearchParams(location.search).get('convite');
  if(inviteToken)return <div className="launch"><Brand/><Empty title="Convite para um espaço">Aceite o convite com o e-mail ao qual ele foi enviado.</Empty>
    <button className="primary" onClick={async()=>{
      const {error}=await db.rpc('accept_workspace_invite',{token:inviteToken});
      if(error){setCallbackError(error.message);return;}
      const url=new URL(location.href);url.searchParams.delete('convite');history.replaceState(null,'',url);
      setCallbackError('');await queryClient.invalidateQueries({queryKey:['membership']});
    }}>Aceitar convite</button>{callbackError&&<p className="error" role="alert">{callbackError}</p>}
    <button className="secondary" onClick={logout}>Sair</button></div>;
  if(!members.data?.length)return <div className="launch"><Brand/><Empty title="Acesso ainda não liberado">Solicite um convite ao administrador da empresa.</Empty>
    <button className="secondary" onClick={logout}>Sair</button></div>;
  return <Suspense fallback={<div className="launch"><Brand/><p role="status">Carregando Finanças…</p></div>}>
    <Workspace key={session.user.id} members={members.data} session={session} theme={theme} setTheme={setTheme} logout={logout}/>
  </Suspense>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={qClient}><App/></QueryClientProvider></StrictMode>);
