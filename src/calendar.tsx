import {useState,type DragEvent} from 'react';
import {ChevronLeft,ChevronRight,Plus} from 'lucide-react';
import {db,fmtDate,lastDay,monthLabel,result,shifted,today,type Member} from './data';
import {datePlus,dayOfWeek,isAgendaCommitment,reminderOccurs,startWeek,type CalendarView} from './calendar-model';
import {kinds,type Operation} from './operations';
import {Modal} from './ui';
import type {Open} from './desk';
import {holidayName,type PersonalHoliday} from './holidays';

const views:Record<CalendarView,string>={month:'Mês',week:'Semana',day:'Dia',list:'Lista'};
const weekdays=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
const label=(date:string)=>new Intl.DateTimeFormat('pt-BR',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
export function Agenda({rows,open,details,day,setDay,member,refresh,modeContext,goTo,personal=false,holidays=[]}:{rows:Operation[];open:Open;details:(r:Operation)=>void;
  day:string;setDay:(d:string)=>void;member:Member;refresh:()=>void;modeContext?:'routine'|'clock';goTo:(page:string,day:string)=>void;personal?:boolean;holidays?:PersonalHoliday[]}){
  const [view,setView]=useState<CalendarView>('month'),[selected,setSelected]=useState(''),[filter,setFilter]=useState('');
  const [moving,setMoving]=useState<Operation>(),[over,setOver]=useState(''),[error,setError]=useState('');
  const now=today(), writable=member.role!=='viewer', month=day.slice(0,7)+'-01', endMonth=lastDay(month);
  const start=view==='month'||view==='list'?startWeek(month):view==='week'?startWeek(day):day;
  const count=view==='day'?1:view==='week'?7:Math.ceil(((dayOfWeek(month)+6)%7+Number(endMonth.slice(8)))/7)*7;
  const dates=Array.from({length:count},(_,i)=>datePlus(start,i));
  const permitted=personal?rows.filter(r=>r.kind==='reminder'||r.kind==='work'||(
    (r.kind==='payable'||r.kind==='receivable')&&r.title&&isAgendaCommitment(r.title)
  )):rows;
  const batch=permitted.filter(r=>filter?r.kind===filter:!personal||r.kind!=='work');
  function events(at:string){
    return batch.filter(r=>r.reminder?reminderOccurs(r.reminder,at,personal):r.day===at).map(r=>({...r,day:at}))
      .sort((a,b)=>(a.reminder?.start_time??'').localeCompare(b.reminder?.start_time??'')||a.description.localeCompare(b.description,'pt-BR'));
  }
  function next(delta:number){setDay(view==='month'||view==='list'?shifted(day,delta):datePlus(day,delta*(view==='week'?7:1)));}
  function quick(d:string){setSelected('');open({kind:'reminder',date:d});}
  function show(r:Operation){setSelected('');details(r);}
  function drop(e:DragEvent,at:string){
    e.preventDefault();setMoving(undefined);setOver('');
    const reminder=moving?.reminder;
    if(!reminder||!writable||reminder.day===at)return;
    if(reminder.repeat_rule!=='none'){setError('Edite a data inicial do lembrete para mover uma série.');return;}
    void (async()=>{try{
      setError('');await result(db.from('reminders').update({day:at}).eq('company_id',member.company_id).eq('id',reminder.id)
        .eq('revision',reminder.revision).select('id').single());refresh();
    }catch(e){setError(e instanceof Error?e.message:'O lembrete não foi movido.');}})();
  }
  function event(r:Operation){
    const typeColor:Record<string,string>={in:'var(--green)',out:'var(--red)',payable:'var(--amber)',receivable:'var(--blue)',work:'var(--violet)',reserve:'var(--teal)'};
    const color=r.reminder?.color??typeColor[r.kind]??'var(--muted)';
    return <button type="button" key={r.id+'-'+r.day} className={'agenda-event'+(r.reminder?.done?' agenda-done':'')}
      style={{'--event-color':color} as React.CSSProperties} title={r.description} onClick={()=>show(r)}
      draggable={writable&&r.reminder?.repeat_rule==='none'} onDragStart={e=>{
        if(!r.reminder||r.reminder.repeat_rule!=='none'){e.preventDefault();return;}
        e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',r.id);setMoving(r);
      }} onDragEnd={()=>{setMoving(undefined);setOver('');}}>
      {r.reminder?.start_time&&!r.reminder.all_day&&<span>{r.reminder.start_time.slice(0,5)} </span>}{r.description}
    </button>;
  }
  const header=view==='day'?label(day):view==='week'?fmtDate(start)+' – '+fmtDate(datePlus(start,6)):monthLabel(month);
  const miniDates=Array.from({length:42},(_,i)=>datePlus(startWeek(month),i));
  return <div className="agenda-shell">
    <div className="agenda-toolbar"><button className="secondary" onClick={()=>setDay(now)}>Hoje</button>
      <button className="icon" aria-label="Período anterior" onClick={()=>next(-1)}><ChevronLeft size={18}/></button>
      <button className="icon" aria-label="Próximo período" onClick={()=>next(1)}><ChevronRight size={18}/></button>
      <strong>{header}</strong><div className="agenda-toolbar-end">
        <select aria-label="Filtrar eventos" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Todos os tipos</option>
          {Object.entries(kinds).filter(([k])=>!personal||['reminder','payable','receivable','work'].includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
        <select aria-label="Visualização do calendário" value={view} onChange={e=>setView(e.target.value as CalendarView)}>
          {Object.entries(views).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
        {writable&&<button className="primary" onClick={()=>quick(day)}><Plus size={17}/> {personal?'Novo evento':'Criar lembrete'}</button>}
      </div></div>
    {error&&<p className="error" role="alert">{error}</p>}
    {view==='list'?<div className="agenda-list">{dates.filter(d=>d>=month&&d<=endMonth&&events(d).length).map(d=>
      <section key={d}><button className="subtle" onClick={()=>setSelected(d)}>{label(d)}</button><div>{events(d).map(event)}</div></section>)}
      {!dates.some(d=>d>=month&&d<=endMonth&&events(d).length)&&<p className="padded">Nenhum evento neste período.</p>}</div>:
      <div className={'agenda-layout'+(view==='month'?' with-mini':'')}>
      {view==='month'&&<aside className="agenda-mini" aria-label="Navegação por data">
        <input type="month" aria-label="Escolher mês do calendário" value={month.slice(0,7)} onChange={e=>{if(e.target.value)setDay(e.target.value+'-01');}}/>
        <div>{weekdays.map(w=><small key={w}>{w[0]}</small>)}
          {miniDates.map(date=><button key={date} type="button" className={'agenda-date'+(date===now?' agenda-today':'')}
            disabled={!date.startsWith(month.slice(0,7))} title={holidayName(date,holidays)??undefined}
            data-holiday={Boolean(holidayName(date,holidays))} aria-label={label(date)} onClick={()=>setSelected(date)}>{Number(date.slice(8))}</button>)}</div>
      </aside>}
      <div className="agenda-scroll"><div className={'agenda-grid agenda-'+view}>
        {view!=='day'&&weekdays.map(w=><span className="agenda-weekday" key={w}>{w}</span>)}
        {dates.map(at=>{
          const list=events(at), length=view==='month'?3:100;
          return <div key={at} className={['agenda-cell',view==='month'&&!at.startsWith(month.slice(0,7))?'agenda-out':'',
            [0,6].includes(dayOfWeek(at))?'agenda-weekend':'',over===at?'agenda-over':''].join(' ')}
            onDragOver={e=>{if(moving){e.preventDefault();e.dataTransfer.dropEffect='move';setOver(at);}}}
            onDragLeave={()=>setOver('')} onDrop={e=>drop(e,at)}>
            <button className={'agenda-date'+(at===now?' agenda-today':'')} aria-label={label(at)} onClick={()=>setSelected(at)}>{Number(at.slice(8))}</button>
            {holidayName(at,holidays)&&<small className="agenda-holiday" title={holidayName(at,holidays)}>{holidayName(at,holidays)}</small>}
            {list.slice(0,length).map(event)}
            {list.length>length&&<button className="subtle agenda-more" onClick={()=>setSelected(at)}>+{list.length-length} eventos</button>}
            {writable&&!list.length&&<button aria-label={'Criar lembrete em '+fmtDate(at)} title="Criar lembrete" className="agenda-blank" onClick={()=>quick(at)}/>}
          </div>;
        })}
      </div></div></div>}
    {selected&&<Modal title={label(selected)} onClose={()=>setSelected('')} side><div className="day-panel">
      {writable&&<button className="primary" onClick={()=>quick(selected)}><Plus size={16}/> Criar lembrete</button>}
      {holidayName(selected,holidays)&&<p className="agenda-holiday">{holidayName(selected,holidays)}</p>}
      {writable&&personal&&<div className="row-actions">
        <button className="secondary" onClick={()=>{setSelected('');open({kind:'title',direction:'out',date:selected});}}>Conta a pagar</button>
        <button className="secondary" onClick={()=>{setSelected('');open({kind:'title',direction:'in',date:selected});}}>Recebimento</button>
        <button className="secondary" onClick={()=>{setSelected('');open({kind:'recurring'});}}>Série financeira</button>
        <button className="text" onClick={()=>{setSelected('');open({kind:'generate'});}}>Gerar vencimentos</button>
      </div>}
      <div className="agenda-day-events">{events(selected).map(event)}</div>
      {!events(selected).length&&<p>Nenhum evento para este dia.</p>}
      {writable&&<div className="row-actions">
        {modeContext==='routine'?<><button className="subtle" onClick={()=>goTo('contas',selected)}>Contas e pagamentos</button>
          <button className="subtle" onClick={()=>goTo('mes',selected)}>Confirmar depósitos</button></>:
          <>{modeContext==='clock'&&<button className="subtle" onClick={()=>goTo('horas',selected)}>Registrar jornada</button>}
            <button className="subtle" onClick={()=>{setSelected('');open({kind:'quick',date:selected});}}>Novo lançamento</button></>}
      </div>}
    </div></Modal>}
  </div>;
}
