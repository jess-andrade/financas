export type CalendarView='month'|'week'|'day'|'list';
export const datePlus=(day:string,amount:number)=>new Date(Date.parse(day+'T12:00:00Z')+amount*86400000).toISOString().slice(0,10);
export const dayOfWeek=(day:string)=>new Date(day+'T12:00:00Z').getUTCDay();
export const startWeek=(day:string)=>datePlus(day,-((dayOfWeek(day)+6)%7));
export function occurs(source:string,day:string,rule:string,end?:string|null,interval=1,clamp=false){
  if(day<source||(end&&day>end))return false;
  if(rule==='daily')return true;
  if(rule==='weekly')return dayOfWeek(source)===dayOfWeek(day);
  if(rule==='interval')return Math.round((Date.parse(day)-Date.parse(source))/86400000)%interval===0;
  if(rule==='monthly'||rule==='yearly'){
    if(rule==='yearly'&&source.slice(5,7)!==day.slice(5,7))return false;
    const last=new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).getUTCDate();
    return Number(day.slice(8))===(clamp?Math.min(Number(source.slice(8)),last):Number(source.slice(8)));
  }
  return source===day;
}

export const reminderOccurs=(event:{day:string;repeat_rule:string;repeat_until?:string|null;repeat_interval?:number;excluded_days?:string[]},day:string,clamp=true)=>
  !event.excluded_days?.includes(day)&&occurs(event.day,day,event.repeat_rule,event.repeat_until,event.repeat_interval,clamp);

export const isAgendaCommitment=(item:{purchased_on?:string|null;outstanding:number|string})=>!item.purchased_on&&Number(item.outstanding)>0;

export function paymentWindow<T extends Parameters<typeof reminderOccurs>[0]&{done:boolean;event_kind?:string}>(events:T[],today:string){
  const payments=events.filter(event=>event.event_kind==='payment'&&!event.done);
  const days=Array.from({length:91},(_,index)=>datePlus(today,index-30));
  const occurrences=days.flatMap(day=>payments.filter(event=>reminderOccurs(event,day)).map(event=>({day,event})));
  const oneOff=payments.filter(event=>event.repeat_rule==='none'&&(event.day<days[0]||event.day>days[days.length-1]))
    .map(event=>({day:event.day,event}));
  const all=[...occurrences,...oneOff].sort((a,b)=>a.day.localeCompare(b.day));
  return {upcoming:all.filter(item=>item.day>=today).slice(0,5),overdue:all.filter(item=>item.day<today).reverse().slice(0,5)};
}
