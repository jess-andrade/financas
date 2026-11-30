import {useEffect,useRef,useState} from 'react';
import {brl,today} from './data';
import {Empty} from './ui';

type Point={month:string;values:(number|null)[]};
type Series='income'|'expense'|'gross'|'net'|'savings'|'reserve'|'extra';
const color=(key:Series)=>'var(--series-'+key+')';
const shortMoney=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',notation:'compact',maximumFractionDigits:1});
const datetime=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'});
const labelDate=(day:string)=>new Date(day+'T12:00:00Z');
const shortMonth=(day:string)=>new Intl.DateTimeFormat('pt-BR',{month:'short',timeZone:'UTC'}).format(labelDate(day)).replace('.','');

export function FinancialChart({rows,labels,palette,line=false,compact=false,mark=today().slice(0,7),onMonth}:{
  rows:Point[];labels:string[];palette?:Series[];line?:boolean;compact?:boolean;mark?:string;onMonth?:(month:string)=>void;
}){
  const host=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(480),[hover,setHover]=useState<number>(),[hidden,setHidden]=useState<string[]>([]);
  useEffect(()=>{
    if(!host.current)return;
    const observer=new ResizeObserver(entries=>setWidth(Math.round(entries[0].contentRect.width)));
    observer.observe(host.current);
    return ()=>observer.disconnect();
  },[]);
  const active=labels.flatMap((label,index)=>hidden.includes(label)?[]:[index]);
  const values=rows.flatMap(row=>active.flatMap(i=>row.values[i]==null?[]:[row.values[i]!]));
  const hue=(i:number)=>color((palette??['savings','expense','extra'])[i]??'gross');
  const w=Math.max(156,width),h=compact?175:278,top=13,bottom=h-30,left=w<330?55:76;
  const min=Math.min(0,...values),max=Math.max(min===0?1:0,...values),span=max-min;
  const y=(v:number)=>bottom-(v-min)/span*(bottom-top);
  const slot=(w-left-14)/Math.max(1,rows.length), x=(i:number)=>left+slot*(i+.5);
  const bar=Math.min(34,Math.max(1,(slot-5)/Math.max(1,active.length)));
  const selected=hover===undefined?undefined:rows[hover];
  const step=Math.max(1,Math.ceil(rows.length/Math.max(1,Math.floor((w-left)/39))));
  return <div className={'financial-chart'+(compact?' chart-compact':' chart-full')} ref={host} onMouseLeave={()=>setHover(undefined)}>
    {values.length?<div className="chart-canvas">
      <svg viewBox={'0 0 '+w+' '+h} role="group" aria-label={labels.join(', ')}>
        {[max,(max+min)/2,min,0].filter((v,i,a)=>a.indexOf(v)===i).map(v=><g key={v}>
          <line x1={left-3} x2={w-9} y1={y(v)} y2={y(v)} className={v===0?'chart-baseline':'chart-grid'}/>
          <text x={left-7} y={y(v)+4} textAnchor="end">{shortMoney.format(v)}</text></g>)}
        {line&&active.map(j=>{
          let pen=false;
          const path=rows.map((row,i)=>{
            const value=row.values[j];
            if(value==null){pen=false;return '';}
            const command=(pen?'L':'M')+x(i)+' '+y(value);pen=true;return command;
          }).join(' ');
          return <path key={labels[j]} d={path} stroke={hue(j)} fill="none" strokeWidth={2.5}/>;
        })}
        {rows.map((row,i)=>{
          const current=row.month.startsWith(mark),focus=hover===i,label=datetime.format(labelDate(row.month));
          return <g key={row.month} className={current?'chart-current':undefined} tabIndex={0} role={onMonth?'button':undefined}
            aria-label={label+' · '+active.map(j=>labels[j]+' '+(row.values[j]==null?'sem registro':brl(row.values[j]!))).join(', ')}
            onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)} onBlur={()=>setHover(undefined)}
            onClick={onMonth?()=>onMonth(row.month):undefined} onKeyDown={e=>{
              if(onMonth&&(e.key==='Enter'||e.key===' ')){e.preventDefault();onMonth(row.month);}
            }}>
            {(focus||current)&&<rect x={x(i)-slot/2} y={top} width={slot} height={bottom-top} rx={4} fill="var(--accent-soft)" opacity={focus?.75:.32}/>}
            {active.map((j,position)=>{
              const value=row.values[j];if(value==null)return null;
              const fill=hue(j);
              return line?<circle key={j} cx={x(i)} cy={y(value)} r={focus?4:2.8} fill={fill}/>:
                <rect key={j} x={x(i)+(position-active.length/2)*bar} y={Math.min(y(0),y(value))-(value===0?1:0)}
                  width={Math.max(1,bar-2)} height={Math.max(2,Math.abs(y(0)-y(value)))} rx={3} fill={fill}/>;
            })}
            <rect x={x(i)-slot/2} y={top} width={slot} height={h-top} fill="transparent"/>
            {(current||i%step===0&&!rows.some((other,j)=>Math.abs(j-i)<step&&j!==i&&other.month.startsWith(mark)))&&
              <text x={x(i)} y={h-9} textAnchor="middle">{shortMonth(row.month)}</text>}
          </g>;
        })}
      </svg>
      {selected&&<div className="chart-tooltip" role="status"><strong>{datetime.format(labelDate(selected.month))}</strong>
        {active.map(i=><span key={i}><i style={{background:hue(i)}}/>{labels[i]} <strong>{selected.values[i]==null?'—':brl(selected.values[i]!)}</strong></span>)}</div>}
    </div>:<Empty title={active.length?'Sem registros no período':'Séries ocultas'}/>}
    <div className="chart-legend" aria-label="Séries do gráfico">{labels.map((label,i)=><button type="button" className="text" key={label}
      aria-pressed={!hidden.includes(label)} onClick={()=>{setHover(undefined);setHidden(list=>list.includes(label)?list.filter(x=>x!==label):[...list,label]);}}>
      <i style={{background:hue(i)}}/>{label}</button>)}</div>
  </div>;
}
