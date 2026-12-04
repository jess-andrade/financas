import {useEffect,useId,useRef,useState} from 'react';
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
  const gradientId=useId();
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
  const w=Math.max(156,width),h=compact?(w<400?168:186):(w<490?218:312),top=16,bottom=h-33,left=w<330?57:78;
  const min=Math.min(0,...values),max=Math.max(min===0?1:0,...values),span=max-min;
  const y=(v:number)=>bottom-(v-min)/span*(bottom-top);
  const slot=(w-left-14)/Math.max(1,rows.length), x=(i:number)=>left+slot*(i+.5);
  const bar=Math.min(34,Math.max(1,(slot-5)/Math.max(1,active.length)));
  const selected=hover===undefined?undefined:rows[hover];
  const area=active.length===1&&line;
  const step=Math.max(1,Math.ceil(rows.length/Math.max(1,Math.floor((w-left)/39))));
  return <div className={'financial-chart'+(compact?' chart-compact':' chart-full')} ref={host} onMouseLeave={()=>setHover(undefined)}>
    {values.length?<div className="chart-canvas">
      <svg viewBox={'0 0 '+w+' '+h} role="group" aria-label={labels.join(', ')}>
        <defs>{active.map(i=><linearGradient key={i} id={gradientId+i} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={hue(i)} stopOpacity={area ? .18 : .95}/>
          <stop offset="100%" stopColor={hue(i)} stopOpacity={area ? .015 : .68}/>
        </linearGradient>)}</defs>
        {[max,(max+min)/2,min,0].filter((v,i,a)=>a.indexOf(v)===i).map(v=><g key={v}>
          <line x1={left-3} x2={w-9} y1={y(v)} y2={y(v)} className={v===0?'chart-baseline':'chart-grid'}/>
          <text x={left-7} y={y(v)+4} textAnchor="end">{shortMoney.format(v)}</text></g>)}
        {line&&active.map(j=>{
          const runs:{start:number;end:number;path:string}[]=[];
          rows.forEach((row,i)=>{
            const value=row.values[j];
            if(value==null)return;
            const run=runs.at(-1);
            if(!run||run.end!==i-1){runs.push({start:i,end:i,path:'M'+x(i)+' '+y(value)});return;}
            // Horizontal control points keep every segment within its observed price range.
            const bend=slot*.32;
            run.path+=' C'+(x(i-1)+bend)+' '+y(rows[i-1].values[j]!)+' '+(x(i)-bend)+' '+y(value)+' '+x(i)+' '+y(value);
            run.end=i;
          });
          return <g key={labels[j]}>
            {runs.map(run=><g key={run.start}>{area&&<path d={run.path+' L'+x(run.end)+' '+y(0)+' L'+x(run.start)+' '+y(0)+' Z'} fill={'url(#'+gradientId+j+')'}/>}
              <path d={run.path} stroke={hue(j)} fill="none" strokeWidth={2.4} strokeLinecap="round"/></g>)}
          </g>;
        })}
        {rows.map((row,i)=>{
          const current=row.month.startsWith(mark),focus=hover===i,label=datetime.format(labelDate(row.month));
          return <g key={row.month} className={current?'chart-current':undefined} tabIndex={0} role={onMonth?'button':undefined}
            aria-label={label+' · '+active.map(j=>labels[j]+' '+(row.values[j]==null?'sem registro':brl(row.values[j]!))).join(', ')}
            onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)} onBlur={()=>setHover(undefined)}
            onClick={()=>onMonth?onMonth(row.month):setHover(hover===i?undefined:i)} onKeyDown={e=>{
              if(onMonth&&(e.key==='Enter'||e.key===' ')){e.preventDefault();onMonth(row.month);}
            }}>
            {focus&&line?<line x1={x(i)} x2={x(i)} y1={top} y2={bottom} className="chart-guide"/>:
              (focus||current)&&<rect x={x(i)-slot/2} y={top} width={slot} height={bottom-top} rx={5} className="chart-selected" opacity={focus?.45:.22}/>}
            {active.map((j,position)=>{
              const value=row.values[j];if(value==null)return null;
              const fill=hue(j);
              return line?<circle key={j} cx={x(i)} cy={y(value)} r={focus?4.8:2.8} fill={fill} stroke="var(--panel)" strokeWidth={1.3}/>:
                <rect key={j} x={x(i)+(position-active.length/2)*bar} y={Math.min(y(0),y(value))-(value===0?1:0)}
                  width={Math.max(1,bar-2)} height={Math.max(2,Math.abs(y(0)-y(value)))} rx={4} fill={'url(#'+gradientId+j+')'}/>;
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
