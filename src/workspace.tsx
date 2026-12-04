import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import type {Session} from '@supabase/supabase-js';
import {Menu,X,Sparkles,Palette,ChevronRight,Search,LogOut,BriefcaseBusiness,Calculator,Calendar,CalendarDays,ChartNoAxesCombined,ChevronDown,Clock,History,Home,LayoutDashboard,Lock,Moon,
  PanelLeftClose,PanelLeftOpen,PiggyBank,Plus,ReceiptText,Settings,Sheet,Star,Sun,Table2,UserRound,Wallet} from 'lucide-react';
import {authMessage} from './auth-feedback';
import {db,fmtDate,isAdmin,lastDay,list,loadCompany,result,shifted,supabase,today,type Member} from './data';
import {Entries,OperationDetail,SettingsDesk,Summary,Tables,settingsTabs,tableTabs,type Open} from './desk';
import {Agenda} from './calendar';
import {canLeaveEdits} from './edit-state';
import type {Dialog} from './forms';
import {HistoricalSummary,HistoryReserves,IntegratedHistory,MonthlyAccounting,SourceReport,WorkspaceAudit,historyMonths} from './history';
import {Accounting} from './accounting';
import {PersonalHours} from './personal-hours';
import {getClock,getRoutine,type DayStatus} from './routine-data';
import {operationRows,type Operation} from './operations';
import {Appearance,Profile,applyAccent,defaultAccent} from './profile';
import {accentProperties} from './accent';
import {SheetCatalog} from './sheets';
import {Brand,Empty,Modal,Panel,type Range} from './ui';
import {Expenses,PaySettings,PersonalSummary} from './personal-finance';
import {PersonalReserves} from './personal-reserves';
import {IncomeSources} from './personal-income';
import {PersonalHistory} from './personal-history';
import {noIncome,type BonusMovement,type BonusPosition,type IncomeHistory,type IncomeSource,type IncomeTerm,type SharedSalary} from './income-model';
import type {PayTerm} from './personal-finance-model';
import type {PersonalHoliday} from './holidays';
import FinanceAI,{FinancialRadar,FinanceAIErrorBoundary} from './finance-ai';
import {loadFavorites,loadHistory,loadPreferences,loadReminders,loadSheets,loadSources,loadSpaces,savePreferences,type Preferences} from './workspace-data';

const FinanceDialog=lazy(()=>import('./forms'));
const sharedLinks=[['resumo','Resumo',LayoutDashboard],['contabilidade','Contabilidade mensal',Calculator],['planilhas','Planilhas',Sheet],
  ['caixinhas','Caixinhas',PiggyBank],['calendario','Calendário',Calendar]] as const;
const routineLinks=[['mes','Mês atual',CalendarDays],['anual','Resumo anual',ChartNoAxesCombined],['contas','Contas da empresa',ReceiptText],
  ['caixinhas','Caixinhas',PiggyBank],['historico','Histórico mensal',History],['planilhas','Planilhas',Sheet],['calendario','Calendário',Calendar]] as const;
const clockLink=['horas','Horas trabalhadas',Clock] as const;
const personalLinks=[['resumo','Resumo',LayoutDashboard],['historico-financeiro','Histórico financeiro',ChartNoAxesCombined],['movimentacoes','Meus gastos',ReceiptText],['caixinhas','Caixinhas e metas',PiggyBank],
  ['calendario','Agenda financeira',Calendar],['planilhas','Minhas planilhas',Sheet]] as const;
const assistantLink=['finance-ai','Finance AI',Sparkles] as const;
const settingsLinks=[['configuracoes','Configurações',Settings],['aparencia','Aparência',Palette],['perfil','Meu perfil',UserRound]] as const;
const captions:Record<string,string>={resumo:'Saldos, compromissos e atalhos.',contabilidade:'Histórico por competência e registros atuais.',
  movimentacoes:'Registre suas despesas e acompanhe para onde vai seu dinheiro.',planilhas:'Tabelas integradas e planilhas personalizadas.',
  horas:'Jornadas, intervalos e remuneração por mês.',caixinhas:'Reservas previstas, saldos informados e movimentos realizados.',
  mes:'Contabilidade da competência.',anual:'Remunerações, despesas, impostos e reservas registrados no ano.',
  contas:'Obrigações recorrentes, despesas e confirmação de pagamentos.',historico:'Acesse a contabilidade de cada competência.',
  calendario:'Abra um dia para consultar e cadastrar registros.',configuracoes:'Cadastros e preferências do espaço.',
  perfil:'Sua identidade e preferências pessoais.',
  aparencia:'Personalize o tema, a cor de destaque e a barra lateral.',
  'finance-ai':'Consultas e simulações privadas com cálculos da plataforma.'};
const readRoute=()=>{
  let [section,tab]=location.hash.slice(1).split('/');
  if(section==='dashboard')section='resumo';
  if(section==='calendar')section='calendario';
  if(section==='lancamentos')section='movimentacoes';
  if(section==='tabelas')section='planilhas';
  return {section:section||'resumo',tab};
};
function PeriodControl({range,setRange}:{range:Range;setRange:(r:Range)=>void}){
  const [custom,setCustom]=useState(false);
  const month=range.end.slice(0,7);
  function selectMonth(m:string){if(m)setRange({start:m+'-01',end:lastDay(m+'-01')});}
  return <div className="desk-period">
    {custom?<div className="date-pair"><label>De <input type="date" value={range.start} max={range.end} onChange={e=>{if(e.target.value&&e.target.value<=range.end)setRange({...range,start:e.target.value});}}/></label>
      <label>Até <input type="date" value={range.end} min={range.start} onChange={e=>{if(e.target.value&&e.target.value>=range.start)setRange({...range,end:e.target.value});}}/></label></div>
    :<label className="period-month"><CalendarDays size={16}/><input aria-label="Mês do período" type="month" value={month} onChange={e=>selectMonth(e.target.value)}/></label>}
    <button className="secondary" onClick={()=>{if(custom)selectMonth(month);setCustom(!custom);}}>{custom?'Por mês':'Personalizar período'}</button>
  </div>;
}


export default function Workspace({members,session,theme,setTheme,logout}:{members:Member[];session:Session;theme:string;setTheme:(s:string)=>void;logout:()=>void}){
  const qc=useQueryClient(), uid=session.user.id;
  const [chosen,setChosen]=useState(()=>new URLSearchParams(location.search).get('espaco')??undefined);
  const [route,setRoute]=useState(readRoute);
  const [range,setRange]=useState<Range>(()=>({start:shifted(today(),0),end:lastDay(today())}));
  const [calendarMonth,setCalendarMonth]=useState(today);
  const [dialog,setDialog]=useState<Dialog>();
  const [detail,setDetail]=useState<Operation>();
  const [message,setMessage]=useState(''),[prefError,setPrefError]=useState('');
  const [mobileMenu,setMobileMenu]=useState(false);
  const mobileDialog=useRef<HTMLDialogElement>(null);
  const mobileTrigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!mobileMenu)return;
    mobileDialog.current?.showModal();
    const wide=window.matchMedia('(min-width:741px)');
    const close=()=>{if(wide.matches)setMobileMenu(false);};
    wide.addEventListener('change',close);
    return ()=>{wide.removeEventListener('change',close);mobileTrigger.current?.focus();};
  },[mobileMenu]);
  const [assistantOpen,setAssistantOpen]=useState(false);
  const [searchOpen,setSearchOpen]=useState(false),[search,setSearch]=useState('');
  const [collapsed,setCollapsed]=useState(()=>localStorage.getItem('financas:menu')==='collapsed');
  const [accent,setAccent]=useState(defaultAccent);
  const [themeChoice,setThemeChoice]=useState<Preferences['theme']>('dark');
  const [sidebarStyle,setSidebarStyle]=useState<Preferences['sidebar_style']>('neutral');
  const preferenceWrites=useRef<Promise<unknown>>(Promise.resolve());
  const prefs=useQuery({queryKey:['preferences',uid],queryFn:()=>loadPreferences(uid)});
  const spacesQuery=useQuery({queryKey:['spaces',uid],queryFn:loadSpaces});
  const spaces=spacesQuery.data??[];
  const available=spaces.filter(s=>members.some(m=>m.company_id===s.id&&!m.password_pending))
    .sort((a,b)=>Number(a.kind==='shared')-Number(b.kind==='shared'));
  const space=available.find(s=>s.id===chosen)??available[0];
  const member=members.find(m=>m.company_id===space?.id)??members[0];
  const company=space?.id??'', writable=member.role!=='viewer', shared=space?.kind==='shared';
  const SpaceIcon=space?.icon==='briefcase'?BriefcaseBusiness:space?.icon==='home'?Home:space?.icon==='star'?Star:Wallet;
  const data=useQuery({queryKey:['company',company,uid],enabled:!!company,queryFn:()=>loadCompany(company),refetchInterval:30000});
  const routine=useQuery({queryKey:['routine-config',company,uid],enabled:!!company&&shared,queryFn:()=>getRoutine(company)});
  const clock=useQuery({queryKey:['clock',company,uid],enabled:!!company&&!shared,queryFn:()=>getClock(company)});
  const terms=useQuery({queryKey:['pay-terms',company,uid],enabled:space?.kind==='personal',queryFn:()=>list<PayTerm>('personal_pay_terms',company,'valid_from')});
  const incomeQuery=useQuery({queryKey:['personal-income',company,uid],enabled:space?.kind==='personal',refetchInterval:30000,queryFn:async()=>{
    const [sources,terms,history,accounting,bonuses,bonusMovements]=await Promise.all([
      list<IncomeSource>('income_sources',company,'name'),list<IncomeTerm>('income_terms',company,'effective'),
      list<IncomeHistory>('income_history',company,'competence'),list<SharedSalary>('income_accounting',company,'competence'),
      list<BonusPosition>('income_bonus_positions',company,'source_id'),list<BonusMovement>('income_bonus_movements',company,'day')]);
    return {sources,terms,history,accounting,bonuses,bonusMovements};
  }});
  const attendance=useQuery({queryKey:['day-status',company],enabled:space?.kind==='personal'&&Boolean(clock.data),queryFn:()=>list<DayStatus>('personal_day_status',company,'day')});
  const holidays=useQuery({queryKey:['personal-holidays',uid],enabled:space?.kind==='personal',queryFn:()=>
    result<PersonalHoliday[]>(db.from('personal_holidays').select('day,name,works').order('day'))});
  const history=useQuery({queryKey:['history',company,uid],enabled:!!company&&(shared||!!clock.data),queryFn:()=>loadHistory(company),refetchInterval:30000});
  const income={...(incomeQuery.data??noIncome),holidays:holidays.data??[],
    nonWorkingDays:(attendance.data??[]).map(d=>d.day),
    historicalWorkDays:(history.data??[]).flatMap(h=>h.kind==='hours'&&h.confirmed_day?[h.confirmed_day]:[]),
    historicalHours:(history.data??[]).reduce<Record<string,number>>((months,h)=>{
      const hours=Number(h.details.hours);
      if(h.kind==='hours'&&h.competence&&h.details.hours!=null&&Number.isFinite(hours))months[h.competence]=(months[h.competence]??0)+hours;
      return months;
    },{})};
  const sources=useQuery({queryKey:['sources',company,uid],enabled:!!company&&(shared||!!clock.data),queryFn:()=>loadSources(company)});
  const sheets=useQuery({queryKey:['sheets',company,uid],enabled:!!company,queryFn:()=>loadSheets(company),refetchInterval:30000});
  const favorites=useQuery({queryKey:['favorites',company,uid],enabled:!!company,queryFn:()=>loadFavorites(company)});
  const reminders=useQuery({queryKey:['reminders',company,uid],enabled:!!company,queryFn:()=>loadReminders(company)});
  const avatar=useQuery({queryKey:['avatar',uid,prefs.data?.avatar_path],enabled:!!prefs.data?.avatar_path,refetchInterval:1_500_000,queryFn:async()=>{
    const data=await result<{signedUrl:string}>(supabase.storage.from('financas-avatars').createSignedUrl(prefs.data!.avatar_path!,1800));return data.signedUrl;
  }});
  const records=useMemo(()=>data.data?operationRows(data.data):[],[data.data]);
  const events=useMemo<Operation[]>(()=>[...records,
    ...(history.data??[]).flatMap((r):Operation[]=>r.kind==='hours'&&r.confirmed_day?[{id:'historico-'+r.id,day:r.confirmed_day,kind:'work',
      description:r.label,category:'Histórico',amount:null,status:'posted',responsible:r.person??'',notes:r.issue??'Horários importados'}]:[]),
    ...(reminders.data??[]).map((r):Operation=>({id:'lembrete-'+r.id,day:r.day,kind:'reminder',description:r.label,category:'Lembretes',
      amount:r.event_amount??null,status:r.done?'settled':'open',responsible:'',notes:r.description,reminder:r}))],[records,history.data,reminders.data]);
  const {tab}=route;
  const mainLinks=routine.data?routineLinks:shared?sharedLinks:[...personalLinks.slice(0,4),clockLink,...personalLinks.slice(4),assistantLink];
  const links=[...mainLinks,...settingsLinks];
  const section=routine.data&&(route.section==='resumo'||route.section==='contabilidade')?'mes':
    links.some(l=>l[0]===route.section)||!routine.data&&route.section==='movimentacoes'?route.section:routine.data?'mes':'resumo';
  const title=links.find(l=>l[0]===section)?.[1]??'Movimentações';
  const month=range.end.slice(0,7)+'-01';
  const latest=[...historyMonths(history.data??[]),...records.map(r=>r.day.slice(0,7)+'-01')].sort().at(-1);
  const favoriteIds=favorites.data?.map(r=>r.sheet_id)??[];
  const favoriteSheets=sheets.data?.filter(s=>favoriteIds.includes(s.id)&&!s.archived&&!s.deleted_at)??[];
  const verifiedPrefs=prefs.data;
  const display=verifiedPrefs?.display_name||member.name;
  const assistantButton=useRef<HTMLButtonElement>(null);
  function closeAssistant(){setAssistantOpen(false);assistantButton.current?.focus();}
  function clear(){setMobileMenu(false);setDialog(undefined);setDetail(undefined);setMessage('');setAssistantOpen(false);setSearchOpen(false);}
  function navigate(path:string,day?:string){
    if(!canLeaveEdits())return;
    if(day||path==='mes'||path==='horas')setMonth(day??today(),true);
    if(day&&path==='calendario')setCalendarMonth(day);
    window.history.pushState(null,'','#'+path);setRoute(readRoute());clear();window.scrollTo(0,0);
  }
  function details(row:Operation){setDialog(undefined);setDetail(row);}
  function setMonth(m:string,confirmed=false){
    if(!confirmed&&!canLeaveEdits())return;
    const day=m.slice(0,7)+'-01';setRange({start:day,end:lastDay(day)});
  }
  const open:Open=(next)=>{
    if(!writable&&next.kind!=='entry'&&next.kind!=='password'){setMessage('Este espaço é somente leitura.');return;}
    if(routine.data&&next.kind==='work'){setMessage('Registre a jornada no espaço pessoal.');return;}
    if(routine.data&&next.kind==='quick'){navigate('contas');return;}
    setDetail(undefined);
    const canSuggest=next.kind==='quick'||next.kind==='move'||(next.kind==='title'&&!next.item&&!next.professional)||(next.kind==='work'&&!next.item);
    const defaultDate=range.end<today()?range.end:range.start>today()?range.start:undefined;
    setDialog(canSuggest&&!next.date&&section!=='calendario'?{...next,date:defaultDate}:next);
  };
  function refresh(notify=true){
    const queries=['company','history','sheets','favorites','reminders','workspace-audit','routine-data','clock','day-status','pay-terms','personal-income']
      .map(key=>qc.invalidateQueries({queryKey:[key,company]}));
    void qc.invalidateQueries({queryKey:['membership']});void qc.invalidateQueries({queryKey:['spaces',uid]});
    if(notify)setMessage('Alteração salva.');
    return Promise.all(queries);
  }
  async function save(values:Partial<Omit<Preferences,'user_id'>>){
    const write=preferenceWrites.current.catch(()=>undefined).then(async()=>{
      await qc.cancelQueries({queryKey:['preferences',uid]});
      const updated=await savePreferences(uid,values);
      qc.setQueryData(['preferences',uid],updated);
    });
    preferenceWrites.current=write;
    await write;
    if('avatar_path' in values)void qc.invalidateQueries({queryKey:['avatar',uid]});
  }
  function persist(values:Partial<Omit<Preferences,'user_id'>>){setPrefError('');void save(values).then(()=>{
    if('theme' in values||'accent' in values||'sidebar_style' in values)setMessage('Aparência salva.');
  }).catch(e=>{
    setPrefError(e instanceof Error?e.message:'Falha ao salvar preferências.');
    const saved=qc.getQueryData<Preferences|null>(['preferences',uid]);
    setThemeChoice(saved?.theme??'dark');setAccent(saved?.accent??defaultAccent);setSidebarStyle(saved?.sidebar_style??'neutral');
  });}
  function selectSpace(id:string){
    if(id===company||!canLeaveEdits())return;
    clear();setChosen(id);persist({last_workspace:id});
    const url=new URL(location.href);url.hash='resumo';
    if(available.find(s=>s.id===id)?.kind==='shared')url.searchParams.set('espaco',id);
    else url.searchParams.delete('espaco');
    setMonth(today(),true);setCalendarMonth(today());window.history.pushState(null,'',url);setRoute(readRoute());window.scrollTo(0,0);
  }
  useEffect(()=>{const handler=(e:HashChangeEvent)=>{
    if(!canLeaveEdits()){window.history.replaceState(null,'',e.oldURL);return;}
    setChosen(new URLSearchParams(location.search).get('espaco')??undefined);
    setRoute(readRoute());setDialog(undefined);setDetail(undefined);setAssistantOpen(false);
  };window.addEventListener('hashchange',handler);
    return ()=>window.removeEventListener('hashchange',handler);},[]);
  useEffect(()=>{if(verifiedPrefs){setThemeChoice(verifiedPrefs.theme);setAccent(verifiedPrefs.accent);setSidebarStyle(verifiedPrefs.sidebar_style??'neutral');}},[verifiedPrefs]);
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)');
    const resolve=()=>setTheme(themeChoice==='system'?(media.matches?'dark':'light'):themeChoice);
    resolve();
    if(themeChoice==='system')media.addEventListener('change',resolve);
    return ()=>media.removeEventListener('change',resolve);
  },[themeChoice,setTheme]);
  useEffect(()=>{applyAccent(accent,theme);return ()=>{for(const key of accentProperties)document.documentElement.style.removeProperty(key);};},[accent,theme]);
  useEffect(()=>{if(!message)return;const timer=setTimeout(()=>setMessage(''),3300);return ()=>clearTimeout(timer);},[message]);
  useEffect(()=>{localStorage.setItem('financas:menu',collapsed?'collapsed':'open');},[collapsed]);
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      if(!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='k'||document.querySelector('dialog[open]'))return;
      event.preventDefault();
      setSearch('');setSearchOpen(true);
    }
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[]);
  const searchMatches=links.filter(([,label])=>label.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase()
    .includes(search.trim().normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase()));
  function changeAppearance(values:Partial<Pick<Preferences,'theme'|'accent'|'sidebar_style'>>){
    if(values.theme)setThemeChoice(values.theme);
    if(values.accent)setAccent(values.accent);
    if(values.sidebar_style)setSidebarStyle(values.sidebar_style);
    persist(values);
  }
  const appearance=<Appearance theme={themeChoice} accent={accent} sidebar={sidebarStyle} onChange={changeAppearance}/>;
  const themeButton=(extra='')=><button className={'icon '+extra} title={theme==='dark'?'Tema claro':'Tema escuro'}
    aria-label={theme==='dark'?'Ativar tema claro':'Ativar tema escuro'} onClick={()=>changeAppearance({theme:theme==='dark'?'light':'dark'})}>{theme==='dark'?<Sun size={17}/>:<Moon size={17}/>}</button>;
  const profileAvatar=avatar.data?<img src={avatar.data} alt=""/>:display.slice(0,2).toUpperCase();
  const signOut=()=>{if(canLeaveEdits())logout();};
  const paySettings=space?.kind==='personal'&&writable&&<PaySettings company={company} terms={terms.data??[]} month={month}
    clock={clock.data} workweek={verifiedPrefs?.workweek??62} rates={data.data?.rates??[]}
    refresh={()=>{void refresh();void prefs.refetch();}}/>;
  const ctx={history:history.data??[],sources:sources.data??[],member,refresh};
  const integrated=[...tableTabs.filter(([id])=>id!=='work'),['recurring','Despesas recorrentes'] as const,['annual','Obrigações anuais'] as const];
  const integratedId=tab?.startsWith('integrada-')?tab.slice('integrada-'.length):'';
  const general=integrated.some(([id])=>id===integratedId)?integratedId:'';
  const routineTabs:Record<string,string>={payables:'contas',payroll:'mes',deductions:'mes',reserves:'caixinhas',recurring:'contas',annual:'contas'};
  const menu=(items:typeof links)=>items.map(([id,label,Icon])=><a key={id} href={'#'+id} aria-current={id===section&&!(id==='planilhas'&&favoriteIds.includes(tab??''))?'page':undefined}
    aria-label={label} title={label} onClick={e=>{e.preventDefault();navigate(id);}}><Icon size={17}/><span>{label}</span></a>);
  const sidebar=<aside className="desk-sidebar">
      <div className="sidebar-head"><Brand/>{mobileMenu?<button className="icon" aria-label="Fechar navegação" onClick={()=>setMobileMenu(false)}><X size={18}/></button>:<button className="icon collapse-trigger" onClick={()=>setCollapsed(!collapsed)} aria-label={collapsed?'Expandir menu':'Recolher menu'}>{collapsed?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}</button>}</div>
      <details className="space-menu"><summary aria-label="Selecionar espaço"><i className="workspace-emblem"><SpaceIcon size={18}/></i><span><small>{shared?'Compartilhado':'Pessoal'}</small><strong>{space?.name??'Seus espaços'}</strong></span><ChevronDown size={14}/></summary>
        <div className="space-choices"><small>Pessoal</small>{available.filter(s=>s.kind==='personal').map(s=><button className="personal-space-choice" key={s.id} aria-pressed={s.id===company} onClick={e=>{e.currentTarget.closest('details')!.open=false;selectSpace(s.id);}}><Lock size={15}/>{s.name}</button>)}
          {available.some(s=>s.kind==='shared')&&<small>Compartilhados</small>}{available.filter(s=>s.kind==='shared').map(s=><button key={s.id} aria-pressed={s.id===company} onClick={e=>{e.currentTarget.closest('details')!.open=false;selectSpace(s.id);}}><BriefcaseBusiness size={15}/>{s.name}</button>)}
          {isAdmin(member)&&<><small>Gerenciamento</small><button onClick={e=>{e.currentTarget.closest('details')!.open=false;navigate('configuracoes');}}><Settings size={15}/> Gerenciar espaço atual</button></>}
        </div>
      </details>
      <div className="sidebar-navigation"><small className="nav-caption">Financeiro</small>
        <nav aria-label={shared?'Páginas do espaço':'Finanças pessoais'}>{menu(mainLinks.filter(([id])=>!['finance-ai','calendario','planilhas','horas'].includes(id)))}</nav>
        <small className="nav-caption">Ferramentas</small>
        <nav aria-label="Ferramentas">{menu(mainLinks.filter(([id])=>['calendario','planilhas','horas','finance-ai'].includes(id)))}</nav></div>
      {!!favoriteSheets.length&&<div className="nav-favorites"><small>Favoritas</small><nav aria-label="Planilhas favoritas">{favoriteSheets.map(s=>
        <a key={s.id} href={'#planilhas/'+s.id} title={s.name} aria-current={section==='planilhas'&&tab===s.id?'page':undefined} onClick={e=>{e.preventDefault();navigate('planilhas/'+s.id);}}><Star size={15}/><span>{s.name}</span></a>)}</nav></div>}
      <nav className="space-footer icon-footer" aria-label="Configurações e perfil">
        {menu(settingsLinks.filter(([id])=>id!=='perfil'))}{themeButton()}
        <button className="icon" title="Sair" aria-label="Sair" onClick={signOut}><LogOut size={17}/></button>
      </nav>
      <details className="sidebar-profile"><summary className="sidebar-account" title="Menu do perfil" aria-label="Menu do perfil">
        <span className="account-avatar">{profileAvatar}</span><span className="sidebar-name"><strong>{display}</strong><small>Meu perfil</small></span><ChevronDown size={14}/>
      </summary><div className="space-choices">
        <button onClick={e=>{e.currentTarget.closest('details')!.open=false;navigate('perfil');}}><UserRound size={15}/> Meu perfil</button>
        <button onClick={signOut}><LogOut size={15}/> Sair</button>
      </div></details>
    </aside>;
  const chatPage=section==='finance-ai'&&space?.kind==='personal';
  return <div className={'desk-shell workspace-next'+(collapsed&&!mobileMenu?' compact-nav':'')} data-sidebar={sidebarStyle} data-chat-page={chatPage||undefined}>
    {mobileMenu?<dialog ref={mobileDialog} className="mobile-nav-drawer" aria-label="Navegação do Finance"
      onCancel={e=>{e.preventDefault();setMobileMenu(false);}} onClick={e=>{if(e.target===e.currentTarget)setMobileMenu(false);}}>{sidebar}</dialog>:sidebar}
    <div className="desk-main">
      <header className="desk-top">
        <div className="mobile-current"><button className="icon" ref={mobileTrigger} aria-label="Abrir navegação" aria-expanded={mobileMenu} onClick={()=>setMobileMenu(true)}><Menu size={19}/></button><img className="brand-logo" src="/finance.svg" alt="Finance"/><select aria-label="Espaços de trabalho" value={company} onChange={e=>selectSpace(e.target.value)}>{available.map(s=>
          <option key={s.id} value={s.id}>{s.kind==='personal'?'Privado · ':''}{s.name}</option>)}</select>
        </div>
        <nav className="desk-company desk-breadcrumb" aria-label="Localização"><SpaceIcon size={15}/>{space?.name??'Finance'}<ChevronRight size={13}/><strong aria-current="page">{title}</strong></nav>
        <div className="top-actions"><button className="secondary desk-search" aria-label="Buscar páginas" title="Buscar páginas (Ctrl+K)"
          onClick={()=>{setSearch('');setSearchOpen(true);}}><Search size={16}/><span>Buscar páginas</span><kbd>Ctrl K</kbd></button>{themeButton('top-theme')}</div>
      </header>
      <main className="desk-content">
        {!chatPage&&<div className="desk-heading"><div><h1>{title}</h1><p>{captions[section]}</p></div>
          {writable&&!routine.data&&(shared||!['resumo','historico-financeiro','movimentacoes','calendario','caixinhas'].includes(section))&&!['perfil','aparencia','configuracoes','membros','planilhas','horas','finance-ai'].includes(section)&&<button className="primary" disabled={!data.data} onClick={()=>open({kind:'quick'})}><Plus size={17}/> Novo lançamento</button>}
        </div>}
        {prefError&&<p className="error" role="alert">{prefError}</p>}
        {!routine.data&&['resumo','contabilidade','caixinhas','movimentacoes'].includes(section)&&<div className="desk-period-bar">
          <span className="desk-range">{fmtDate(range.start)} a {fmtDate(range.end)}</span><PeriodControl {...{range,setRange}}/></div>}
        {section==='aparencia'?appearance:section==='finance-ai'&&space?.kind==='personal'?<FinanceAIErrorBoundary key={company}>
          {data.isError&&<div className="ai-feedback" role="alert"><p>Os dados locais para simulações estão indisponíveis.</p><button className="secondary" onClick={()=>void data.refetch()}>Recarregar dados financeiros</button></div>}
          <FinanceAI company={company} userId={uid} data={data.data} navigate={navigate} initialPurchase={tab==='compra'} initialGoal={tab==='meta'} income={income} reminders={reminders.data}/>
        </FinanceAIErrorBoundary>:spacesQuery.error?<p className="error">{spacesQuery.error.message}</p>:!space||data.isPending||shared&&routine.isPending||!shared&&clock.isPending?<div className="skeleton hero-skeleton" role="status" aria-label="Carregando espaço"/>:
          data.error?<div className="error" role="alert">{data.error.message}<button className="text" onClick={()=>void data.refetch()}>Tentar novamente</button></div>:
          data.data&&<div key={company+'/'+section}>
            {!shared&&incomeQuery.isError&&['perfil','resumo','historico-financeiro','horas'].includes(section)&&<p className="error" role="alert">
              Não foi possível carregar as fontes de renda. <button className="text" onClick={()=>void incomeQuery.refetch()}>Tentar novamente</button></p>}
            {history.error&&<p className="error" role="alert">{history.error.message}</p>}
            {(routine.error||clock.error)&&<p className="error" role="alert">{(routine.error??clock.error)?.message}</p>}
            {routine.data&&['mes','anual','contas','caixinhas','historico'].includes(section)&&<Accounting config={routine.data} data={data.data}
              history={ctx.history} historyCtx={ctx} {...{member,section,month,setMonth,open,refresh}} gotoMonth={m=>navigate('mes',m)}/>}
            {section==='resumo'&&!shared&&<>
              {terms.isError&&<p className="error" role="alert">Não foi possível carregar as vigências de remuneração.</p>}
              <PersonalSummary data={data.data} range={range} clock={clock.data} dayStatuses={attendance.data}
                holidays={holidays.data??[]} historicalDays={ctx.history.flatMap(h=>h.kind==='hours'&&h.confirmed_day?[h.confirmed_day]:[])}
                workweek={verifiedPrefs?.workweek??62} terms={terms.data??[]} reminders={reminders.data??[]} {...{display,navigate,open,company,writable,refresh,income}}/>
              <FinanceAIErrorBoundary><FinancialRadar data={data.data} navigate={navigate}/></FinanceAIErrorBoundary>
            </>}
            {section==='historico-financeiro'&&!shared&&<PersonalHistory data={data.data} {...{company,income,writable,navigate,refresh}}/>}
            {section==='resumo'&&shared&&<>
              {latest&&latest!==month&&!records.some(r=>r.day.startsWith(month.slice(0,7)))&&!ctx.history.some(r=>r.competence===month)&&
                <div className="empty-month"><span>Nenhum registro na competência selecionada.</span><button className="secondary" onClick={()=>setMonth(latest)}>Ir para o último mês com dados</button></div>}
              {shared&&<div className="shortcut-list"><button className="secondary" onClick={()=>navigate('contabilidade')}>Contabilidade mensal</button></div>}
              {clock.data&&<div className="shortcut-list"><button className="secondary" onClick={()=>navigate('horas')}>Controle de horas privado</button></div>}
              {!!favoriteSheets.length&&<div className="shortcut-list">{favoriteSheets.map(s=><button className="secondary" key={s.id} onClick={()=>navigate('planilhas/'+s.id)}><Star size={15}/>{s.name}</button>)}</div>}
              {!shared&&<FinanceAIErrorBoundary><FinancialRadar data={data.data} navigate={navigate}/></FinanceAIErrorBoundary>}
              <Summary data={data.data} rows={records} {...{range,open,details,navigate}}/>
              {shared&&<HistoricalSummary ctx={ctx} month={month}/>}
            </>}
            {section==='contabilidade'&&shared&&<MonthlyAccounting {...{ctx,data:data.data,records,range,setMonth,open,details}}/>}
            {section==='horas'&&clock.data&&<><PersonalHours key={company} clock={clock.data} data={data.data} history={ctx.history}
              targets={available.filter(s=>s.kind==='shared')} displayName={display} workweek={verifiedPrefs?.workweek??62}
                payTerms={terms.data??[]} holidays={holidays.data??[]} onHolidaySaved={()=>void holidays.refetch()} saveWorkweek={workweek=>save({workweek})} {...{month,setMonth,refresh,open,income,navigate}}/></>}
            {section==='horas'&&!shared&&clock.isSuccess&&!clock.data&&<Panel title="Ative o calendário de horas">
              <div className="padded"><Empty title="Configure uma fonte de renda por hora">A jornada e o valor da hora ficam disponíveis aqui assim que a fonte é criada.</Empty>
                <button className="primary" onClick={()=>navigate('perfil',month)}>Abrir fontes de renda</button></div>
            </Panel>}
            {section==='caixinhas'&&!routine.data&&(shared?<HistoryReserves {...{ctx,data:data.data,records,range,open,details}}/>:
              <PersonalReserves data={data.data} {...{company,range,refresh,writable}}/>)}
            {section==='movimentacoes'&&(shared?<Entries rows={records} {...{range,open,details}}/>:
              <Expenses key={tab??'all'} data={data.data} category={tab} {...{range,company,refresh,writable}}/>)}
            {section==='calendario'&&<Agenda rows={events} day={calendarMonth} setDay={setCalendarMonth} {...{open,details,member,refresh}}
              personal={!shared} holidays={shared?[]:holidays.data??[]} modeContext={routine.data?'routine':clock.data?'clock':undefined} goTo={navigate}/>}
            {section==='planilhas'&&<>
              {!tab&&shared&&<Panel title="Planilhas integradas"><div className="integrated-list">{integrated.map(([id,label])=>
                <button className="secondary" key={id} onClick={()=>navigate(routine.data&&routineTabs[id]?routineTabs[id]:'planilhas/integrada-'+id)}><Table2 size={16}/>{label}</button>)}</div></Panel>}
              {general?<><button className="subtle" onClick={()=>navigate('planilhas')}>Todas as planilhas</button>
                <PeriodControl {...{range,setRange}}/>
                {shared&&<IntegratedHistory ctx={ctx} kind={general} month={month}/>}
                {general==='annual'?<Panel title="Obrigações anuais"><div className="padded">{data.data.recurring.filter(r=>r.every_months===12).map(r=><p key={r.id}>{r.title} · {r.amount}</p>)}</div></Panel>:
                  general==='recurring'?<SettingsDesk page={general} data={data.data} {...{range,member,open,refresh,theme,setTheme}}/>:
                  general==='reserves'?<HistoryReserves {...{ctx,data:data.data,records,range,open,details}}/>:
                  <Tables page={general} data={data.data} rows={records} {...{range,member,open,refresh,details}}/>}</>
              :<SheetCatalog id={tab} sheets={sheets.data??[]} go={navigate} {...{company,writable,favoriteIds,refresh}}/>}
            </>}
            {section==='configuracoes'&&<>
              {!tab&&paySettings}
              <nav className="desk-tabs" aria-label="Configurações">{[...settingsTabs.filter(x=>x[0]!=='preferences'),...(shared?[['sources','Importação'] as const]:[]),
                ...(isAdmin(member)?[['audit','Histórico'] as const]:[])].map(([id,label])=>
                <a key={id} href={'#configuracoes/'+id} aria-current={(tab??'settings')===id?'page':undefined}
                  onClick={e=>{e.preventDefault();navigate('configuracoes/'+id);}}>{label}</a>)}</nav>
              {tab==='sources'?<SourceReport ctx={ctx}/>:tab==='audit'&&isAdmin(member)?<WorkspaceAudit member={member} data={data.data}/>:
                <SettingsDesk page={tab??'settings'} data={data.data} {...{range,member,open,refresh,theme,setTheme}}/>}
            </>}
            {section==='perfil'&&<Profile prefs={verifiedPrefs} spaces={available} email={session.user.email} avatar={avatar.data} {...{save,open}} appearance={null}
              financial={!shared&&<><IncomeSources data={data.data} {...{company,income,month,writable,refresh}}/>
                <Panel title="Configurações financeiras"><div className="padded profile-finance-links">
                  <button className="secondary" onClick={()=>navigate('configuracoes')}><span><strong>Minhas contas</strong><small>Saldos e contas financeiras</small></span><span>›</span></button>
                  <button className="secondary" onClick={()=>navigate('movimentacoes/bancos')}><span><strong>Open Finance</strong><small>Conexões bancárias e importação</small></span><span>›</span></button>
                  <button className="secondary" onClick={()=>navigate('horas',month)}><span><strong>Jornada de trabalho</strong><small>Horários e valores por mês</small></span><span>›</span></button>
                  <button className="secondary" onClick={()=>navigate('calendario')}><span><strong>Feriados</strong><small>Dias de trabalho e exceções</small></span><span>›</span></button>
                  <button className="secondary" onClick={()=>navigate('aparencia')}><span><strong>Preferências financeiras</strong><small>Aparência e comportamento</small></span><span>›</span></button>
                </div></Panel></>}
              logout={()=>{if(canLeaveEdits())logout();}}/>}
          </div>}
      </main>
    </div>
    {message&&<div className="toast" role="status">{message}</div>}
    {searchOpen&&<Modal title="Buscar páginas" onClose={()=>setSearchOpen(false)}>
      <form className="desk-page-search" onSubmit={e=>{e.preventDefault();if(searchMatches[0])navigate(searchMatches[0][0]);}}>
        <input aria-label="Nome da página" placeholder="Digite o nome da página" autoFocus value={search} onChange={e=>setSearch(e.target.value)}/>
        {searchMatches.map(([id,label,Icon])=><button key={id} type="button" onClick={()=>navigate(id)}><Icon size={16}/>{label}</button>)}
        {!searchMatches.length&&<p>Nenhuma página encontrada.</p>}
      </form>
    </Modal>}
    {space?.kind==='personal'&&section!=='finance-ai'&&<>
      <button ref={assistantButton} className="finance-ai-fab" aria-expanded={assistantOpen} aria-controls={assistantOpen?'finance-ai-panel':undefined} aria-label={assistantOpen?'Fechar Finance AI':'Abrir Finance AI'} title="Finance AI" onClick={()=>setAssistantOpen(!assistantOpen)}><Sparkles size={20}/></button>
      {assistantOpen&&<aside id="finance-ai-panel" className="finance-ai-panel" aria-label="Chat do Finance AI"
        onKeyDown={e=>{if(e.key==='Escape'&&e.target instanceof HTMLElement&&!e.target.closest('dialog'))closeAssistant();}}>
        <FinanceAIErrorBoundary key={company}><FinanceAI compact onClose={closeAssistant} company={company} userId={uid} data={data.data} income={income} reminders={reminders.data} navigate={navigate}/></FinanceAIErrorBoundary>
      </aside>}
    </>}
    {detail&&data.data&&<OperationDetail key={detail.id} row={detail} data={data.data} close={()=>setDetail(undefined)} {...{member,open,refresh}}/>}
    {dialog&&data.data&&<Suspense fallback={null}><FinanceDialog key={company+JSON.stringify(dialog)} dialog={dialog} data={data.data}
      company={company} month={month} onClose={()=>{setDialog(undefined);refresh(false);}} onChange={open}
      onSaved={()=>{setDialog(undefined);refresh();}} admin={isAdmin(member)} readOnly={!writable}
      invite={async()=>{throw new Error('Convites indisponíveis.');}}
      password={async password=>{const {error}=await supabase.auth.updateUser({password});if(error)throw new Error(authMessage(error,'Não foi possível atualizar a senha.'));}}/></Suspense>}
  </div>;
}
