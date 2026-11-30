import {useState,type ReactNode} from 'react';
import {brl,monthLabel,type Data} from './data';
import {latestReportedReserve,moneyNumber,totalKnown,type DeductionKey,type MonthlyPerson,type periodFigures,type RoutineData} from './routine-data';
import {Panel,Table} from './ui';
import type {History} from './workspace-data';

type YearRow={m:string}&ReturnType<typeof periodFigures>;
const fieldLabels:Record<DeductionKey,string>={inss:'INSS',business:'Empresa',tax:'Impostos',bonus:'Décimo terceiro',other:'Outros'};
const keys=Object.keys(fieldLabels) as DeductionKey[];
const money=(n:number|null)=>n===null?'—':brl(n);
const average=(values:(number|null)[])=>{
  const count=values.filter(n=>n!==null).length,total=totalKnown(values);
  return total===null?null:total/count;
};
function Chart({title,series,dates}:{title:string;series:{label:string;values:(number|null)[]}[];dates:string[]}){
  const limit=Math.max(1,...series.flatMap(s=>s.values.map(n=>Math.abs(n??0))));
  return <Panel title={title}><div className="padded annual-chart">
    <div className="annual-bars">{dates.map((m,i)=><div key={m} className="annual-month">
      <div className="annual-columns">{series.map((s,j)=><span key={s.label} className={'annual-bar series-'+j}
        role="img" aria-label={s.label+' '+m+' '+money(s.values[i])} title={s.label+' · '+money(s.values[i])}
        style={{height:(s.values[i]===null?0:Math.max(2,Math.abs(s.values[i]!)/limit*100))+'%'}}/>)}</div>
      <small>{m}</small></div>)}</div>
    <div className="row-actions">{series.map((s,i)=><span key={s.label}><i className={'annual-swatch series-'+i}/>{s.label}</span>)}</div>
  </div></Panel>;
}
export function AnnualDashboard({year,yearRows,yearSelector,people,routine,history,data,gotoMonth}:{
  year:string;yearRows:YearRow[];yearSelector:ReactNode;people:MonthlyPerson[];routine:RoutineData;history:History[];
  data:Data;gotoMonth:(m:string)=>void}){
  const [selected,select]=useState('');
  const person=people.find(p=>p.id===selected);
  const months=yearRows.map(r=>r.m.slice(5,7));
  const series=yearRows.map(r=>r.people.find(p=>p.id===selected));
  const gross=series.map(p=>p?.gross??null),net=series.map(p=>p?.net??null);
  const available=gross.filter((n):n is number=>n!==null);
  const snapshot=(p:MonthlyPerson,m=year+'-12-01')=>latestReportedReserve(history,m,p.name);
  const reserve=(p:MonthlyPerson)=>data.moves.some(r=>r.source_id===p.box||r.destination_id===p.box)?
    moneyNumber(data.reserves.find(r=>r.id===p.box)?.balance):null;
  const confirmed=(p:MonthlyPerson,kind:'bonus'|'expense',m:string)=>totalKnown([
    ...routine.contributions.filter(r=>r.professional_id===p.id&&r.kind===kind&&r.month===m&&!r.cancelled_at).map(r=>Number(r.amount)),
    ...(kind==='bonus'?routine.deposits.filter(r=>r.reserve_id===p.box&&r.month===m&&!r.correction_id).map(r=>Number(r.amount)):[]),
  ]);
  const totals=keys.map(k=>totalKnown(series.map(p=>p?.applied[k]??null)));
  const info:[string,number|null][]=person?[
    ['Remuneração bruta anual',totalKnown(gross)],['Remuneração líquida anual',totalKnown(net)],
    ['Média mensal bruta',average(gross)],['Média mensal líquida',average(net)],
    ...keys.map((k,i):[string,number|null]=>[fieldLabels[k]+' · aplicado',totals[i]]),
    ['Contribuições empresariais confirmadas',totalKnown(yearRows.map(r=>confirmed(person,'expense',r.m)))],
    ['Décimo terceiro confirmado',totalKnown(yearRows.map(r=>confirmed(person,'bonus',r.m)))],
    ['Maior remuneração mensal',available.length?Math.max(...available):null],
    ['Saldo do décimo terceiro · registrado',reserve(person)],
    ['Saldo do décimo terceiro · último informado até '+year,moneyNumber(snapshot(person)?.amount)],
  ]:[
    ['Remuneração bruta total',totalKnown(yearRows.flatMap(r=>r.people.map(p=>p.gross)))],
    ['Remuneração líquida total',totalKnown(yearRows.map(r=>r.net))],['Despesas empresariais',totalKnown(yearRows.map(r=>r.expenses))],
    ['Impostos calculados',totalKnown(yearRows.map(r=>r.tax))],['Contribuições confirmadas',totalKnown(yearRows.map(r=>r.deposit))],
    ...people.flatMap(p=>[['Saldo registrado hoje · '+p.name,reserve(p)],['Saldo informado até '+year+' · '+p.name,moneyNumber(snapshot(p)?.amount)]] as [string,number|null][]),
  ];
  function monthButton(m:string){return <button className="subtle" onClick={()=>gotoMonth(m)}>{monthLabel(m)}</button>;}
  return <>
    <Panel title={'Resumo anual · '+(person?.name??'Geral')} action={yearSelector}>
      <div className="padded annual-controls" aria-label="Visões do resumo anual">
        {[{id:'',name:'Geral'},...people].map(p=><button className={selected===p.id?'primary':'secondary'} key={p.id} aria-pressed={selected===p.id} onClick={()=>select(p.id)}>{p.name}</button>)}
      </div>
      <dl className="annual-kpis">{info.map(([name,n])=><div key={name}><dt>{name}</dt><dd>{money(n)}</dd></div>)}</dl>
    </Panel>
    {person?<div className="individual-grid">
      <Chart title="Remuneração por competência" dates={months} series={[{label:'Bruta',values:gross},{label:'Líquida',values:net}]}/>
      <Chart title="Composição dos abatimentos aplicados" dates={keys.map(k=>fieldLabels[k])} series={[{label:'Aplicado',values:totals}]}/>
      <Chart title="Evolução da reserva de décimo terceiro" dates={months} series={[
        {label:'Contribuição confirmada',values:yearRows.map(r=>confirmed(person,'bonus',r.m))},
        {label:'Saldo informado na competência',values:yearRows.map(r=>{const s=snapshot(person,r.m);return s?.competence===r.m?moneyNumber(s.amount):null;})},
      ]}/>
    </div>:<Chart title="Comparativo mensal · remuneração bruta" dates={months} series={people.map(p=>({
      label:p.name,values:yearRows.map(r=>r.people.find(x=>x.id===p.id)?.gross??null),
    }))}/>}
    <Panel title="Competências"><Table sticky headers={person?
      ['Mês','Bruto','Líquido','Abatimentos aplicados','Despesas confirmadas','Décimo terceiro confirmado']:
      ['Mês',...people.map(p=>p.name+' · bruto'),'Líquido','Despesas','Impostos','Contribuições']}
      rows={yearRows.map((r,i)=>person?[monthButton(r.m),money(gross[i]),money(net[i]),money(totalKnown(keys.map(k=>series[i]?.applied[k]??null))),
        money(confirmed(person,'expense',r.m)),money(confirmed(person,'bonus',r.m))]:
        [monthButton(r.m),...people.map(p=>money(r.people.find(x=>x.id===p.id)?.gross??null)),money(r.net),money(r.expenses),money(r.tax),money(r.deposit)])}/></Panel>
  </>;
}
