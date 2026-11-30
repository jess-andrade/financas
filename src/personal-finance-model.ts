export type PayTerm={valid_from:string;mode:'hourly'|'fixed'|'variable';monthly_amount:number|string|null;payday:number|null;overtime_rate?:number|string|null};
export const payTermAt=(terms:PayTerm[],month:string)=>terms.filter(t=>t.valid_from<=month)
  .sort((a,b)=>b.valid_from.localeCompare(a.valid_from))[0];
export const moneyCents=(amount:number|string)=>Math.round(Number(amount)*100);
export const centsTotal=<T,>(rows:T[],metric:(row:T)=>number|string)=>rows.reduce((total,row)=>total+moneyCents(metric(row)),0)/100;
export function hourlyGross(hours:number,extra:number,rate:number,overtime:number|string|null|undefined){
  return moneyCents((hours-extra)*rate+extra*(overtime==null?rate:Number(overtime)))/100;
}

export function dueInMonth(anchor:string,offset:number){
  const [year,month,day]=anchor.split('-').map(Number);
  const last=new Date(Date.UTC(year,month+offset,0)).getUTCDate();
  return new Date(Date.UTC(year,month-1+offset,Math.min(day,last))).toISOString().slice(0,10);
}

export function installmentSchedule(total:number,count:number,firstDue:string){
  const cents=moneyCents(total);
  if(!Number.isSafeInteger(cents)||cents>99999999999999||!Number.isInteger(count)||count<1||count>120||cents<count)throw new Error('Informe valor suficiente e de 1 a 120 parcelas.');
  const base=Math.floor(cents/count), remainder=cents%count;
  return Array.from({length:count},(_,index)=>{
    const due=dueInMonth(firstDue,index);
    return {amount:(base+Number(index<remainder))/100,due,competence:due.slice(0,7)+'-01'};
  });
}

export function spending<T extends {direction:string;status:string;competence:string;amount:number|string;outstanding:number|string}>(titles:T[],start:string,end:string){
  const rows=titles.filter(t=>t.direction==='out'&&t.status!=='cancelled'&&t.competence>=start&&t.competence<=end);
  const total=centsTotal(rows,t=>t.amount), pending=centsTotal(rows,t=>t.outstanding);
  return {rows,total,pending,paid:(moneyCents(total)-moneyCents(pending))/100};
}

export function expenseDates(purchased:string|null,month:string){
  const competence=(purchased??month).slice(0,7)+'-01';
  return {purchased_on:purchased,competence,due:purchased??competence};
}

export function realizedSpending<T extends {direction:string;status:string;competence:string;amount:number|string;outstanding:number|string;origin?:string;purchased_on?:string|null;settled:number|string}>(titles:T[],start:string,end:string){
  return spending(titles.filter(t=>t.origin==='personal_expense'||t.purchased_on||Number(t.settled)>0),start,end);
}

export function savings<T extends {kind:string;day:string;reference_month?:string|null;amount:number|string;source_id:string|null;destination_id:string|null}>(moves:T[],start:string,end:string){
  const rows=moves.filter(m=>{const date=m.reference_month??m.day;return date>=start&&date<=end;});
  const inRows=rows.filter(m=>m.kind==='deposit'&&m.destination_id&&!m.source_id);
  const outRows=rows.filter(m=>m.kind==='withdrawal'&&m.source_id&&!m.destination_id);
  const deposits=centsTotal(inRows,m=>m.amount), withdrawals=centsTotal(outRows,m=>m.amount);
  return {deposits,withdrawals,net:(moneyCents(deposits)-moneyCents(withdrawals))/100,count:inRows.length+outRows.length};
}
