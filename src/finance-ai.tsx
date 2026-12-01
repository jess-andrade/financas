import {Component,useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {FunctionsHttpError} from '@supabase/supabase-js';
import {Sparkles,Copy,Calculator,Ellipsis,LoaderCircle,MessageSquarePlus,PanelLeftClose,PanelLeftOpen,Settings2,Send,TriangleAlert} from 'lucide-react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {brl,db,result,supabase,today,type Data} from './data';
import {financialRadar,simulateGoal,simulatePurchase,type PurchaseInput} from './finance-ai-model';
import {Empty,Modal,Panel} from './ui';
import {actualReceipts,bankBalance,expenseRecords,monthEnd,monthsIn,noIncome,parseMoney,pastMonths,sourceForecast,type IncomeData} from './income-model';
import {datePlus,reminderOccurs} from './calendar-model';
import type {Reminder} from './workspace-data';

type Conversation={id:string;title:string;updated_at:string};
type Structured={metrics?:{label:string;value:string;status?:string}[];table?:{headers:string[];rows:string[][]};links?:{label:string;route:string}[]};
type Message={id:string;role:'user'|'assistant';content:string;payload:Structured;created_at:string};
type AIStatus={provider:{requested:string;configured:boolean;active:string;model:string};consent:{external_processing_enabled:boolean;consented_provider?:string|null;updated_at?:string};limits:{message_chars:number;history_messages:number}};
type AITest={ok:boolean;provider:string;model:string;latency_ms:number;result:string};

function InlineMarkdown({text}:{text:string}){
  return <>{text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean).map((part,index)=>part.startsWith('`')?<code key={index}>{part.slice(1,-1)}</code>:
    part.startsWith('**')?<strong key={index}>{part.slice(2,-2)}</strong>:part)}</>;
}
function MarkdownText({text}:{text:string}){
  const lines=text.split('\n'),content:ReactNode[]=[];let code:string[]=[];
  const flush=()=>{if(code.length){content.push(<pre key={'code-'+content.length}><code>{code.join('\n')}</code></pre>);code=[];}};
  lines.forEach((line,index)=>{
    if(line.trim().startsWith('```')){if(code.length)flush();else code=[''];return;}
    if(code.length){if(code.length===1&&code[0]==='')code=[];code.push(line);return;}
    const heading=line.match(/^(#{1,3})\s+(.+)/),bullet=line.match(/^[-*]\s+(.+)/),numbered=line.match(/^\d+[.)]\s+(.+)/);
    if(heading)content.push(<h3 key={index}><InlineMarkdown text={heading[2]}/></h3>);
    else if(bullet||numbered)content.push(<div className="ai-markdown-item" key={index}><span>{bullet?'•':index+1+'.'}</span><InlineMarkdown text={(bullet??numbered)![1]}/></div>);
    else if(line.trim())content.push(<p key={index}><InlineMarkdown text={line}/></p>);
  });flush();return <div className="ai-markdown">{content}</div>;
}

export class FinanceAIErrorBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(!this.state.failed)return this.props.children;
    return <div className="ai-feedback" role="alert">
      <p>O Finance AI encontrou um problema ao abrir. As demais páginas continuam disponíveis.</p>
      <button className="secondary" onClick={()=>this.setState({failed:false})}>Tentar novamente</button>
    </div>;
  }
}

export function FinancialRadar({data,navigate}:{data:Data;navigate:(route:string)=>void}){
  const insights=financialRadar(data);
  if(!insights.length)return null;
  return <Panel title="Radar financeiro" sub="Alertas calculados sem uso de IA"><div className="finance-radar">{insights.map(x=><button key={x.title} className={x.tone} onClick={()=>navigate(x.route)}>
    <TriangleAlert size={16}/><span><strong>{x.title}</strong><small>{x.detail}</small></span></button>)}</div></Panel>;
}

type ScenarioDraft={price:string;downPayment:string;installments:string;monthlyRate:string;firstDue:string;fees:string;targetPayment:string};
const blankScenario:Omit<ScenarioDraft,'firstDue'>={price:'',downPayment:'0',installments:'12',monthlyRate:'0',fees:'0',targetPayment:''};
function purchaseHints(text:string):Partial<ScenarioDraft>{
  const message=text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
  const values=[...message.matchAll(/r\$\s*([\d.,]+)(\s*mil\b)?/g)].map(match=>{
    const amount=parseMoney(match[1]);
    return amount===null||!Number.isFinite(amount)?'':String(amount*(match[2]?1000:1));
  });
  const count=message.match(/(\d{1,3})\s*(?:parcelas|meses|vezes)/)?.[1];
  return {price:values[0]??'',downPayment:values[1]??'0',targetPayment:values[2]??'',...(count?{installments:count}:{})};
}
function PurchaseSimulator({data,income,reminders,expanded=false,hint=''}:{data:Data;income:IncomeData;reminders:Reminder[];expanded?:boolean;hint?:string}){
  const [first,setFirst]=useState<ScenarioDraft>({...blankScenario,...purchaseHints(hint),firstDue:today()});
  const [second,setSecond]=useState<ScenarioDraft>(),[mode,setMode]=useState('current');
  const [available,setAvailable]=useState(''),[extraIncome,setExtraIncome]=useState(''),[extraExpense,setExtraExpense]=useState(''),[ownIncome,setOwnIncome]=useState('');
  const day=today(),month=day.slice(0,7)+'-01',range=pastMonths(day,6);
  const forecasts=sourceForecast(income,month,data.work);
  const current=forecasts.length&&forecasts.every(f=>f.net!==null)?forecasts.reduce((total,f)=>total+f.net!,0):null;
  const records=actualReceipts(data,range).records.filter(r=>r.title.origin!=='personal_extra');
  const realizedExtras=actualReceipts(data,pastMonths(day,1)).records.filter(r=>r.title.origin==='personal_extra');
  const history=monthsIn(range).filter(date=>date<month).map(date=>{
    const booked=records.filter(r=>r.day.startsWith(date.slice(0,7)));
    const informed=income.history.filter(r=>r.competence===date&&r.net!==null);
    return booked.length?booked.reduce((total,r)=>total+r.amount,0):informed.length?informed.reduce((total,r)=>total+Number(r.net),0):null;
  }).filter((n):n is number=>n!==null);
  const typical=history.length?history.reduce((total,n)=>total+n,0)/history.length:null;
  const conservative=history.length?Math.min(...history):null;
  const expenses=expenseRecords(data.titles,range);
  const historicalMonths=monthsIn(range).filter(date=>date<month).map(date=>expenses.filter(t=>t.competence===date)).filter(rows=>rows.length);
  const monthlyExpenses=historicalMonths.length?historicalMonths.flat().reduce((total,t)=>total+Number(t.amount),0)/historicalMonths.length:0;
  const chosen=mode==='current'?current:mode==='average'?typical:mode==='conservative'?conservative:parseMoney(ownIncome);
  const opening=parseMoney(available);
  const actualOpening=bankBalance(data,day);
  const baseOk=[opening,chosen,parseMoney(extraIncome),parseMoney(extraExpense)].every(n=>n===null||Number.isFinite(n));
  function scheduledPayments(month:string){
    const dates=Array.from({length:Number(monthEnd(month).slice(8))},(_,i)=>datePlus(month,i)).filter(date=>date>=day);
    return reminders.filter(r=>r.event_kind==='payment'&&!r.done&&r.event_amount!=null)
      .reduce((total,r)=>total+dates.filter(date=>reminderOccurs(r,date)).length*Number(r.event_amount),0);
  }
  function calculate(draft:ScenarioDraft){
    const price=parseMoney(draft.price),downPayment=parseMoney(draft.downPayment)??0,installments=Number(draft.installments);
    const monthlyRate=parseMoney(draft.monthlyRate)??0,fees=parseMoney(draft.fees)??0,max=parseMoney(draft.targetPayment);
    if(!baseOk||price===null||price<=0||!Number.isInteger(installments)||installments<1||installments>360||!draft.firstDue||
      [price,downPayment,monthlyRate,fees,max??0].some(n=>!Number.isFinite(n)||n<0)||monthlyRate>100)return null;
    const input:PurchaseInput={price,downPayment,installments,monthlyRate,fees,firstDue:draft.firstDue,targetPayment:max??undefined,
      startingBalance:opening,monthlyNet:chosen,monthlyExpenses,additionalIncome:parseMoney(extraIncome)??0,
      additionalExpenses:parseMoney(extraExpense)??0,scheduledPayments};
    return simulatePurchase(input,data);
  }
  const render=(draft:ScenarioDraft,update:(next:ScenarioDraft)=>void,label:string)=>{
    const simulation=calculate(draft);
    const field=(key:keyof ScenarioDraft,caption:string,type='text')=><label key={key}>{caption}<input type={type} inputMode={type==='date'?undefined:'decimal'}
      value={draft[key]} placeholder={key==='price'?'Ex.: 32.500,50':undefined} onChange={e=>update({...draft,[key]:e.target.value})}/></label>;
    return <div className="ai-scenario"><strong>{label}</strong><div className="ai-sim-grid">
      {field('price','Valor da compra')}{field('downPayment','Entrada')}{field('installments','Parcelas')}
      {field('monthlyRate','Juros ao mês (%)')}{field('targetPayment','Parcela desejada')}{field('fees','Tarifas')}{field('firstDue','Primeira parcela','date')}
    </div>{simulation?<><div className="ai-sim-result">
      <span>Parcela <strong>{brl(simulation.installment)}</strong></span><span>Total <strong>{brl(simulation.total)}</strong></span>
      <span>Juros <strong>{brl(simulation.interest)}</strong></span>
      {simulation.maxPrice!==null&&<><span>Compra máxima pela parcela <strong>{brl(simulation.maxPrice)}</strong></span>
        <span>Entrada total necessária <strong>{brl(simulation.neededDown??0)}</strong></span>
        <span>Prazo pela parcela <strong>{simulation.neededMonths===null?'Parcela não amortiza':simulation.neededMonths+' meses'}</strong></span></>}
    </div>
    <details><summary>Impacto mês a mês</summary><div className="table-wrap"><table><thead><tr><th>Mês</th><th>Saídas previstas</th><th>Saldo projetado</th></tr></thead><tbody>
      {simulation.projection.map(row=><tr key={row.month}><td>{row.month.slice(0,7)}</td><td>{brl(row.committed)}</td><td>{row.balance===null?'—':brl(row.balance)}{row.deficit?' · Déficit projetado':''}</td></tr>)}
    </tbody></table></div></details></>:<p>Informe um valor, uma data e de 1 a 360 parcelas.</p>}</div>;
  };
  return <details className="ai-simulator" open={expanded||undefined}><summary><Calculator size={16}/> Simular compra ou financiamento</summary>
    <div className="ai-sim-grid">
      <label>Cenário de renda<select value={mode} onChange={e=>setMode(e.target.value)}><option value="current">Renda líquida atual</option>
        <option value="average">Média histórica</option><option value="conservative">Histórico conservador</option><option value="hypothetical">Renda hipotética</option></select></label>
      {mode==='hypothetical'&&<label>Renda mensal hipotética<input inputMode="decimal" value={ownIncome} onChange={e=>setOwnIncome(e.target.value)}/></label>}
      <label>Saldo inicial da simulação<input inputMode="decimal" value={available}
        placeholder={actualOpening===null?'Não informado':brl(actualOpening)} onChange={e=>setAvailable(e.target.value)}/></label>
      <label>Renda adicional mensal<input inputMode="decimal" value={extraIncome} onChange={e=>setExtraIncome(e.target.value)}/></label>
      <label>Despesas extras mensais<input inputMode="decimal" value={extraExpense} onChange={e=>setExtraExpense(e.target.value)}/></label>
    </div>
    <p>Renda-base {chosen===null?'em aberto':brl(chosen)} · Gastos históricos médios {monthlyExpenses?brl(monthlyExpenses):'em aberto'}</p>
    {!!realizedExtras.length&&<small>Extras já recebidos no mês: {brl(realizedExtras.reduce((total,r)=>total+r.amount,0))}. Entradas futuras podem ser incluídas nas premissas.</small>}
    {(chosen===null||(opening===null&&actualOpening===null)||!monthlyExpenses)&&<p className="muted">Os custos são calculados com os campos preenchidos. Os dados que faltam limitam a avaliação de viabilidade.</p>}
    <div className="ai-compare">{render(first,setFirst,'Cenário A')}{second&&render(second,setSecond,'Cenário B')}</div>
    <button className="secondary" onClick={()=>setSecond(second?undefined:{...first})}>{second?'Fechar comparação':'Comparar outro cenário'}</button>
  </details>;
}

function GoalSimulator({data}:{data:Data}){
  const reserves=data.reserves.filter(r=>r.active);
  const [id,setId]=useState(''),[target,setTarget]=useState(''),[balance,setBalance]=useState(''),[monthly,setMonthly]=useState(''),[months,setMonths]=useState('');
  const goalTarget=parseMoney(target),saved=parseMoney(balance),contribution=parseMoney(monthly),duration=Number(months);
  const goal=goalTarget!==null&&Number.isFinite(goalTarget)&&goalTarget>0&&[saved??0,contribution??0,duration].every(n=>Number.isFinite(n)&&n>=0)?
    simulateGoal(goalTarget,saved??0,contribution??0,duration||undefined):null;
  return <details className="ai-simulator" open><summary><Calculator size={16}/> Simular meta</summary><div className="ai-sim-grid">
    <label>Caixinha<select value={id} onChange={e=>{
      const reserve=reserves.find(r=>r.id===e.target.value);
      setId(e.target.value);if(reserve){setTarget(String(reserve.target));setBalance(String(reserve.balance));setMonthly(String(reserve.monthly));}
    }}><option value="">Meta personalizada</option>{reserves.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    <label>Alvo<input inputMode="decimal" value={target} onChange={e=>setTarget(e.target.value)}/></label>
    <label>Valor já disponível<input inputMode="decimal" value={balance} onChange={e=>setBalance(e.target.value)}/></label>
    <label>Valor mensal a guardar<input inputMode="decimal" value={monthly} onChange={e=>setMonthly(e.target.value)}/></label>
    <label>Prazo desejado (meses)<input inputMode="numeric" value={months} onChange={e=>setMonths(e.target.value)}/></label>
  </div>{goal&&<div className="ai-sim-result"><span>Falta <strong>{brl(goal.missing)}</strong></span><span>Aporte mensal <strong>{brl(goal.monthly)}</strong></span>
    <span>Prazo <strong>{goal.months===0?'Meta alcançada':Number.isFinite(goal.months)?goal.months+' meses':'Informe o aporte ou prazo'}</strong></span></div>}</details>;
}

export default function FinanceAI({company,data,navigate,compact=false,initialPurchase=false,initialGoal=false,income=noIncome,reminders=[]}:{company:string;data?:Data;
  income?:IncomeData;reminders?:Reminder[];navigate:(route:string)=>void;compact?:boolean;initialPurchase?:boolean;initialGoal?:boolean}){
  const qc=useQueryClient();
  const [active,setActive]=useState('');
  const [history,setHistory]=useState(!compact&&window.matchMedia('(min-width:801px)').matches),[search,setSearch]=useState('');
  const [renaming,setRenaming]=useState<Conversation>();
  const [tool,setTool]=useState<'purchase'|'goal'|undefined>(initialPurchase?'purchase':initialGoal?'goal':undefined);
  const [toolMessage,setToolMessage]=useState<string>();
  const [copied,setCopied]=useState('');
  const [text,setText]=useState(''),[busy,setBusy]=useState(false),[consentBusy,setConsentBusy]=useState(false),[testBusy,setTestBusy]=useState(false),[testResult,setTestResult]=useState<AITest>(),[error,setError]=useState('');
  const [settings,setSettings]=useState(false),[firstUse,setFirstUse]=useState(false);
  const messageList=useRef<HTMLDivElement>(null);
  const conversations=useQuery({queryKey:['ai-conversations',company],queryFn:({signal})=>result<Conversation[]>(db.from('ai_conversations').select('id,title,updated_at').eq('company_id',company).order('updated_at',{ascending:false}).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(12000)])))});
  const selected=active;
  const messages=useQuery({queryKey:['ai-messages',selected],enabled:!!selected,queryFn:({signal})=>result<Message[]>(db.from('ai_messages').select('id,role,content,payload,created_at').eq('conversation_id',selected!).order('created_at').abortSignal(AbortSignal.any([signal,AbortSignal.timeout(12000)])))});
  const integration=useQuery({queryKey:['ai-status',company],queryFn:async()=>{
    const {data,error}=await supabase.functions.invoke<AIStatus>('financial-assistant',{timeout:12000,body:{action:'status',companyId:company}});
    if(error)throw error;return data;
  },staleTime:60000,retry:1});
  useEffect(()=>{
    const list=messageList.current;
    if(list)list.scrollTop=list.scrollHeight;
  },[messages.data]);
  const loading=messages.isLoading;
  const provider=integration.data?.provider.active??'native';
  const providerName=({groq:'Groq',gemini:'Gemini',openai:'OpenAI'} as Record<string,string>)[provider]??'Finance';
  const consent=integration.data?.consent;
  const external=provider!=='native'&&!!consent?.external_processing_enabled&&consent.consented_provider===provider;
  async function send(e:FormEvent){
    e.preventDefault();
    if(!text.trim()||busy)return;
    if(provider!=='native'&&!external&&(!consent?.updated_at||consent.external_processing_enabled)){setFirstUse(true);return;}
    await deliver();
  }
  async function deliver(){const message=text.trim();if(!message||busy)return;setBusy(true);setError('');setText('');
    try{const {data:reply,error:invokeError}=await supabase.functions.invoke('financial-assistant',{timeout:55000,body:{action:'chat',companyId:company,conversationId:selected||undefined,message}});
      if(invokeError)throw invokeError;
      if(typeof reply?.conversationId!=='string')throw new Error('Resposta inválida.');
      setActive(reply.conversationId);
      await Promise.all([qc.invalidateQueries({queryKey:['ai-conversations',company]}),qc.invalidateQueries({queryKey:['ai-messages',reply.conversationId]})]);
    }catch(e){
      setText(message);
      const status=e instanceof FunctionsHttpError?e.context.status:0;
      setError(status===401?'Sua sessão expirou. Entre novamente para enviar a mensagem.':
        status===429?'Limite de mensagens atingido. Tente novamente mais tarde.':
        status===502?'O provedor não conseguiu responder. Confira a conexão nas preferências da IA.':
        'Não foi possível enviar a mensagem. Confira a conexão e tente novamente.');
    }finally{setBusy(false);}}
  async function setConsent(enabled:boolean){
    if(consentBusy)return false;setConsentBusy(true);setError('');
    try{const {error}=await supabase.functions.invoke('financial-assistant',{timeout:12000,body:{action:'consent',companyId:company,enabled,provider}});if(error)throw error;await integration.refetch();return true;}
    catch{setError('Não foi possível salvar a preferência da IA. Tente novamente.');return false;}finally{setConsentBusy(false);}
  }
  async function testProvider(){
    if(testBusy)return;setTestBusy(true);setTestResult(undefined);setError('');
    try{const {data,error}=await supabase.functions.invoke<AITest>('financial-assistant',{timeout:55000,body:{action:'test',companyId:company}});if(error)throw error;if(!data?.ok)throw new Error('Teste inválido.');setTestResult(data);}
    catch(e){const status=e instanceof FunctionsHttpError?e.context.status:0;setError(status===429?'A cota do provedor foi atingida.':status===503?'A chave do provedor não está configurada.':'O teste do provedor falhou.');}finally{setTestBusy(false);}
  }
  async function remove(id:string){
    if(!confirm('Excluir esta conversa?'))return;
    setError('');
    try{
      await result(db.from('ai_conversations').delete().eq('company_id',company).eq('id',id).select('id').single());
      if(selected===id)setActive('');
      await qc.invalidateQueries({queryKey:['ai-conversations',company]});
    }catch{setError('Não foi possível excluir a conversa. Tente novamente.');}
  }
  async function copy(message:Message){
    const {metrics,table}=message.payload??{};
    const content=[message.content,...(metrics??[]).map(metric=>metric.label+': '+metric.value),
      ...(table?[table.headers.join('\t'),...table.rows.map(row=>row.join('\t'))]:[])];
    try{await navigator.clipboard.writeText(content.join('\n'));setCopied(message.id);}
    catch{setError('Não foi possível copiar a resposta.');}
  }
  const shown=conversations.data?.filter(c=>c.title.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')));
  function switchConversation(id:string){setActive(id);setError('');setCopied('');setTool(undefined);setToolMessage(undefined);if(compact)setHistory(false);}
  return <div className={'finance-ai ai-refined'+(compact?' compact':'')+(history?' has-history':'')}>
    {history&&<aside className="ai-history" aria-label="Histórico de conversas">
      <button className="secondary" disabled={busy} onClick={()=>switchConversation('')}><MessageSquarePlus size={16}/> Nova conversa</button>
      <input aria-label="Buscar conversas" placeholder="Buscar conversas" value={search} onChange={e=>setSearch(e.target.value)}/>
      {conversations.isLoading&&<small role="status">Carregando histórico…</small>}
      {shown?.map(c=><div className="ai-history-item" key={c.id} aria-current={c.id===selected?'true':undefined}>
        <button className="text" title={c.title} disabled={busy} onClick={()=>switchConversation(c.id)}>{c.title}</button>
        <details><summary className="icon" aria-label={'Ações de '+c.title}><Ellipsis size={16}/></summary>
          <div className="ai-history-actions"><button className="text" disabled={busy} onClick={e=>{e.currentTarget.closest('details')!.open=false;setError('');setRenaming(c);}}>Renomear</button>
            <button className="text danger" disabled={busy} onClick={()=>void remove(c.id)}>Excluir</button></div>
        </details></div>)}
      {shown?.length===0&&<small>{search?'Nenhuma conversa encontrada.':'Nenhuma conversa.'}</small>}
    </aside>}
    <section className={'ai-chat'+(!selected?' ai-chat-home':'')}>
      <header className="ai-chat-bar"><button className="icon" type="button" aria-expanded={history}
        aria-label={history?'Recolher histórico':'Mostrar histórico'} onClick={()=>setHistory(!history)}>{history?<PanelLeftClose size={17}/>:<PanelLeftOpen size={17}/>}</button>
        <span>{conversations.data?.find(c=>c.id===selected)?.title??'Finance AI'}</span><button className="icon ai-settings-button" aria-label="Preferências da IA" title="Preferências da IA" onClick={()=>{setSettings(true);setError('');}}><Settings2 size={17}/></button></header>
      {conversations.isError&&<div className="ai-feedback" role="alert"><p>Não foi possível carregar o histórico.</p>
        <button className="secondary" onClick={()=>void conversations.refetch()}>Tentar novamente</button></div>}
      {loading?<p className="ai-feedback" role="status">Carregando conversas…</p>:
      messages.isError?<div className="ai-feedback" role="alert"><p>Não foi possível carregar esta conversa.</p>
        <button className="secondary" onClick={()=>void messages.refetch()}>Tentar novamente</button></div>:
      !selected?<div className="ai-welcome"><Sparkles size={24}/><h2>Como posso ajudar com suas finanças?</h2></div>:
        <div className="ai-messages" ref={messageList}>{messages.data?.length?messages.data.map(m=><article key={m.id} className={m.role}>
          <small>{m.role==='user'?'Você':'Finance AI'}</small><MarkdownText text={m.content}/>{m.payload?.metrics&&<div className="ai-metrics">{m.payload.metrics.map(x=><span key={x.label}><small>{x.label}</small><strong>{x.value}</strong></span>)}</div>}
          {m.payload?.table&&<div className="table-wrap"><table><thead><tr>{m.payload.table.headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{m.payload.table.rows.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>}
          {m.role==='assistant'&&<div className="ai-response-actions">
            {m.payload?.links?.map(l=><button key={l.route} className="text" onClick={()=>{
              if(data&&(l.route==='finance-ai/compra'||l.route==='finance-ai/meta')){
                setTool(undefined);setToolMessage(toolMessage===m.id?undefined:m.id);
              }
              else navigate(l.route);
            }}>{l.label}</button>)}
            <button className="subtle" onClick={()=>void copy(m)}><Copy size={14}/>{copied===m.id?'Resposta copiada':'Copiar resposta'}</button>
          </div>}{data&&toolMessage===m.id&&(m.payload?.links?.some(l=>l.route==='finance-ai/meta')?<GoalSimulator data={data}/>:
            <PurchaseSimulator {...{data,income,reminders}} expanded
              hint={messages.data?.filter(item=>item.role==='user'&&item.created_at<=m.created_at).at(-1)?.content}/>)}</article>):<Empty title="Comece uma conversa">Escreva sua pergunta.</Empty>}</div>}
      {tool&&data&&<div className="ai-active-tool"><button className="text" onClick={()=>setTool(undefined)}>Fechar simulador</button>
        {tool==='purchase'?<PurchaseSimulator {...{data,income,reminders}} expanded/>:<GoalSimulator data={data}/>}</div>}
      {error&&!renaming&&!settings&&!firstUse&&<p className="error ai-feedback" role="alert">{error}</p>}
      <div className="ai-input-area">
        <form className="ai-composer" onSubmit={send} aria-busy={busy}>
          <textarea aria-label="Pergunta para o Finance AI" maxLength={integration.data?.limits.message_chars??12000} rows={1} value={text} disabled={busy}
            onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}
            placeholder="Pergunte sobre seu financeiro…"/>
          <button className="primary" aria-label={busy?'Enviando mensagem':'Enviar mensagem'} disabled={loading||busy||integration.isPending||!text.trim()}>{busy?<LoaderCircle className="spin" size={17}/>:<Send size={17}/>}</button>
        </form>
        {!selected&&<div className="ai-suggestions">{['Simular uma compra','Simular financiamento','Planejar uma meta','Quanto posso gastar?','Analisar meu orçamento'].map((label,i)=><button
          className="secondary" key={label} disabled={busy} onClick={()=>{if(data&&i<3)setTool(i===2?'goal':'purchase');else setText(label);}}>{label}</button>)}</div>}
        <div className="ai-privacy-note" role="status">{busy?<><LoaderCircle className="spin" size={13}/> Preparando resposta…</>:
          integration.isError?'Status da integração indisponível':external?providerName+' · '+integration.data?.provider.model:'Modo local · Finance'}</div>
      </div>
      {(settings||firstUse)&&<Modal title={firstUse?'Como deseja conversar?':'Preferências da IA'} onClose={()=>{if(!consentBusy){setSettings(false);setFirstUse(false);}}}>
        <div className="dialog-form ai-preferences">
          {firstUse?<><p>O {providerName} pode responder perguntas livres e fazer simulações. Ao continuar, você permite o envio da conversa e dos dados consultados pelas ferramentas ao provedor.</p>
            <p className="muted">A escolha fica salva neste espaço. Você pode alterá-la nas preferências da IA.</p>
            <footer>{[false,true].map(enabled=><button key={String(enabled)} disabled={consentBusy} className={enabled?'primary':'secondary'} onClick={async()=>{
              if(await setConsent(enabled)){setFirstUse(false);await deliver();}
            }}>{enabled?'Enviar com '+providerName:'Enviar em modo local'}</button>)}</footer></>:
            <><p>{integration.data?.provider.configured===false?'O provedor selecionado precisa de uma chave nos Secrets do Supabase.':provider==='native'?'O modo local responde consultas financeiras com os dados deste espaço.':providerName+' · '+integration.data?.provider.model}</p>
            {provider!=='native'&&<label className="ai-permission"><input type="checkbox" checked={external} disabled={consentBusy} onChange={e=>void setConsent(e.target.checked)}/>
              Permitir que {providerName} processe a conversa e os dados consultados</label>}
            <button className="secondary" disabled={testBusy||integration.isPending} onClick={()=>void testProvider()}>{testBusy?'Testando…':'Testar conexão'}</button>
            {testResult&&<p role="status">Conexão confirmada · {testResult.provider} · {testResult.model} · {testResult.latency_ms} ms</p>}</>}
          {error&&<p className="error" role="alert">{error}</p>}
        </div>
      </Modal>}
      {renaming&&<Modal title="Renomear conversa" onClose={()=>{setRenaming(undefined);setError('');}}><form className="dialog-form" onSubmit={async e=>{
        e.preventDefault();const title=String(new FormData(e.currentTarget).get('title')).trim();if(!title)return;
        setError('');try{await result(db.from('ai_conversations').update({title}).eq('company_id',company).eq('id',renaming.id).select('id').single());
          await qc.invalidateQueries({queryKey:['ai-conversations',company]});setRenaming(undefined);
        }catch{setError('Não foi possível renomear a conversa.');}
      }}><label className="field">Título<input name="title" maxLength={120} required autoFocus defaultValue={renaming.title}/></label>
        {error&&<p className="error" role="alert">{error}</p>}<footer><button className="primary">Salvar título</button></footer></form></Modal>}
    </section></div>;
}
