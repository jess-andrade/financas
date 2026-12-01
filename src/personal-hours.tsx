import {useState,type FormEvent} from 'react';
import {useQuery} from '@tanstack/react-query';
import {CalendarDays,Check,ChevronLeft,ChevronRight,Download,Flag,MessageSquare,Send} from 'lucide-react';
import {brl,db,fmtDate,lastDay,list,monthLabel,result,shifted,sum,today,type Data} from './data';
import {Modal,Panel,Table} from './ui';
import type {Open} from './desk';
import {datePlus,startWeek} from './calendar-model';
import {duration,hoursCsv,hoursFilename,hoursXlsx,weekdayOf,type ExportDay} from './hours-export';
import {holidayName,worksOnHoliday,type PersonalHoliday} from './holidays';
import {hourlyGross,payTermAt,type PayTerm} from './personal-finance-model';
import {type Clock,type DayStatus,moneyNumber} from './routine-data';
import type {History,Space} from './workspace-data';
import {sourceForecast,termAt,type IncomeData} from './income-model';
import {SalaryComposition} from './personal-income';
import {MonthlyRate} from './monthly-rate';

type Draft={entry_at:string;exit_at:string;interval_minutes:number;extra:number;notes:string};
type Change=Draft&{day:string;status:'worked'|'off'|'absent'};
const minutes=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
const length=(d:Draft)=>((minutes(d.exit_at)-minutes(d.entry_at)+1440)%1440-d.interval_minutes)/60;
const weekdayNames=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
export function PersonalHours({clock,data,history,targets,month,setMonth,refresh,displayName,workweek,saveWorkweek,open,payTerms,holidays,onHolidaySaved,income,navigate}:
  {clock:Clock;data:Data;history:History[];targets:Space[];month:string;setMonth:(m:string)=>void;refresh:()=>void;
  displayName:string;workweek:number;saveWorkweek:(days:number)=>Promise<void>;open:Open;payTerms:PayTerm[];holidays:PersonalHoliday[];onHolidaySaved:()=>void;income:IncomeData;
  navigate:(route:string,day?:string)=>void}){
  const c=clock.company_id, todayValue=today();
  const dayStatus=useQuery({queryKey:['day-status',c],queryFn:()=>list<DayStatus>('personal_day_status',c,'day')});
  const [drafts,setDrafts]=useState<Record<string,Draft>>({}),[selected,setSelected]=useState<string[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [share,setShare]=useState(false),[target,setTarget]=useState(targets[0]?.id??'');
  const links=useQuery({queryKey:['payroll-calendar-links',c],enabled:targets.length>0,queryFn:()=>result<{company_id:string;starts_on:string}[]>(
    db.from('payroll_calendar_links').select('company_id,starts_on').eq('personal_id',c))});
  const [shareMode,setShareMode]=useState('ongoing');
  const [view,setView]=useState<'calendar'|'table'>('calendar');
  const [editing,setEditing]=useState('');
  const [dayKind,setDayKind]=useState<Change['status']>('worked');
  const [exporting,setExporting]=useState(false);
  const [sourceChoice,setSourceChoice]=useState<string>();
  const hourlySources=sourceForecast(income,month,data.work).filter(f=>f.term.mode==='hourly');
  const sourceId=sourceChoice??(hourlySources.length===1?hourlySources[0].source.id:'');
  const linkedWithoutTerm=!hourlySources.length&&income.sources.some(s=>s.active&&s.shared_company_id&&s.starts_on<=lastDay(month));
  const selectedForecast=hourlySources.find(f=>f.source.id===sourceId);
  const selectedRate=moneyNumber(selectedForecast?.term.hourly);
  const selectedRates=[...new Set(hourlySources.flatMap(f=>f.term.hourly==null?[]:[Number(f.term.hourly)]))];
  const days=Array.from({length:Number(lastDay(month).slice(-2))},(_,i)=>month.slice(0,8)+String(i+1).padStart(2,'0'));
  const historical=history.filter(r=>r.competence===month&&r.kind==='hours');
  const historyDays=new Map(historical.flatMap(h=>h.confirmed_day?[[h.confirmed_day,h] as const]:[]));
  const hoursByDay=new Map(data.work.filter(w=>w.professional_id===clock.professional_id&&w.day.startsWith(month.slice(0,7))).map(w=>[w.day,w]));
  const actual=[...hoursByDay.values()], historicalHours=sum(historical,h=>moneyNumber(h.details.hours)??0);
  const historicGross=history.find(r=>r.competence===month&&r.kind==='control'&&r.label==='Total em Reais')?.amount;
  const rates=data.rates.filter(r=>r.professional_id===clock.professional_id)
    .sort((a,b)=>a.valid_from.localeCompare(b.valid_from));
  const rateAt=(day:string)=>rates.filter(r=>r.valid_from==='-infinity'||r.valid_from<=day).at(-1);
  const rate=rateAt(month);
  const savedRate=historicGross!=null&&historicalHours?Number(historicGross)/historicalHours:moneyNumber(rate?.hourly);
  const fixed=payTermAt(payTerms,month);
  const fixedSalary=fixed?.mode==='fixed'?moneyNumber(fixed.monthly_amount):null;
  const variable=fixed?.mode==='variable';
  const knownGross=historicGross==null?null:Number(historicGross);
  const defaultDraft:Draft={entry_at:clock.entry_at.slice(0,5),exit_at:clock.exit_at.slice(0,5),interval_minutes:clock.interval_minutes,extra:0,notes:''};
  const get=(day:string):Draft=>{
    const item=hoursByDay.get(day), status=dayStatus.data?.find(s=>s.day===day);
    return drafts[day]??(item?{entry_at:item.started_at?.slice(0,5)??defaultDraft.entry_at,exit_at:item.ended_at?.slice(0,5)??defaultDraft.exit_at,
      interval_minutes:item.break_minutes??defaultDraft.interval_minutes,extra:Number(item.extra),notes:item.notes}:{
      ...defaultDraft,...(sourceId?(()=>{
        const term=termAt(income,sourceId,day);
        return term?.start_time&&term.end_time?{entry_at:term.start_time.slice(0,5),exit_at:term.end_time.slice(0,5),interval_minutes:term.break_minutes??0}:{};
      })():{}),notes:status?.notes??''});
  };
  function patch(day:string,values:Partial<Draft>){setDrafts({...drafts,[day]:{...get(day),...values}});}
  function changeMonth(m:string){setMonth(m);setDrafts({});setSelected([]);setEditing('');setError('');setMessage('');setSourceChoice(undefined);}
  async function execute(task:()=>Promise<void>,success:string){
    if(busy)return;
    setBusy(true);setError('');setMessage('');
    try{await task();setMessage(success);await dayStatus.refetch();refresh();}
    catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{setBusy(false);}
  }
  function write(changes:Change[]){void execute(async()=>{
    if(linkedWithoutTerm&&changes.some(x=>x.status==='worked'))throw new Error('Configure o valor por hora para esta competência no perfil.');
    if(hourlySources.length>1&&!sourceId&&changes.some(x=>x.status==='worked')&&!rate)throw new Error('Selecione a fonte de renda da jornada.');
    if(sourceId||hourlySources.length)await result(db.rpc('save_income_days',{c,source:sourceId||null,changes}));
    else await result(db.rpc('save_private_days',{c,changes}));
    setSelected([]);setEditing('');
    setDrafts(d=>Object.fromEntries(Object.entries(d).filter(([day])=>!changes.some(change=>change.day===day))));
  },'Dias salvos.');}
  const statusByDay=new Map(dayStatus.data?.map(item=>[item.day,item]));
  const isHoliday=(day:string)=>holidayName(day,holidays);
  const scheduled=(day:string)=>isHoliday(day)?worksOnHoliday(day,holidays):Boolean((sourceId?termAt(income,sourceId,day)?.weekdays??workweek:workweek)&(1<<weekdayOf(day)));
  const predicted=days.filter(day=>scheduled(day)&&!historyDays.has(day)&&!hoursByDay.has(day)&&!statusByDay.has(day));
  const eligible=predicted.filter(day=>day<=todayValue);
  const hasRate=(day:string)=>sourceId?Boolean(termAt(income,sourceId,day)?.hourly):Boolean(rateAt(day));
  const projectedGross=predicted.every(hasRate)?sum(predicted,day=>length(get(day))*Number(sourceId?termAt(income,sourceId,day)?.hourly:rateAt(day)?.hourly)):null;
  const appliedGross=(work:Data['work'][number])=>{
    if(work.income_source_id)return Number(work.gross);
    const applied=rateAt(work.day);
    return fixed?.overtime_rate!=null&&applied?hourlyGross(Number(work.total_hours),Number(work.extra),Number(applied.hourly),fixed.overtime_rate):Number(work.gross);
  };
  const registeredGross=knownGross!==null||actual.length?(knownGross??0)+sum(actual,appliedGross):null;
  const monthGrid=Array.from({length:Math.ceil(((weekdayOf(month)+6)%7+days.length)/7)*7},(_,i)=>datePlus(startWeek(month),i));
  const labels={worked:'Registrada',planned:'Prevista',changed:'Alterada',absent:'Falta',off:'Folga',none:'Livre'};
  function dayInfo(day:string){
    const work=hoursByDay.get(day), historical=historyDays.get(day), status=statusByDay.get(day);
    if(historical)return {kind:'worked',total:moneyNumber(historical.details.hours),extra:moneyNumber(historical.details.extra),notes:historical.details.notes};
    if(work){
      const draft=get(day);
      const changed=draft.entry_at!==defaultDraft.entry_at||draft.exit_at!==defaultDraft.exit_at||draft.interval_minutes!==defaultDraft.interval_minutes;
      return {kind:changed?'changed':'worked',total:Number(work.total_hours),extra:Number(work.extra),notes:work.notes};
    }
    if(status)return {kind:status.status,total:null,notes:status.notes};
    return scheduled(day)?{kind:'planned',total:length(defaultDraft)}:{kind:'none',total:null};
  }
  function edit(day:string){
    const item=hoursByDay.get(day);
    if(item)setSourceChoice(item.income_source_id??'');
    setDayKind(statusByDay.get(day)?.status??'worked');setError('');setEditing(day);
  }
  const planItems=historical.filter(item=>!item.confirmed_day);
  async function exportMonth(format:'xlsx'|'csv'){
    if(exporting)return;
    const warning=[predicted.length?predicted.length+' jornadas previstas ainda não confirmadas.':'',
      planItems.length?planItems.length+' linhas importadas sem data confirmada.':''].filter(Boolean).join(' ');
    if(warning&&!window.confirm(warning+' Exportar somente os dias confirmados?'))return;
    const rows:ExportDay[]=actual.filter(w=>!historyDays.has(w.day)).map(w=>({
      day:w.day,entry:w.started_at?.slice(0,5)??'',exit:w.ended_at?.slice(0,5)??'',lunchMinutes:w.break_minutes,
      base:Number(w.total_hours)-Number(w.extra),extra:Number(w.extra),total:Number(w.total_hours),
      gross:w.income_source_id||rateAt(w.day)&&!linkedWithoutTerm?appliedGross(w):null,notes:w.notes,
    }));
    for(const [day,h] of historyDays){
      const total=moneyNumber(h.details.hours);
      if(total===null)continue;
      const extra=moneyNumber(h.details.extra)??0, interval=String(h.details.interval??'');
      rows.push({day,entry:String(h.details.entry??''),exit:String(h.details.exit??''),lunchMinutes:/^\d{2}:\d{2}$/.test(interval)?minutes(interval):null,
        base:Math.max(0,total-extra),extra,total,gross:savedRate===null?null:Math.round(total*savedRate*100)/100,notes:String(h.details.notes??'')});
    }
    if(!rows.length){setError('Nenhuma jornada confirmada para exportar neste mês.');return;}
    setExporting(true);setError('');
    try{
      if(fixedSalary!==null)rows.forEach((row,index)=>{row.gross=index===0?fixedSalary:0;});
      const exportRate=fixedSalary!==null?null:selectedRates.length===1&&actual.every(w=>w.income_source_id===selectedForecast?.source.id)?
        selectedRates[0]:!actual.some(w=>w.income_source_id)&&!linkedWithoutTerm?savedRate:null;
      const blob=format==='csv'?new Blob([hoursCsv(rows,exportRate)],{type:'text/csv;charset=utf-8'}):
        new Blob([new Uint8Array(await hoursXlsx(rows,exportRate))],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const url=URL.createObjectURL(blob), link=document.createElement('a');
      link.href=url; link.download=hoursFilename(month,displayName)+'.'+format; link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{setError('Não foi possível gerar o arquivo. Tente novamente.');}
    finally{setExporting(false);}
  }
  const header=<div className="accounting-period">
    <button className="icon" aria-label="Mês anterior" onClick={()=>changeMonth(shifted(month,-1))}><ChevronLeft size={18}/></button>
    <strong>{monthLabel(month)}</strong><button className="icon" aria-label="Mês seguinte" onClick={()=>changeMonth(shifted(month,1))}><ChevronRight size={18}/></button>
    <button className="secondary" onClick={()=>changeMonth(todayValue)}>Mês atual</button>
    <label className="period-month"><CalendarDays size={16}/><input aria-label="Competência do ponto" type="month" value={month.slice(0,7)}
      onChange={e=>e.target.value&&changeMonth(e.target.value+'-01')}/></label></div>;
  const submitClock=(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();const form=new FormData(e.currentTarget);
    void execute(async()=>{await result(db.from('personal_clock').update({entry_at:form.get('entry'),exit_at:form.get('exit'),
      interval_minutes:Number(form.get('interval'))}).eq('company_id',c).select('company_id').single());},'Horário padrão salvo.');
  };
  const currentDraft=editing?get(editing):defaultDraft, sourceTerm=editing&&sourceId?termAt(income,sourceId,editing):undefined;
  const selectedHourly=sourceTerm?.hourly??(editing?rateAt(editing)?.hourly:null);
  const selectedOvertime=sourceTerm?.overtime??(sourceTerm?null:fixed?.overtime_rate);
  const net=length(currentDraft), editHours=net+currentDraft.extra;
  const historicalDay=historyDays.get(editing);
  return <><div className="hours-toolbar">{header}<div className="hours-tools">
      {!!hourlySources.length&&<label className="filter">Fonte da jornada<select value={sourceId} onChange={e=>setSourceChoice(e.target.value)}>
        <option value="">{rate?'Configuração anterior':'Selecione a fonte'}</option>{hourlySources.map(f=><option key={f.source.id} value={f.source.id}>{f.source.name}</option>)}
      </select></label>}
      <div className="segmented" aria-label="Visualização de horas"><button aria-pressed={view==='calendar'} onClick={()=>setView('calendar')}>Calendário</button>
        <button aria-pressed={view==='table'} onClick={()=>setView('table')}>Tabela</button></div>
      <button className="secondary" disabled={exporting||busy||!dayStatus.isSuccess} onClick={()=>void exportMonth('csv')}><Download size={15}/> CSV</button>
      <button className="primary" disabled={exporting||busy||!dayStatus.isSuccess} onClick={()=>void exportMonth('xlsx')}><Download size={15}/> XLSX</button>
    </div></div>
    <MonthlyRate month={month} source={selectedForecast?.source.name} rate={selectedRate??(hourlySources.length?null:savedRate)}
      rateMonth={selectedForecast?.rateMonth} edited={selectedForecast?.term.month_only===true&&selectedForecast.term.carry_hourly!==false}
      busy={busy} configure={()=>navigate('perfil',month)}
      save={selectedForecast?value=>void execute(async()=>{
        await result(db.rpc('save_hourly_month',{c,source:selectedForecast.source.id,m:month,value}));
      },'Valor da hora atualizado.'):undefined}/>
    <div className="summary-strip private-hours-summary hours-summary">{[
      ['Dias trabalhados',String(actual.length+historical.length)],['Horas registradas',sum(actual,a=>a.total_hours)+historicalHours+' h'],
      ['Horas adicionais',sum(actual,a=>a.extra)+sum(historical,h=>moneyNumber(h.details.extra)??0)+' h'],
      ['Bruto acumulado',registeredGross===null?'—':brl(registeredGross)],
      ['Bruto previsto',hourlySources.length?brl(sum(hourlySources,f=>f.gross??0)):linkedWithoutTerm?'—':
        variable?(fixed?.monthly_amount==null?'—':brl(fixed.monthly_amount)):
        fixedSalary!==null?brl(fixedSalary):projectedGross===null?'—':brl((registeredGross??0)+projectedGross)],
      ['Líquido previsto',hourlySources.length&&hourlySources.every(f=>f.net!==null)?brl(sum(hourlySources,f=>f.net??0)):'—'],
    ].map(([label,v])=><div key={label}><span>{label}</span><strong>{v}</strong></div>)}</div>
    <SalaryComposition forecasts={hourlySources} onSettings={()=>navigate('perfil',month)}/>
    {linkedWithoutTerm&&<p className="padded">Valor/hora a configurar. <button className="text" onClick={()=>navigate('perfil',month)}>Configurar competência</button></p>}
    {!!historical.length&&<div className="empty-month"><span>Controle importado · {historicalHours} h · {historical.filter(h=>!h.confirmed_day).length} linha sem dia confirmado</span></div>}
    {historical.some(h=>h.issue)&&<details className="history-alert"><summary>Pendências da planilha importada</summary>
      <ul>{historical.filter(h=>h.issue).map(h=><li key={h.id}>Linha {h.source_line} · {h.label}: {h.issue}</li>)}</ul></details>}
    <details className="history-alert"><summary>Horário padrão privado · {length(defaultDraft)} h líquidas</summary>
      <form className="history-edit" onSubmit={submitClock}><label className="field"><span>Entrada</span><input type="time" name="entry" required defaultValue={defaultDraft.entry_at}/></label>
        <label className="field"><span>Intervalo (min)</span><input type="number" name="interval" required min={0} max={1440} defaultValue={clock.interval_minutes}/></label>
        <label className="field"><span>Saída</span><input type="time" name="exit" required defaultValue={defaultDraft.exit_at}/></label><button className="secondary" disabled={busy}>Salvar horário</button>
        {!hourlySources.length&&rate&&<button className="secondary" type="button" onClick={()=>open({kind:'rate'})}>Parâmetros anteriores</button>}</form>
      <fieldset className="padded"><legend>Dias habituais</legend><div className="day-checks">{weekdayNames.map((label,index)=>
        <label key={label}><input type="checkbox" checked={Boolean(workweek&(1<<index))} disabled={busy}
          onChange={()=>void execute(()=>saveWorkweek(workweek^(1<<index)),'Dias habituais salvos.')}/>{label}</label>)}</div></fieldset>
    </details>
    <details className="history-alert"><summary>Feriados locais e expediente</summary>
      <form className="history-edit" onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget),day=String(f.get('day'));
        const name=String(f.get('name')).trim()||null;
        if(!name&&!holidayName(day)){setError('Informe o nome do feriado local.');return;}
        void execute(async()=>{
          const current=holidays.find(h=>h.day===day), values={name,works:f.has('works')};
          if(current)await result(db.from('personal_holidays').update(values).eq('day',day).select('day').single());
          else await result(db.from('personal_holidays').insert({...values,day}));
          onHolidaySaved();
        },'Feriado salvo.');
      }}><label className="field">Data<input name="day" type="date" required/></label>
        <label className="field">Nome (feriado local)<input name="name" maxLength={100}/></label>
        <label><input name="works" type="checkbox"/> Trabalhar nessa data</label><button className="secondary" disabled={busy}>Salvar feriado</button>
      </form>
      <div className="padded">{holidays.filter(h=>h.day.startsWith(month.slice(0,7))).map(h=><p key={h.day}>{fmtDate(h.day)} · {isHoliday(h.day)} · {h.works?'Com expediente':'Sem expediente'}</p>)}</div>
    </details>
    {dayStatus.isError&&<div className="error" role="alert">Não foi possível verificar folgas e faltas. <button className="text" onClick={()=>void dayStatus.refetch()}>Tentar novamente</button></div>}
    <Panel title="Jornadas do mês" sub={predicted.length?predicted.length+' jornadas previstas sem confirmação.':''} action={<div className="row-actions">
      {view==='calendar'?<button className="primary" disabled={!eligible.length||busy||!dayStatus.isSuccess} onClick={()=>{
        if(window.confirm('Confirmar a jornada padrão de '+eligible.length+' dias passados ou de hoje?'))
          write(eligible.map(day=>({day,status:'worked',...get(day)})));
      }}><Check size={15}/> {eligible.length?'Confirmar '+eligible.length+' jornadas':'Nenhuma jornada a confirmar'}</button>:<>
      <button className="secondary" onClick={()=>setSelected(eligible)}>Selecionar dias úteis</button>
      <button className="primary" disabled={busy||!selected.length||!dayStatus.isSuccess} onClick={()=>write(selected.map(day=>({day,status:'worked',...get(day)})))}><Check size={16}/> Confirmar selecionados</button></>}
    </div>}>
      {view==='calendar'?<><div className="agenda-grid hours-calendar">
        {[...weekdayNames.slice(1),weekdayNames[0]].map(day=><span className="agenda-weekday" key={day}>{day}</span>)}
        {monthGrid.map(day=>{
          const info=dayInfo(day),valid=day.startsWith(month.slice(0,7)),weekend=[0,6].includes(weekdayOf(day)),holiday=isHoliday(day);
          return valid?<button type="button" className={'agenda-cell'+(weekend?' agenda-weekend':'')} key={day} onClick={()=>edit(day)}
            aria-label={[fmtDate(day),holiday,labels[info.kind as keyof typeof labels]].filter(Boolean).join(' · ')} aria-current={day===todayValue?'date':undefined}>
            <span className={'agenda-date'+(day===todayValue?' agenda-today':'')}>{Number(day.slice(8))}</span>
            {holiday&&<span className="hours-state hours-holiday" data-kind="holiday" title={holiday}><Flag size={11}/><span>{holiday}</span></span>}
            <span className="hours-state" data-kind={info.kind}>{labels[info.kind as keyof typeof labels]}
              {info.total!==null&&' · '+duration(info.total)}</span>
            <span className="row-actions hours-extra">{!!info.extra&&<small>+{duration(info.extra)}</small>}
              {!!info.notes&&<small title={String(info.notes)}><MessageSquare size={12}/> Nota</small>}</span>
          </button>:<span key={day} className="agenda-cell agenda-out" aria-hidden="true"/>;
        })}
      </div><div className="hours-legend"><span className="hours-state" data-kind="holiday">Feriado</span>
        {Object.entries(labels).filter(([key])=>key!=='none').map(([key,label])=><span key={key} className="hours-state" data-kind={key}>{label}</span>)}<small>+ indica horas adicionais</small></div></>:
      <Table sticky headers={['Data','Dia da semana','Selecionar','Trabalhou','Entrada','Intervalo (min)','Saída','Horas','Adicionais','Observação','Ação']}
        rows={days.map(day=>{
          const historic=historyDays.get(day), actualDay=hoursByDay.get(day), status=dayStatus.data?.find(d=>d.day===day), input=get(day);
          const locked=!!historic||day>todayValue||!dayStatus.isSuccess;
          const weekday=new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC',weekday:'long'}).format(new Date(day+'T12:00:00Z'));
          const edits=()=>actualDay?write([{day,status:'worked',...input}]):null;
          return [fmtDate(day),weekday,<input type="checkbox" aria-label={'Selecionar '+fmtDate(day)} disabled={locked||busy} checked={selected.includes(day)}
            onChange={e=>setSelected(e.target.checked?[...selected,day]:selected.filter(v=>v!==day))}/>,
            <input type="checkbox" aria-label={'Trabalhou '+fmtDate(day)} disabled={locked||busy} checked={!!actualDay||!!historic}
              onChange={e=>write([{day,status:e.target.checked?'worked':'off',...input}])}/>,
            historic?String(historic.details.entry??'—'):<input aria-label={'Entrada '+day} type="time" disabled={locked} value={input.entry_at} onChange={e=>patch(day,{entry_at:e.target.value})}/>,
            historic?String(historic.details.interval??'—'):<input aria-label={'Intervalo '+day} type="number" disabled={locked} min={0} max={1440}
              value={input.interval_minutes} onChange={e=>patch(day,{interval_minutes:Number(e.target.value)})}/>,
            historic?String(historic.details.exit??'—'):<input aria-label={'Saída '+day} type="time" disabled={locked} value={input.exit_at} onChange={e=>patch(day,{exit_at:e.target.value})}/>,
            historic?String(historic.details.hours??'—'):actualDay?Number(actualDay.total_hours)+' h':status?status.status==='off'?'Folga':'Falta':'—',
            historic?String(historic.details.extra??'—'):<input aria-label={'Horas adicionais '+day} type="number" disabled={locked}
              min={0} step={.25} value={input.extra} onChange={e=>patch(day,{extra:Number(e.target.value)})}/>,
            historic?<span title={historic.issue??undefined}>{String(historic.details.notes||'Importado')}</span>:
              <input aria-label={'Observação '+day} disabled={locked} value={input.notes} onChange={e=>patch(day,{notes:e.target.value})}/>,
            locked?'—':<div className="row-actions">{actualDay&&drafts[day]&&<button className="subtle" disabled={busy} onClick={edits}>Salvar</button>}
              {!actualDay&&<button className="subtle" disabled={busy} onClick={()=>write([{day,status:'absent',...input}])}>Registrar falta</button>}</div>];
        })}/>}
    </Panel>
    {editing&&<Modal title={fmtDate(editing)+' · '+new Intl.DateTimeFormat('pt-BR',{weekday:'long',timeZone:'UTC'}).format(new Date(editing+'T12:00:00Z'))}
      onClose={()=>{if(!busy)setEditing('');}}>
      {isHoliday(editing)&&<div className="padded"><span className="hours-state" data-kind="holiday"><Flag size={13}/> {isHoliday(editing)}</span></div>}
      {historicalDay?<div className="hours-editor"><p>Jornada do histórico importado.</p>
        <strong>{String(historicalDay.details.entry??'—')} – {String(historicalDay.details.exit??'—')}</strong>
        <p>{String(historicalDay.details.notes??'')}</p></div>:
      <form className="hours-editor" onSubmit={e=>{e.preventDefault();write([{day:editing,status:dayKind,...currentDraft}]);}}>
        <label className="field"><span>Situação</span><select value={dayKind} onChange={e=>setDayKind(e.target.value as Change['status'])}>
          <option value="worked">Trabalhou</option><option value="off">Folga</option><option value="absent">Falta</option></select></label>
        {dayKind==='worked'&&<>{!!hourlySources.length&&<label className="field">Fonte de renda<select value={sourceId} onChange={e=>setSourceChoice(e.target.value)}>
          {(hourlySources.length>1||rate)&&<option value="">{rate?'Configuração anterior':'Selecione a fonte'}</option>}
          {hourlySources.map(f=><option key={f.source.id} value={f.source.id}>{f.source.name}</option>)}</select></label>}
        <div className="fields-2">
          <label className="field"><span>Entrada</span><input type="time" required value={currentDraft.entry_at} onChange={e=>patch(editing,{entry_at:e.target.value})}/></label>
          <label className="field"><span>Saída</span><input type="time" required value={currentDraft.exit_at} onChange={e=>patch(editing,{exit_at:e.target.value})}/></label>
          <label className="field"><span>Almoço (minutos)</span><input type="number" required min={0} max={1440} value={currentDraft.interval_minutes} onChange={e=>patch(editing,{interval_minutes:Number(e.target.value)})}/></label>
          <label className="field"><span>Horas adicionais</span><input type="number" min={0} max={24} step=".01" value={currentDraft.extra} onChange={e=>patch(editing,{extra:Number(e.target.value)})}/></label>
        </div><p>Total {Number.isFinite(editHours)&&net>0?duration(editHours):'—'}{!sourceTerm&&fixedSalary!==null?' · Salário mensal fixo':
          ' · Remuneração bruta '+(selectedHourly&&net>0?brl(hourlyGross(editHours,currentDraft.extra,Number(selectedHourly),selectedOvertime)):'—')}</p></>}
        <label className="field"><span>Observação</span><textarea rows={2} value={currentDraft.notes} onChange={e=>patch(editing,{notes:e.target.value})}/></label>
        {editing>todayValue&&<p>Jornada prevista. A confirmação fica disponível na data.</p>}
        {error&&<p className="error" role="alert">{error}</p>}
        <footer><button className="primary" disabled={busy||editing>todayValue||!dayStatus.isSuccess||(dayKind==='worked'&&!(net>0))}>Salvar dia</button>
          <button className="secondary" type="button" onClick={()=>{patch(editing,defaultDraft);setDayKind('worked');}}>Restaurar jornada padrão</button>
          {hoursByDay.get(editing)?.mode==='daily'&&<button className="text danger" type="button" disabled={busy} onClick={()=>{
            if(!window.confirm('Remover este registro confirmado?'))return;
            const id=hoursByDay.get(editing)?.id;
            void execute(async()=>{await result(db.from('work_entries').update({cancelled:true}).eq('company_id',c).eq('id',id!).select('id').single());setEditing('');},'Registro removido.');
          }}>Remover registro</button>}
        </footer>
      </form>}
    </Modal>}
    {targets.length>0&&<Panel title="Calendário na contabilidade" sub="Escolha em quais competências compartilhar os totais. Horários, notas e registros diários ficam no espaço pessoal.">
      {links.data?.map(link=><p className="padded" key={link.company_id}><Check size={15}/> Vínculo contínuo com {targets.find(t=>t.id===link.company_id)?.name??'espaço compartilhado'} desde {monthLabel(link.starts_on)}.</p>)}
      {!share?<div className="padded"><button className="secondary" onClick={()=>setShare(true)}><Send size={15}/> Gerenciar compartilhamento</button></div>:
        <form className="history-edit" onSubmit={e=>{
          e.preventDefault();
          const ongoing=['ongoing','stop'].includes(shareMode);
          const calendar=ongoing||['calendar','disconnect'].includes(shareMode);
          const enabled=shareMode==='ongoing'||shareMode==='calendar';
          void execute(async()=>{
            await result(calendar?db.rpc(ongoing?'connect_future_payroll':'connect_payroll_calendar',{c,target,m:month,enabled}):
              db.rpc('share_private_month',{c,target,m:month,basis:shareMode}));
            if(ongoing)await links.refetch();
            setShare(false);
          },ongoing?(enabled?'Vínculo automático ativado para este mês e os seguintes.':'Vínculo automático encerrado.'):calendar?(enabled?'Calendário vinculado a esta competência.':'Calendário desvinculado.'):'Total enviado à contabilidade.');
        }}>
          <label className="field"><span>Espaço de destino</span><select required value={target} onChange={e=>setTarget(e.target.value)}>
            {targets.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="field"><span>Ação</span><select value={shareMode} onChange={e=>setShareMode(e.target.value)}>
            <option value="ongoing">Vincular este mês e os próximos</option><option value="calendar">Vincular somente esta competência</option>
            <option value="stop">Desvincular este mês e os próximos</option>
            <option value="hours">Enviar total de horas uma vez</option><option value="gross">Enviar bruto uma vez</option>
            <option value="disconnect">Desvincular calendário do mês</option>
          </select></label>
          <button className="primary" disabled={busy||!target||(!actual.length&&['hours','gross'].includes(shareMode))}>Confirmar</button>
        </form>}
    </Panel>}
    {error&&<p className="error" role="alert">{error}</p>}{message&&<p className="notice" role="status">{message}</p>}
  </>;
}
