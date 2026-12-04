import {useEffect,useId,useRef,type ReactNode} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight,Inbox,X} from 'lucide-react';
import {fmtDate} from './data';

export type Range={start:string;end:string};
export const inRange=(date:string,range:Range)=>date>=range.start&&date<=range.end;
export function Brand(){return <div className="brand"><img className="brand-logo" src="/finance.svg" alt="" width="35" height="35"/><strong>Finance</strong></div>;}
export function Empty({title='Nada por aqui ainda',children}:{title?:string;children?:ReactNode}){
  return <div className="empty"><span><Inbox size={21}/></span><strong>{title}</strong>{children&&<p>{children}</p>}</div>;
}
export function Panel({title,sub,action,children,variant}:{title:ReactNode;sub?:string;action?:ReactNode;children:ReactNode;variant?:'chart'|'goal'|'info'|'alert'}){
  return <section className="panel" data-variant={variant}><div className="panel-head"><div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div>{action}</div>{children}</section>;
}
type Header=string|{label:string;direction?:'ascending'|'descending';sort?:()=>void};
export function Table({headers,rows,empty,compact=false,sticky=false,onRowClick}:{headers:Header[];rows:ReactNode[][];empty?:string;compact?:boolean;sticky?:boolean;onRowClick?:(index:number)=>void}){
  if(!rows.length)return <Empty title={empty}>Os registros aparecerão aqui após o lançamento.</Empty>;
  return <div className={'table-wrap'+(compact?' compact':'')+(sticky?' sticky-table':'')} tabIndex={sticky?0:undefined}
      aria-label={sticky?'Tabela com rolagem':undefined}><table><thead><tr>{headers.map((h,i)=><th key={i} scope="col" aria-sort={typeof h==='object'?h.direction:undefined}>
        {typeof h==='string'?h||<span className="sr-only">Ações</span>:h.sort?<button className="sort-head" onClick={h.sort}>
          {h.label}<span aria-hidden="true">{h.direction==='ascending'?'↑':h.direction==='descending'?'↓':'↕'}</span></button>:h.label}</th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i} className={onRowClick?'selectable-row':undefined} onClick={onRowClick?e=>{if(!(e.target as Element).closest('button,input,a,label,select'))onRowClick(i);}:undefined}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>;
}
export function Pagination({page,count,size,onPage}:{page:number;count:number;size:number;onPage:(page:number)=>void}){
  const last=Math.max(1,Math.ceil(count/size));
  return count>size&&<div className="pagination"><span>Página {page} de {last} · {count} registros</span>
    <button className="icon" aria-label="Página anterior" disabled={page<=1} onClick={()=>onPage(page-1)}><ChevronLeft size={17}/></button>
    <button className="icon" aria-label="Próxima página" disabled={page>=last} onClick={()=>onPage(page+1)}><ChevronRight size={17}/></button></div>;
}
export function Modal({title,children,onClose,side=false}:{title:string;children:ReactNode;onClose:()=>void;side?:boolean}){
  const titleId=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} className={side?'drawer':'modal'} aria-labelledby={titleId} onCancel={e=>{e.preventDefault();e.stopPropagation();onClose();}}
      onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="dialog-inner"><header><h2 id={titleId}>{title}</h2><button type="button" className="icon" onClick={onClose} aria-label="Fechar"><X size={19}/></button></header>{children}</div>
  </dialog>;
}
export function DetailDate({day}:{day:string}) {return <span className="date-line"><CalendarDays size={15}/>{fmtDate(day)}</span>;}
export function Metric({label,value,caption,icon,tone='green'}:{label:string;value:string;caption:string;icon:ReactNode;tone?:string}){
  return <div className="metric" title={caption}><div className={'metric-icon '+tone}>{icon}</div><span>{label}</span><strong>{value}</strong><small>{caption}</small></div>;
}
