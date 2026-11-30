export type SalaryDeduction={name:string;kind:'fixed'|'percent';value:number;active?:boolean;starts_on?:string;ends_on?:string};

const cents=(value:number)=>Math.sign(value)*Math.round((Math.abs(value)+Number.EPSILON)*100);
export function calculateSalary(gross:number|null,rules:SalaryDeduction[]|null,month:string){
  if(gross===null)return {gross:null,discounts:[],total:null,net:null};
  const amount=cents(gross);
  if(rules===null)return {gross:amount/100,discounts:[],total:null,net:null};
  const discounts=rules.filter(r=>r.active!==false&&(!r.starts_on||r.starts_on.slice(0,7)<=month.slice(0,7))&&(!r.ends_on||r.ends_on.slice(0,7)>=month.slice(0,7)))
    .map(r=>({...r,amount:r.kind==='percent'?Math.round(amount*r.value/100)/100:cents(r.value)/100}));
  const total=discounts.reduce((sum,d)=>sum+cents(d.amount),0);
  return {gross:amount/100,discounts,total:total/100,net:(amount-total)/100};
}

export function shiftGross(hours:number,extra:number,rate:number,overtime:number|null){
  return cents((hours-extra)*rate+extra*(overtime??rate))/100;
}

export function accountingRules(row:{tax_rate:unknown;inss:unknown;business:unknown;bonus:unknown;other:unknown}):SalaryDeduction[]{
  return [{name:'Imposto',kind:'percent',value:Number(row.tax_rate??0)},
    ...([['INSS',row.inss],['Empresa',row.business],['Décimo terceiro',row.bonus],['Outros',row.other]] as const)
      .filter(([,value])=>Number(value)>0).map(([name,value])=>({name,kind:'fixed' as const,value:Number(value)}))];
}
