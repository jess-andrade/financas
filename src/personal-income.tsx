import {useRef,useState,type FormEvent} from 'react';
import {Plus} from 'lucide-react';
import {brl,db,fmtDate,lastDay,monthLabel,result,shifted,today,type Data,type Title} from './data';
import {FinancialChart} from './financial-chart';
import {actualReceipts,asNumber,monthsIn,parseMoney,recordedSalaryRows,sourceForecast,termAt,type IncomeData,type IncomeHistory,type IncomeSource,type IncomeTerm} from './income-model';
import {Empty,Modal,Panel,Table,type Range} from './ui';
import {accountingRules,type SalaryDeduction} from '../supabase/functions/financial-assistant/salary.ts';

export const incomeLabels={fixed:'Salário mensal fixo',hourly:'Remuneração por hora',variable:'Renda variável',recurring:'Outra renda recorrente'};
const shown=(value:number|string|null|undefined)=>value==null?'—':brl(value);
const inputMoney=(value:number|string|null|undefined)=>value==null?'':new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value));
const errorMessage=(e:unknown)=>e instanceof Error?e.message:'Não foi possível salvar.';

export function SalaryComposition({forecasts,onSettings}:{forecasts:ReturnType<typeof sourceForecast>;onSettings?:()=>void}){
  if(!forecasts.length)return null;
  return <Panel title="Composição da remuneração" action={onSettings&&<button className="secondary" onClick={onSettings}>Editar fonte no perfil</button>}>
    <div className="salary-compositions padded">{forecasts.map(item=><article key={item.source.id} className="income-card">
      <div className="row-actions"><strong>{item.source.name}</strong><small>{item.origin}</small></div>
      <div className="salary-values">
        <span>Bruto previsto<strong>{shown(item.gross)}</strong></span><span>Descontos previstos<strong>{shown(item.projected.total)}</strong></span>
        <span>Líquido previsto<strong>{shown(item.net)}</strong></span>
      </div>
      {item.recorded.gross!==null&&<small>Horas registradas · bruto {shown(item.recorded.gross)} · líquido estimado {shown(item.recorded.net)}</small>}
      {item.projected.discounts.length>0&&<details><summary>Detalhar descontos</summary>
        {item.projected.discounts.map((r,i)=><div className="salary-deduction-line" key={r.name+i}><span>{r.name}{r.kind==='percent'?' · '+r.value.toLocaleString('pt-BR')+'%':''}</span>
          <strong>{brl(r.amount)}</strong></div>)}</details>}
      {item.shared?.gross!=null&&<small title={'Revisão '+item.shared.revision}>{item.shared.closed?'Contabilidade fechada':item.shared.deductions_checked?'Descontos conferidos':'Contabilidade em conferência'}
        {' · bruto '+brl(item.shared.gross)+' · líquido '+shown(item.shared.net)}</small>}
    </article>)}</div>
  </Panel>;
}

export function MoneyCell({value,label,save,percent=false}:{value:number|string|null;label:string;percent?:boolean;save?:(value:number|null)=>Promise<unknown>}){
  const [draft,setDraft]=useState<string>(),[status,setStatus]=useState(''),writing=useRef(false);
  async function write(){
    if(draft===undefined||!save||writing.current)return;
    const next=parseMoney(draft);
    if(next!==null&&(!Number.isFinite(next)||next<0||next>999999999999.99)){setStatus('Valor inválido');return;}
    if(next===asNumber(value)){setDraft(undefined);setStatus('');return;}
    setStatus('Salvando…');writing.current=true;
    try{await save(next);setDraft(undefined);setStatus('Salvo');}
    catch(e){setStatus(errorMessage(e));}
    finally{writing.current=false;}
  }
  return <span className="money-cell">{draft!==undefined?<input autoFocus value={draft} inputMode="decimal" aria-label={label}
    onChange={e=>setDraft(e.target.value)} onBlur={()=>void write()} onKeyDown={e=>{
      if(e.key==='Enter'){e.preventDefault();void write();}
      if(e.key==='Escape'){e.preventDefault();setDraft(undefined);setStatus('');}
    }}/>:save?<button className="text" title={'Editar '+label} onClick={()=>{setDraft(inputMoney(value));setStatus('');}}>
      {percent&&value!==null?Number(value).toLocaleString('pt-BR')+'%':shown(value)}</button>:shown(value)}
    {status&&<small role="status">{status}</small>}</span>;
}

function MonthlyIncome({company,source,income,month,close,refresh}:{company:string;source:IncomeSource;income:IncomeData;month:string;
  close:()=>void;refresh:()=>Promise<unknown>}){
  const [selected,setSelected]=useState<string[]>([]),[target,setTarget]=useState(month.slice(0,7));
  const [status,setStatus]=useState(''),[busy,setBusy]=useState(false);
  const [ruleMonth,setRuleMonth]=useState<string>(),[rules,setRules]=useState<SalaryDeduction[]>([]);
  const rows=income.terms.filter(t=>t.source_id===source.id&&t.mode==='hourly'&&t.month_only).sort((a,b)=>b.effective.localeCompare(a.effective));
  const current=target+'-01';
  const patchOf=(base:IncomeTerm)=>({hourly:base.hourly,percent_deduction:base.percent_deduction,fixed_deduction:base.fixed_deduction,
    deduction_rules:base.deduction_rules??[],deduction_origin:base.deduction_origin??'manual',override_shared:base.override_shared??false});
  function override(t:IncomeTerm){
    const shared=income.accounting?.find(row=>row.source_id===source.id&&row.competence===t.effective&&!t.override_shared);
    return shared?{override_shared:true,deduction_origin:'manual',percent_deduction:shared.tax_rate,fixed_deduction:0,
      deduction_rules:accountingRules(shared).filter(r=>r.name!=='Imposto')}:{override_shared:true,deduction_origin:'manual'};
  }
  async function save(months:string[],fields:Record<string,unknown>){
    await result(db.rpc('save_income_months',{c:company,source:source.id,months,fields}));await refresh();
  }
  async function run(task:()=>Promise<unknown>){
    if(busy)return;setBusy(true);setStatus('Salvando…');
    try{await task();setStatus('Salvo');}catch(e){setStatus(errorMessage(e));}finally{setBusy(false);}
  }
  return <Modal title={'Valores mensais · '+source.name} onClose={()=>{if(!busy)close();}} side>
    <div className="dialog-form">
      <div className="row-actions">
        <label className="filter">Competência<input type="month" value={target} onChange={e=>{if(e.target.value)setTarget(e.target.value);}}/></label>
        <button className="secondary" disabled={busy||rows.some(r=>r.effective===current)} onClick={()=>void run(()=>save([current],{}))}>Adicionar mês</button>
        <button className="secondary" disabled={busy} onClick={()=>void run(async()=>{
          const previous=termAt(income,source.id,lastDay(shifted(current,-1)));
          if(!previous||previous.mode!=='hourly')throw new Error('O mês anterior não tem configuração por hora.');
          await save([current],patchOf(previous));
        })}>Copiar mês anterior</button>
        <button className="secondary" disabled={busy||!selected.length} onClick={()=>void run(async()=>{
          const base=termAt(income,source.id,lastDay(current));
          if(!base||base.mode!=='hourly')throw new Error('Selecione uma competência com valores para copiar.');
          await save(selected,patchOf(base));
        })}>Aplicar aos meses marcados</button>
      </div>
      <Table headers={['','Mês','Ano','Valor/hora','Imposto','Outros fixos','Ações']} rows={rows.map(row=>{
        const applied=income.accounting?.find(a=>a.source_id===source.id&&a.competence===row.effective&&!row.override_shared);
        const monthName=new Intl.DateTimeFormat('pt-BR',{month:'long',timeZone:'UTC'}).format(new Date(row.effective));
        return [<input type="checkbox" aria-label={'Marcar '+monthLabel(row.effective)} checked={selected.includes(row.effective)}
          onChange={e=>setSelected(list=>e.target.checked?[...list,row.effective]:list.filter(day=>day!==row.effective))}/>,
          monthName,row.effective.slice(0,4),
          <MoneyCell value={row.hourly} label="valor por hora" save={value=>save([row.effective],{hourly:value})}/>,
          <MoneyCell value={applied?.tax_rate??row.percent_deduction} label="imposto" percent
            save={value=>save([row.effective],{...override(row),percent_deduction:value??0})}/>,
          <MoneyCell value={row.fixed_deduction} label="outros descontos fixos" save={value=>save([row.effective],{...override(row),fixed_deduction:value??0})}/>,
          <div className="row-actions"><button className="subtle" onClick={()=>{
            setRuleMonth(row.effective);setRules(applied?accountingRules(applied).filter(r=>r.name!=='Imposto'):[...(row.deduction_rules??[])]);
          }}>Descontos</button>
            {row.override_shared&&source.shared_company_id&&<button className="subtle" onClick={()=>void run(()=>save([row.effective],{override_shared:false}))}>Usar contabilidade</button>}
            <button className="subtle" title="Remove somente a configuração desta competência" onClick={()=>void run(async()=>{
              await result(db.from('income_terms').delete().eq('company_id',company).eq('source_id',source.id).eq('effective',row.effective).eq('month_only',true).select('effective').single());
              await refresh();
            })}>Restaurar padrão</button></div>,
        ];
      })}/>
      {source.shared_company_id&&<p>Os descontos da contabilidade têm prioridade até que você grave uma regra manual para o mês. Restaurar o padrão remove a regra mensal.</p>}
      {status&&<p role="status">{status}</p>}
      {ruleMonth&&<section className="salary-rule-list"><h3>Descontos · {monthLabel(ruleMonth)}</h3>
        {rules.map((rule,i)=><div className="salary-rule" key={i}>
          <label className="field">Nome<input value={rule.name} maxLength={100} onChange={e=>setRules(list=>list.map((r,j)=>i===j?{...r,name:e.target.value}:r))}/></label>
          <label className="field">Tipo<select value={rule.kind} onChange={e=>setRules(list=>list.map((r,j)=>i===j?{...r,kind:e.target.value as SalaryDeduction['kind']}:r))}>
            <option value="fixed">Fixo</option><option value="percent">Percentual</option></select></label>
          <label className="field">Valor<input type="number" min={0} step=".01" value={rule.value} onChange={e=>setRules(list=>list.map((r,j)=>i===j?{...r,value:Number(e.target.value)}:r))}/></label>
          <label className="row-actions"><input type="checkbox" checked={rule.active!==false}
            onChange={e=>setRules(list=>list.map((r,j)=>i===j?{...r,active:e.target.checked}:r))}/> Ativo</label>
          <label className="field">Início opcional<input type="month" value={rule.starts_on?.slice(0,7)??''} onChange={e=>setRules(list=>list.map((r,j)=>i===j?{...r,starts_on:e.target.value?e.target.value+'-01':undefined}:r))}/></label>
          <label className="field">Fim opcional<input type="month" value={rule.ends_on?.slice(0,7)??''} onChange={e=>setRules(list=>list.map((r,j)=>i===j?{...r,ends_on:e.target.value?e.target.value+'-01':undefined}:r))}/></label>
        </div>)}
        <div className="row-actions"><button className="secondary" onClick={()=>setRules(list=>[...list,{name:'',kind:'fixed',value:0}])}>Adicionar desconto</button>
          <button className="primary" disabled={busy} onClick={()=>void run(async()=>{
            const base=rows.find(r=>r.effective===ruleMonth);
            if(!base||rules.some(r=>!r.name.trim()||(r.starts_on&&r.ends_on&&r.starts_on>r.ends_on)))throw new Error('Revise nomes e datas dos descontos.');
            await save([ruleMonth],{...override(base),deduction_rules:rules});setRuleMonth(undefined);
          })}>Salvar descontos</button></div>
      </section>}
    </div>
  </Modal>;
}

export async function updateIncomeHistory(company:string,row:IncomeHistory,field:'gross'|'net'|'hourly',next:number|null){
  const saved=await result<{revision:number}|null>(db.from('income_history').update({[field]:next}).eq('company_id',company)
    .eq('source_id',row.source_id).eq('competence',row.competence).eq('revision',row.revision).select('revision').maybeSingle());
  if(!saved)throw new Error('O registro foi alterado em outra sessão. Atualize para tentar novamente.');
}

export function IncomeReceiptEditor({company,month,income,data,refresh,close,source,existing}:{company:string;month:string;income:IncomeData;data:Data;
  refresh:()=>Promise<unknown>;close:()=>void;source?:string;existing?:Title}){
  const options=sourceForecast(income,month,data.work);
  const [id,setId]=useState(source??existing?.income_source_id??options[0]?.source.id??'');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const selected=options.find(item=>item.source.id===id);
  const selectedSource=income.sources.find(item=>item.id===id);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy)return;
    const f=new FormData(event.currentTarget),amount=parseMoney(String(f.get('amount'))),due=String(f.get('day'));
    if(!id||amount===null||!Number.isFinite(amount)||amount<=0||due>today()){setError('Informe uma fonte, valor positivo e data até hoje.');return;}
    if(!existing&&!selected){setError('Não há vigência aplicável à competência.');return;}
    setBusy(true);setError('');
    try{
      if(existing)await result(db.from('titles').update({amount,due}).eq('company_id',company).eq('id',existing.id).eq('income_source_id',id).select('id').single());
      else await result(db.from('titles').insert({company_id:company,income_source_id:id,title:selectedSource?.name??'Remuneração',direction:'in',
        competence:month,due,amount,origin:selected?.term.mode==='variable'?'income_variable':'income_recurring'}));
      await refresh();close();
    }catch(e){setError(errorMessage(e).includes('income_month_receipt')?'Recebimento já confirmado nesta competência.':errorMessage(e));}
    finally{setBusy(false);}
  }
  return <Modal title={existing?'Editar recebimento':'Confirmar recebimento'} onClose={()=>{if(!busy)close();}}>
    <form className="dialog-form" onSubmit={e=>void submit(e)}>
      <p>{monthLabel(month)}</p>
      {existing?<p>{selectedSource?.name??existing.title}</p>:<label className="field">Fonte de renda<select value={id} onChange={e=>{setId(e.target.value);setError('');}}>
        <option value="">Selecione</option>{options.map(item=><option key={item.source.id} value={item.source.id}>{item.source.name}</option>)}</select></label>}
      <label className="field">Valor efetivamente recebido<input key={id} name="amount" inputMode="decimal" required defaultValue={inputMoney(existing?.amount??selected?.net)}/></label>
      <label className="field">Data do recebimento<input name="day" type="date" max={today()} required defaultValue={existing?.due??today()}/></label>
      {selected&&selected.net===null&&<small>Informe o valor recebido. O líquido previsto está em aberto.</small>}
      {error&&<p className="error" role="alert">{error}</p>}<footer><button className="primary" disabled={busy}>{busy?'Salvando…':'Salvar recebimento'}</button></footer>
    </form>
  </Modal>;
}

export function IncomeSources({company,income,data,month,refresh,writable,legacy}:{company:string;income:IncomeData;data:Data;month:string;
  refresh:()=>Promise<unknown>;writable:boolean;legacy?:React.ReactNode}){
  const [editor,setEditor]=useState<{source?:IncomeSource;newTerm:boolean}>();
  const [mode,setMode]=useState<IncomeTerm['mode']>('fixed'),[status,setStatus]=useState(''),[busy,setBusy]=useState(false);
  const [view,setView]=useState(''),[confirm,setConfirm]=useState<string>();
  const [monthly,setMonthly]=useState<IncomeSource>();
  const current=editor?.source&&termAt(income,editor.source.id,'9999-12-31');
  const forecasts=sourceForecast(income,month,data.work);
  function edit(source?:IncomeSource,newTerm=true){
    setStatus('');setMode((source&&termAt(income,source.id,'9999-12-31')?.mode)||'fixed');setEditor({source,newTerm});
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!editor||busy)return;
    const f=new FormData(event.currentTarget),get=(key:string)=>String(f.get(key)??'').trim();
    const money=(key:string)=>{const value=parseMoney(get(key));if(value!==null&&(!Number.isFinite(value)||value<0))throw new Error('Revise os valores monetários.');return value;};
    setBusy(true);setStatus('');
    try{
      const details={name:get('name'),starts_on:get('starts'),ends_on:get('ends')||null,active:f.has('active')};
      const term=editor.newTerm?{effective:editor.source?get('effective'):details.starts_on,mode,
        gross:mode==='fixed'?money('gross'):null,net:mode==='hourly'?null:money('net'),hourly:mode==='hourly'?money('hourly'):null,
        overtime:mode==='hourly'?money('overtime'):null,fixed_deduction:money('fixed')??0,percent_deduction:money('percent')??0,
        payday:get('payday')?Number(get('payday')):null,interval_months:get('interval')?Number(get('interval')):1,
        start_time:get('startTime')||null,end_time:get('endTime')||null,break_minutes:mode==='hourly'?Number(get('pause')):null,
        weekdays:mode==='hourly'?f.getAll('weekday').reduce((acc,n)=>acc|Number(n),0):null}:null;
      await result(db.rpc('save_income_source',{c:company,source:editor.source?.id??crypto.randomUUID(),details,term}));
      await refresh();setEditor(undefined);setStatus('Fonte salva.');
    }catch(e){setStatus(errorMessage(e));}finally{setBusy(false);}
  }
  return <>
    <Panel title="Fontes de renda" action={writable&&<button className="primary" onClick={()=>edit()}><Plus size={16}/> Nova fonte de renda</button>}>
      <div className="income-cards padded">{income.sources.map(source=>{
        const terms=income.terms.filter(t=>t.source_id===source.id).sort((a,b)=>b.effective.localeCompare(a.effective));
        const term=termAt(income,source.id,today())??terms[0],forecast=forecasts.find(f=>f.source.id===source.id);
        return <article key={source.id} className="income-card"><strong>{source.name}</strong>
          <small>{term?incomeLabels[term.mode]:'Histórico informado'} · {source.active?'Ativa':'Inativa'}</small>
          <p>{forecast?.net!=null?brl(forecast.net)+' líquidos previstos':term?.hourly?brl(term.hourly)+' por hora':forecast?.gross!=null?brl(forecast.gross)+' brutos · líquido em aberto':'—'}</p>
          <small>{fmtDate(source.starts_on)}{source.ends_on?' a '+fmtDate(source.ends_on):''}{term?.payday?' · dia '+term.payday:''}</small>
          <div className="row-actions">{writable&&<><button className="subtle" onClick={()=>edit(source,false)}>Editar</button>
            <button className="subtle" onClick={()=>edit(source)}>Nova vigência</button>
            {terms.some(t=>t.mode==='hourly')&&<button className="secondary" onClick={()=>setMonthly(source)}>Configurar valores mensais</button>}
            {forecast&&month<=today()&&<button className="subtle" onClick={()=>setConfirm(source.id)}>Confirmar recebimento</button>}</>}
            <button className="subtle" onClick={()=>setView(view===source.id?'':source.id)}>Histórico</button></div>
          {view===source.id&&<div className="income-term-list">{terms.map(t=><p key={t.effective+Boolean(t.month_only)}>{fmtDate(t.effective)} · {t.month_only?'Configuração mensal':incomeLabels[t.mode]} · {shown(t.net??t.hourly??t.gross)}</p>)}
            <p>{income.history.filter(row=>row.source_id===source.id).length} competências no histórico de remuneração.</p></div>}
        </article>;
      })}</div>
      {!income.sources.length&&!legacy&&<Empty title="Nenhuma fonte cadastrada"/>}
      {!editor&&status&&<p className="padded" role="status">{status}</p>}
    </Panel>
    {legacy&&<details className="history-alert"><summary>Configuração de remuneração anterior</summary>{legacy}</details>}
    {editor&&<Modal title={editor.source?(editor.newTerm?'Nova vigência':'Editar fonte de renda'):'Nova fonte de renda'} onClose={()=>{if(!busy)setEditor(undefined);}}>
      <form className="dialog-form" onSubmit={e=>void submit(e)}>
        <label className="field">Nome da fonte<input name="name" maxLength={120} required defaultValue={editor.source?.name}/></label>
        <div className="fields-2"><label className="field">Início da fonte<input name="starts" type="date" required defaultValue={editor.source?.starts_on??today()}/></label>
          <label className="field">Encerramento (opcional)<input name="ends" type="date" defaultValue={editor.source?.ends_on??''}/></label></div>
        <label className="row-actions"><input type="checkbox" name="active" defaultChecked={editor.source?.active??true}/> Fonte ativa</label>
        {editor.newTerm&&<>
          {editor.source&&<label className="field">Início da vigência<input type="date" name="effective" required defaultValue={today()} min={editor.source.starts_on}/></label>}
          <div className="fields-2"><label className="field">Tipo<select value={mode} onChange={e=>setMode(e.target.value as IncomeTerm['mode'])}>
            {Object.entries(incomeLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
            <label className="field">Dia habitual<input type="number" name="payday" min={1} max={31} defaultValue={current?.payday??undefined}/></label></div>
          {mode==='fixed'&&<label className="field">Valor bruto (opcional)<input name="gross" inputMode="decimal" defaultValue={inputMoney(current?.gross)}/></label>}
          {mode!=='hourly'&&<label className="field" key={mode}>{mode==='variable'?'Estimativa mensal (opcional)':mode==='recurring'?'Valor previsto':'Valor líquido (opcional se o bruto for informado)'}
            <input name="net" inputMode="decimal" required={mode==='recurring'} defaultValue={inputMoney(current?.net)}/></label>}
          {mode==='recurring'&&<label className="field">Repetir a cada quantos meses<input type="number" name="interval" required min={1} max={12} defaultValue={current?.interval_months??1}/></label>}
          {mode==='hourly'&&<><div className="fields-2">
            <label className="field">Valor da hora<input name="hourly" inputMode="decimal" required defaultValue={inputMoney(current?.hourly)}/></label>
            <label className="field">Valor da hora adicional<input name="overtime" inputMode="decimal" defaultValue={inputMoney(current?.overtime)}/></label>
            <label className="field">Entrada<input type="time" name="startTime" required defaultValue={current?.start_time?.slice(0,5)??'08:00'}/></label>
            <label className="field">Saída<input type="time" name="endTime" required defaultValue={current?.end_time?.slice(0,5)??'17:00'}/></label>
            <label className="field">Intervalo em minutos<input type="number" name="pause" required min="0" max="1439" defaultValue={current?.break_minutes??60}/></label>
          </div><fieldset><legend>Dias habituais</legend><div className="day-checks">{['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map((d,i)=>
            <label key={d}><input name="weekday" type="checkbox" value={1<<i} defaultChecked={Boolean((current?.weekdays??62)&(1<<i))}/>{d}</label>)}</div></fieldset></>}
          {(mode==='fixed'||mode==='hourly')&&<div className="fields-2"><label className="field">Desconto fixo<input name="fixed" inputMode="decimal" defaultValue={inputMoney(current?.fixed_deduction)}/></label>
            <label className="field">Desconto percentual<input name="percent" inputMode="decimal" defaultValue={inputMoney(current?.percent_deduction)}/></label></div>}
        </>}
        {status&&<p className="error" role="alert">{status}</p>}<footer><button className="primary" disabled={busy}>{busy?'Salvando…':'Salvar fonte'}</button></footer>
      </form>
    </Modal>}
    {confirm&&<IncomeReceiptEditor {...{company,month,income,data,refresh}} source={confirm} close={()=>setConfirm(undefined)}/>}
    {monthly&&<MonthlyIncome {...{company,income,month,refresh}} source={monthly} close={()=>setMonthly(undefined)}/>}
  </>;
}

export function RemunerationHistory({company,income,refresh,writable,data,period,sourceFilter}:{company:string;income:IncomeData;refresh:()=>Promise<unknown>;
  writable:boolean;data:Data;period:Range;sourceFilter?:string}){
  const [year,setYear]=useState(period.end.slice(0,4)),[source,setSource]=useState('');
  const [error,setError]=useState(''),[adding,setAdding]=useState(false);
  const [discounts,setDiscounts]=useState<{name:string;items:[string,number][]}>();
  const options=[...new Set(monthsIn(period).map(m=>m.slice(0,4)))].reverse();
  const activeYear=options.includes(year)?year:options[0]??today().slice(0,4);
  const activeSource=sourceFilter||source;
  const months=monthsIn(period).filter(m=>m.startsWith(activeYear));
  const show=(r:{competence:string;source_id:string})=>months.includes(r.competence)&&(!activeSource||activeSource===r.source_id);
  const rows=income.history.filter(show).sort((a,b)=>a.competence.localeCompare(b.competence));
  const recorded=recordedSalaryRows(income,months,data.work).filter(show);
  const shared=(income.accounting??[]).filter(show);
  const receipts=actualReceipts(data,{start:'1900-01-01',end:today()}).records;
  const received=(r:{competence:string;source_id:string})=>{
    const records=receipts.filter(item=>item.title.income_source_id===r.source_id&&item.title.competence===r.competence);
    return records.length?records.reduce((total,item)=>total+item.amount,0):null;
  };
  const isSame=(a:{competence:string;source_id:string},b:{competence:string;source_id:string})=>a.competence===b.competence&&a.source_id===b.source_id;
  const primary=[...rows,...shared.filter(r=>r.closed&&!rows.some(h=>isSame(h,r))),...recorded.filter(r=>
    !rows.some(h=>isSame(h,r))&&!shared.some(s=>s.closed&&isSame(s,r)))];
  const points=months.map(month=>{
    const items=primary.filter(h=>h.competence===month);
    return {month,values:(['gross','net'] as const).map(key=>items.some(h=>h[key]!==null)?items.reduce((n,h)=>n+Number(h[key]??0),0):null)};
  });
  const net=points.flatMap(p=>p.values[1]===null?[]:[p.values[1]]);
  const average=net.length?net.reduce((n,v)=>n+v,0)/net.length:null;
  const evolution=net.length>1&&net[0]>0?(net.at(-1)!/net[0]-1)*100:null;
  const sourceName=(id:string)=>income.sources.find(s=>s.id===id)?.name??'—';
  const salaryHistory=(row:IncomeHistory,field:'gross'|'net'|'hourly')=><MoneyCell key={field} label={field==='gross'?'bruto':field==='net'?'líquido':'valor por hora'}
    value={row[field]} save={writable?async next=>{await updateIncomeHistory(company,row,field,next);await refresh();}:undefined}/>;
  const breakdown=(name:string,items:[string,number][])=>items.length?<button className="text" onClick={()=>setDiscounts({name,items})}>
    {brl(items.reduce((total,[,amount])=>total+amount,0))}</button>:'—';
  return <Panel title="Histórico de remuneração" action={writable&&income.sources.length>0&&<button className="secondary" onClick={()=>{setAdding(true);setError('');}}>Adicionar registro</button>}>
    <div className="row-actions padded"><label className="filter">Ano<select value={activeYear} onChange={e=>setYear(e.target.value)}>
      {options.map(y=><option key={y}>{y}</option>)}</select></label>
      <label className="filter">Fonte<select value={activeSource} disabled={Boolean(sourceFilter)} onChange={e=>setSource(e.target.value)}><option value="">Todas</option>{income.sources.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label></div>
    <div className="summary-strip personal-kpis">
      <div><span>Média líquida mensal</span><strong>{shown(average)}</strong></div><div><span>Maior valor líquido</span><strong>{shown(net.length?Math.max(...net):null)}</strong></div>
      <div><span>Evolução líquida</span><strong>{evolution===null?'—':evolution.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%'}</strong></div>
    </div>
    <FinancialChart rows={points} labels={['Bruto','Líquido']} palette={['gross','net']} line/>
    <Table sticky headers={['Competência','Fonte','Valor/hora','Horas','Bruto','Descontos','Líquido','Recebido','Origem']} rows={[
      ...rows.map(row=>[monthLabel(row.competence),sourceName(row.source_id),salaryHistory(row,'hourly'),
        row.origin!=='manual'&&income.historicalHours?.[row.competence]!=null?income.historicalHours[row.competence]+' h':'—',salaryHistory(row,'gross'),
        breakdown(monthLabel(row.competence),Object.entries(row.deductions).filter(([,v])=>v!==null)),salaryHistory(row,'net'),shown(received(row)),
        <span className="salary-origin" title={[row.origin,row.note].filter(Boolean).join(' · ')}>{row.origin==='manual'?'Manual':'CSV importado'}</span>]),
      ...recorded.map(row=>[monthLabel(row.competence),sourceName(row.source_id),shown(row.hourly),row.hours+' h',shown(row.gross),
        breakdown(monthLabel(row.competence),row.discounts.map(d=>[d.name,d.amount])),shown(row.net),shown(received(row)),
        <span className="salary-origin" title="Valores estimados a partir das jornadas registradas">Calculado pelas horas</span>]),
      ...shared.map(row=>[monthLabel(row.competence),sourceName(row.source_id),shown(row.hourly),row.hours==null?'—':row.hours+' h',shown(row.gross),
        breakdown(monthLabel(row.competence),[['INSS',Number(row.inss)],['Empresa',Number(row.business)],['Imposto',Number(row.tax)],['Décimo terceiro',Number(row.bonus)],['Outros',Number(row.other)]].filter((item):item is [string,number]=>Number(item[1])!==0)),
        shown(row.net),'—',<span className="salary-origin" title={'Luiz & Giovanni · revisão '+row.revision}>
          {row.closed?'Contabilidade fechada':row.deductions_checked?'Descontos conferidos':'Contabilidade em conferência'}</span>]),
    ]}/>
    {discounts&&<Modal title={'Descontos · '+discounts.name} onClose={()=>setDiscounts(undefined)}>
      <div className="dialog-form">{discounts.items.map(([label,value])=><div className="salary-deduction-line" key={label}><span>{label}</span><strong>{brl(value)}</strong></div>)}</div>
    </Modal>}
    {adding&&<Modal title="Registrar remuneração histórica" onClose={()=>setAdding(false)}><form className="dialog-form" onSubmit={async e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);setError('');
      const values=['gross','net','hourly'].map(k=>parseMoney(String(f.get(k)??'')));
      if(values.every(v=>v===null)||values.some(v=>v!==null&&(!Number.isFinite(v)||v<0))){setError('Informe ao menos um valor válido.');return;}
      try{await result(db.from('income_history').insert({company_id:company,source_id:f.get('source'),competence:String(f.get('month'))+'-01',
        gross:values[0],net:values[1],hourly:values[2],note:f.get('note')}));await refresh();setAdding(false);}
      catch(e){setError(errorMessage(e));}
    }}>
      <label className="field">Fonte<select name="source" required>{income.sources.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="field">Competência<input name="month" type="month" required max={today().slice(0,7)}/></label>
      <div className="fields-2">{[['gross','Bruto'],['net','Líquido'],['hourly','Valor/hora']].map(([key,label])=><label className="field" key={key}>{label}<input name={key} inputMode="decimal"/></label>)}</div>
      <label className="field">Observação<input name="note" maxLength={500}/></label>
      <p>O registro informa a remuneração histórica. O dinheiro recebido pode ser lançado separadamente.</p>
      {error&&<p className="error" role="alert">{error}</p>}<footer><button className="primary">Salvar registro</button></footer>
    </form></Modal>}
  </Panel>;
}
