import {sum,type Data} from './data';
import {inRange,type Range} from './ui';

export function overview(data:Data,range:Range){
  const byTitle=new Map(data.titles.map(x=>[x.id,x]));
  const forecast=data.titles.filter(t=>t.status!=='cancelled'&&inRange(t.competence,range));
  const ledger=data.cash.filter(x=>inRange(x.day,range));
  const signed=(x:Data['cash'][number])=>Number(x.amount)*(x.kind==='reversal'?-1:1);
  const part=(direction:string)=>ledger.filter(x=>x.title_id&&byTitle.get(x.title_id)?.direction===direction);
  const receipts=sum(part('in'),signed),payments=sum(part('out'),signed);
  const cashAsOf=data.cash.filter(x=>x.day<=range.end);
  const cash=sum(cashAsOf,x=>(Number(!!x.destination_id)-Number(!!x.source_id))*Number(x.amount));
  const reserves=sum(data.moves.filter(x=>x.day<=range.end),x=>(Number(!!x.destination_id)-Number(!!x.source_id))*Number(x.amount));
  const income=sum(forecast.filter(x=>x.direction==='in'),x=>x.amount);
  const outgoing=sum(forecast.filter(x=>x.direction==='out'),x=>x.amount);
  const settledCents=new Map<string,number>();
  for(const x of cashAsOf)if(x.title_id)settledCents.set(x.title_id,(settledCents.get(x.title_id)??0)+Math.round(signed(x)*100));
  const outstanding=(dir:string)=>sum(forecast.filter(t=>t.direction===dir),t=>
    Math.max(0,Math.round(Number(t.amount)*100)-(settledCents.get(t.id)??0))/100);
  const payable=outstanding('out'),receivable=outstanding('in');
  const payroll=data.payroll.filter(x=>x.month.slice(0,7)>=range.start.slice(0,7)&&x.month.slice(0,7)<=range.end.slice(0,7));
  return {receipts,payments,cash,reserves,income,outgoing,payable,receivable,payroll,ledger,forecast,byTitle};
}
