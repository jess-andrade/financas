import {useState,type FormEvent} from 'react';
import {Camera,Check,LogOut,Lock,RotateCcw} from 'lucide-react';
import {db,isAdmin,roleName,result,supabase,type Member} from './data';
import {Panel,Table} from './ui';
import type {Open} from './desk';
import type {Invite,Preferences,Space} from './workspace-data';
import {useQuery} from '@tanstack/react-query';
import {ColorPicker} from './visual-fields';
import {accentProperties,accentTone,defaultAccent,identityPalette} from './accent';

export {defaultAccent} from './accent';
export function applyAccent(value:string,theme:string){
  const {identity,foreground,ink,hover}=accentTone(value,theme==='light'?'light':'dark');
  const css=document.documentElement.style;
  [identity,foreground,ink,hover].forEach((rgb,index)=>css.setProperty(accentProperties[index],`rgb(${rgb.join(' ')})`));
}
export function Appearance({theme,accent,sidebar,onChange}:{theme:Preferences['theme'];accent:string;sidebar:Preferences['sidebar_style'];
  onChange:(value:Partial<Pick<Preferences,'theme'|'accent'|'sidebar_style'>>)=>void}){
  return <Panel title="Personalização" sub="Suas preferências acompanham a conta."><div className="padded appearance-options"><div className="profile-settings">
    <label className="field"><span>Tema</span><select value={theme} onChange={e=>onChange({theme:e.target.value as Preferences['theme']})}><option value="dark">Escuro</option><option value="light">Claro</option><option value="system">Do sistema</option></select></label>
    <label className="field"><span>Barra lateral</span><select value={sidebar} onChange={e=>onChange({sidebar_style:e.target.value as Preferences['sidebar_style']})}><option value="neutral">Neutra</option><option value="tinted">Personalizada</option></select></label>
    <fieldset className="identity-palette"><legend>Cor de destaque</legend>{identityPalette.map(([label,color])=>
      <button type="button" key={color} title={color.toUpperCase()} aria-pressed={accent.toLowerCase()===color} onClick={()=>onChange({accent:color})}>
        <i style={{background:color}}/>{label}{accent.toLowerCase()===color&&<Check aria-hidden="true" size={14}/>}</button>)}</fieldset>
    <ColorPicker label="Cor personalizada" value={accent} onApply={accent=>onChange({accent})}/>
    <div className="row-actions">
      <button type="button" className="subtle" onClick={()=>onChange({theme:'dark',accent:defaultAccent,sidebar_style:'neutral'})}><RotateCcw size={15}/> Restaurar padrão</button>
    </div>
  </div><figure className="appearance-sample"><figcaption>Prévia da aparência</figcaption>
    <div className="appearance-preview"><div aria-hidden="true"><img src="/finance.svg" alt="" width="26" height="26"/><i/><i/><i/></div>
    <div><strong>Finance</strong><small>Item selecionado</small><span className="preview-action">Ação principal</span></div></div>
    <p>{identityPalette.find(([,color])=>color===accent.toLowerCase())?.[0]??'Cor personalizada'} · {accent.toUpperCase()}</p></figure></div></Panel>;
}
export function Profile({prefs,spaces,email,avatar,save,open,logout,appearance,financial}:{prefs?:Preferences|null;spaces:Space[];email?:string;
  avatar?:string;save:(p:Partial<Omit<Preferences,'user_id'>>)=>Promise<void>;open:Open;logout:()=>void;appearance:React.ReactNode;financial?:React.ReactNode}){
  const [error,setError]=useState(''),[feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false);
  async function action(work:()=>Promise<unknown>){
    setBusy(true);setFeedback('');setError('');
    try{await work();setFeedback('Alterações salvas.');}catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{setBusy(false);}
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const fields=new FormData(e.currentTarget);
    const f=(key:string)=>String(fields.get(key)??'').trim();
    void action(()=>save({full_name:f('full_name'),display_name:f('display_name'),phone:f('phone'),birthday:f('birthday')||null,bio:f('bio'),city:f('city'),state_code:f('state_code'),job_title:f('job_title')}));
  }
  return <div className="profile-layout"><div className="profile-main">
    <Panel title="Informações pessoais" sub="Estes dados de perfil são visíveis apenas para você.">
      <form className="profile-settings padded" key={prefs?.user_id??'new'} onSubmit={submit}>
        <div className="row-actions">
          <span className="profile-picture">{avatar?<img src={avatar} alt="Sua foto"/>:<Camera size={24}/>}</span>
          <label className="secondary contextual-upload"><Camera size={16}/> Alterar foto<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>{
            const file=e.target.files?.[0];if(!file)return;
            void action(async()=>{
              if(file.size>2_097_152||!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Use imagem JPG, PNG ou WebP de até 2 MB.');
              const {data,error}=await supabase.auth.getUser();if(error||!data.user)throw new Error('Entre novamente.');
              const path=data.user.id+'/profile';
              await result(supabase.storage.from('financas-avatars').upload(path,file,{upsert:true,contentType:file.type}));
              await save({avatar_path:path});
            });
          }}/></label>
          {prefs?.avatar_path&&<button type="button" className="subtle" onClick={()=>void action(async()=>{
            await result(supabase.storage.from('financas-avatars').remove([prefs.avatar_path!]));await save({avatar_path:null});
          })}>Remover foto</button>}
        </div>
        <div className="fields-2"><label className="field"><span>Nome completo</span><input name="full_name" maxLength={160} defaultValue={prefs?.full_name}/></label>
          <label className="field"><span>Nome de exibição</span><input name="display_name" maxLength={80} defaultValue={prefs?.display_name}/></label>
          <label className="field">Cargo (opcional)<input name="job_title" maxLength={120} defaultValue={prefs?.job_title}/></label>
          <label className="field"><span>Telefone</span><input name="phone" type="tel" maxLength={40} defaultValue={prefs?.phone}/></label>
          <label className="field"><span>Data de nascimento</span><input name="birthday" type="date" defaultValue={prefs?.birthday??''}/></label>
          <label className="field">Cidade (opcional)<input name="city" maxLength={100} defaultValue={prefs?.city}/></label>
          <label className="field">Estado (opcional)<select name="state_code" defaultValue={prefs?.state_code??''}><option value="">Selecione</option>
            {'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ').map(state=><option key={state}>{state}</option>)}
          </select></label></div>
        <label className="field"><span>Descrição</span><textarea name="bio" maxLength={500} defaultValue={prefs?.bio}/></label>
        <div className="row-actions"><button className="primary" disabled={busy}>Salvar perfil</button></div>
        {error&&<p className="error" role="alert">{error}</p>}{feedback&&<p role="status">{feedback}</p>}
      </form>
    </Panel>
    {financial}
    </div><aside className="profile-side" aria-label="Acesso e aparência">
    <Panel title="Segurança e acesso">
      <form className="profile-settings padded" onSubmit={async e=>{
        e.preventDefault();const next=String(new FormData(e.currentTarget).get('email')??'').trim();
        if(!next||next===email)return;
        setBusy(true);setError('');setFeedback('');
        try{
          const {error}=await supabase.auth.updateUser({email:next},{emailRedirectTo:location.origin});
          if(error)throw error;
          setFeedback('Solicitação de e-mail enviada. Conclua a confirmação na caixa de entrada.');
        }catch(e){setError(e instanceof Error?e.message:'Não foi possível solicitar a alteração do e-mail.');}
        finally{setBusy(false);}
      }}><label className="field"><span>E-mail de acesso</span><input name="email" type="email" defaultValue={email} required/></label>
        <div className="row-actions"><button className="secondary" disabled={busy}>Solicitar alteração de e-mail</button>
          <button className="secondary" type="button" onClick={()=>open({kind:'password'})}>Alterar senha</button>
          <button className="text" type="button" onClick={logout}><LogOut size={16}/> Sair</button></div>
        {error&&<p className="error" role="alert">{error}</p>}{feedback&&<p role="status">{feedback}</p>}</form>
    </Panel>
    {appearance}
    <Panel title="Seus espaços"><Table headers={['Espaço','Tipo']} rows={spaces.map(s=>[
      <span className="box-name">{s.kind==='personal'&&<Lock size={15}/>} {s.name}</span>,s.kind==='personal'?'Pessoal':'Compartilhado'])}/></Panel>
    </aside></div>;
}
export function Members({space,member,members,open}:{space:Space;member:Member;members:Member[];open:Open}){
  const admin=isAdmin(member)&&space.kind==='shared';
  const [link,setLink]=useState(''),[error,setError]=useState(''),[copied,setCopied]=useState(false);
  const invites=useQuery({queryKey:['invites',space.id],enabled:admin,queryFn:()=>result<Invite[]>(db.from('workspace_invites')
    .select('id,email,role,expires_at,accepted_at,revoked_at').eq('company_id',space.id).order('expires_at',{ascending:false}))});
  return <>
    <Panel title="Membros"><Table headers={['Nome','Permissão','']} rows={members.map(m=>[m.name,roleName[m.role],
      admin&&m.role!=='owner'&&m.user_id!==member.user_id&&(member.role==='owner'||m.role!=='admin')&&
      <button className="subtle" onClick={()=>open({kind:'memberRole',member:m})}>Alterar permissão</button>])}/></Panel>
    {admin&&<Panel title="Convidar para este espaço" sub="O link vence em sete dias e exige login com o e-mail convidado.">
      <form className="history-edit" onSubmit={async e=>{
        e.preventDefault();setLink('');setError('');setCopied(false);
        const f=new FormData(e.currentTarget);
        try{
          const token=await result<string>(db.rpc('create_workspace_invite',{c:space.id,recipient:f.get('email'),member_role:f.get('role')}));
          setLink(location.origin+'/?convite='+encodeURIComponent(token));await invites.refetch();
        }catch(e){setError(e instanceof Error?e.message:'Não foi possível criar o convite.');}
      }}>
        <label className="field"><span>E-mail</span><input name="email" type="email" required placeholder="nome@exemplo.com"/></label>
        <label className="field"><span>Permissão</span><select name="role"><option value="operator">Editor</option><option value="viewer">Visualizador</option>
          {member.role==='owner'&&<option value="admin">Administrador</option>}</select></label>
        <button className="primary">Gerar convite</button>
        {link&&<div className="row-actions"><input aria-label="Link de convite" readOnly value={link} onFocus={e=>e.target.select()}/>
          <button type="button" className="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(link);setCopied(true);}catch{setError('Selecione e copie o link manualmente.');}}}>{copied?'Copiado':'Copiar link'}</button></div>}
        {error&&<p className="error">{error}</p>}
      </form>
      <Table headers={['E-mail','Permissão','Situação','']} rows={(invites.data??[]).map(i=>[i.email,roleName[i.role],
        i.accepted_at?'Aceito':i.revoked_at?'Revogado':Date.parse(i.expires_at)<Date.now()?'Expirado':'Pendente',
        !i.accepted_at&&!i.revoked_at&&<button className="subtle" onClick={async()=>{
          const {error}=await db.rpc('revoke_workspace_invite',{c:space.id,invitation:i.id});if(error)setError(error.message);else await invites.refetch();
        }}>Revogar</button>])}/>
    </Panel>}
  </>;
}
