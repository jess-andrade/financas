import type {Data} from './data';
import {bankBalance,DIRECT_INCOME} from './income-model.ts';

const sum=<T,>(items:T[],value:(item:T)=>number|string)=>items.reduce((total,item)=>total+Math.round(Number(value(item))*100),0)/100;
const shifted=(day:string,months:number)=>new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-1+months,1)).toISOString().slice(0,10);
const lastDay=(day:string)=>new Date(Date.parse(shifted(day,1))-86400000).toISOString().slice(0,10);
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bahia'}).format(new Date());
const realized=(data:Data,day:string)=>data.titles.filter(t=>t.status!=='cancelled'&&t.due<=day&&
  (t.origin==='personal_expense'||DIRECT_INCOME.has(t.origin??'')));

export type PurchaseInput={price:number;downPayment:number;installments:number;monthlyRate:number;firstDue:string;fees:number;
  targetPayment?:number;startingBalance?:number|null;monthlyNet?:number|null;monthlyExpenses?:number;additionalIncome?:number;additionalExpenses?:number;
  scheduledPayments?:(month:string)=>number};
export type PurchaseProjection={month:string;installment:number;committed:number;balance:number|null;deficit:boolean};
export type PurchaseResult={financed:number;installment:number;total:number;interest:number;available:number|null;
  maxPrice:number|null;neededDown:number|null;neededMonths:number|null;projection:PurchaseProjection[]};
export type GoalResult={missing:number;monthly:number;months:number;estimatedDate:string|null};

export function simulateGoal(target:number,current:number,monthly:number,desiredMonths?:number):GoalResult{
  const missing=Math.max(0,target-current);
  const contribution=desiredMonths&&desiredMonths>0?missing/desiredMonths:Math.max(0,monthly);
  const months=missing===0?0:contribution>0?Math.ceil(missing/contribution):Infinity;
  return {missing,monthly:contribution,months,estimatedDate:Number.isFinite(months)?shifted(today(),months):null};
}

export function simulatePurchase(input:PurchaseInput,data:Data):PurchaseResult{
  const financed=Math.max(0,input.price-input.downPayment+input.fees);
  const rate=input.monthlyRate/100;
  const factor=input.installments<=0?0:rate===0?input.installments:-Math.expm1(-input.installments*Math.log1p(rate))/rate;
  const installment=factor>0?financed/factor:0;
  const start=input.startingBalance??bankBalance(data,today());
  const available=start===null?null:start-input.downPayment;
  const limit=input.targetPayment&&input.targetPayment>0?input.targetPayment:null;
  const maxPrice=limit===null?null:Math.max(0,input.downPayment+limit*factor-input.fees);
  const neededDown=limit===null?null:Math.max(0,input.price+input.fees-limit*factor);
  const neededMonths=limit===null?null:financed===0?0:rate===0?Math.ceil(financed/limit):
    limit<=financed*rate?null:Math.ceil(-Math.log1p(-financed*rate/limit)/Math.log1p(rate));
  let runningBalance=available;
  const projection=Array.from({length:Math.max(0,input.installments)},(_,i)=>{
    const month=shifted(input.firstDue,i);
    const planned=sum(data.titles.filter(t=>t.direction==='out'&&t.status!=='cancelled'&&t.due.slice(0,7)===month.slice(0,7)),t=>t.outstanding)
      +(input.scheduledPayments?.(month)??0);
    const expected=sum(data.titles.filter(t=>t.direction==='in'&&t.status!=='cancelled'&&t.due.slice(0,7)===month.slice(0,7)),t=>t.outstanding);
    const committed=Math.max(planned,input.monthlyExpenses??0)+(input.additionalExpenses??0)+installment;
    const income=Math.max(expected,input.monthlyNet??0)+(input.additionalIncome??0);
    if(runningBalance!==null)runningBalance+=income-committed;
    const balance=runningBalance;
    return {month,installment,committed,balance,deficit:balance!==null&&balance<0};
  });
  const total=input.downPayment+installment*Math.max(0,input.installments);
  return {financed,installment,total,interest:Math.max(0,total-input.price-input.fees),available,maxPrice,neededDown,neededMonths,projection};
}

export type RadarInsight={tone:'warning'|'danger'|'info'|'success';title:string;detail:string;route:string};
export function financialRadar(data:Data):RadarInsight[]{
  const day=today(),soon=new Date(Date.parse(day+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
  const open=data.titles.filter(t=>t.status!=='cancelled'&&Number(t.outstanding)>0);
  const overdue=open.filter(t=>t.direction==='out'&&t.due<day);
  const upcoming=open.filter(t=>t.direction==='out'&&t.due>=day&&t.due<=soon);
  const current=day.slice(0,7),previous=shifted(day,-1).slice(0,7);
  const paid=(month:string)=>sum(data.cash.filter(c=>c.day.startsWith(month)&&c.title_id&&data.titles.find(t=>t.id===c.title_id)?.direction==='out'),
    c=>Number(c.amount)*(c.kind==='reversal'?-1:1))+sum(realized(data,day).filter(t=>t.direction==='out'&&t.competence.startsWith(month)),t=>t.amount);
  const nowPaid=paid(current),beforePaid=paid(previous);
  const near=data.reserves.filter(r=>Number(r.target)>0&&Number(r.balance)<Number(r.target)&&Number(r.balance)>=Number(r.target)*.8);
  const available=bankBalance(data,day);
  const nextMonth=shifted(day,1),nextOut=sum(open.filter(t=>t.direction==='out'&&t.due>=nextMonth&&t.due<=lastDay(nextMonth)),t=>t.outstanding);
  const nextIn=sum(open.filter(t=>t.direction==='in'&&t.due>=nextMonth&&t.due<=lastDay(nextMonth)),t=>t.outstanding);
  return [
    overdue.length?{tone:'danger' as const,title:`${overdue.length} conta${overdue.length>1?'s':''} atrasada${overdue.length>1?'s':''}`,detail:`${overdue[0].title} e outros compromissos precisam de atenção.`,route:'movimentacoes'}:null,
    upcoming.length?{tone:'warning' as const,title:`${upcoming.length} vencimento${upcoming.length>1?'s':''} nos próximos 7 dias`,detail:`Total previsto de ${new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(sum(upcoming,t=>t.outstanding))}.`,route:'movimentacoes'}:null,
    beforePaid>0&&nowPaid>beforePaid*1.25?{tone:'warning' as const,title:'Gastos acima do mês anterior',detail:`Aumento de ${Math.round((nowPaid/beforePaid-1)*100)}% nos pagamentos realizados.`,route:'movimentacoes'}:null,
    near.length?{tone:'success' as const,title:'Meta próxima',detail:`${near[0].name} já alcançou ${Math.round(Number(near[0].balance)/Number(near[0].target)*100)}% da meta.`,route:'caixinhas'}:null,
    available!==null&&available<0?{tone:'danger' as const,title:'Saldo registrado negativo',detail:'As movimentações das contas com saldo inicial registram um saldo abaixo de zero.',route:'configuracoes'}:null,
    available!==null&&available>=0&&available+nextIn-nextOut<0?{tone:'warning' as const,title:'Risco de saldo negativo',detail:'Os compromissos conhecidos superam o saldo e as entradas previstas.',route:'finance-ai'}:null,
    available===null?{tone:'info' as const,title:'Saldo ainda não informado',detail:'Informe o saldo inicial das contas para projetar o caixa.',route:'configuracoes'}:null,
  ].filter((x):x is RadarInsight=>x!==null).slice(0,4);
}
