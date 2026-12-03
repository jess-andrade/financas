import type {ExportCell} from './finance-export';
import type {MonthlyPerson} from './routine-model';
import type {CompanyBill} from './company-bills';

export type SourceRow={line:number;cells:string[]};
export function sourceMatrix(source:SourceRow[]):ExportCell[][]{
  const width=Math.max(1,...source.map(r=>r.cells.length));
  const rows=Array.from({length:Math.max(0,...source.map(r=>r.line))},()=>Array<ExportCell>(width).fill(null));
  for(const {line,cells} of source)cells.forEach((v,i)=>{rows[line-1][i]=v||null;});
  return rows;
}
export const reportedTax=(p:MonthlyPerson)=>p.history?p.tax:p.record?.reported_tax==null?null:Number(p.record.reported_tax);
function completeSum(values:(number|null)[]){
  return values.length&&values.every(v=>v!==null)?values.reduce<number>((n,v)=>n+Math.round(v!*100),0)/100:null;
}
export function monthlyMatrix(label:string,people:MonthlyPerson[],bills:CompanyBill[],bonus:(p:MonthlyPerson)=>number|null):ExportCell[][]{
  const rows:ExportCell[][]=[];
  const put=(...cells:ExportCell[])=>{while(cells.length<6)cells.push(null);rows.push(cells);};
  put('CONTABILIDADE DA EMPRESA / '+label);put();put('CONTAS P/ PAGAR');
  for(const b of bills)put(b.label,b.amount!==null&&b.paid>=b.amount?'PAGO':null,b.amount===null?null:-b.amount);
  while(rows.length<7)put();
  put('Total',null,completeSum(bills.map(b=>b.amount===null?null:-b.amount)));
  while(rows.length<13)put();
  put('Salários');put('Salários','H/H','Dias','Total','Imposto','Total de Imposto');
  for(const p of people)put(p.name,p.hourly,p.days,p.gross,p.rate===null?null:p.rate+'%',reportedTax(p));
  put();put();put('Total',null,null,completeSum(people.map(p=>p.gross)),null,completeSum(people.map(reportedTax)));
  put();put('Abatimentos');put(null,'INSS','Ajuda - Custo','Impostos','Décimo Terceiro');
  for(const p of people)put(p.name,p.planned.inss,p.planned.business,reportedTax(p),bonus(p));
  put();
  for(const p of people)put('Total - '+p.name,null,null,null,completeSum([p.planned.inss,p.planned.business,reportedTax(p),bonus(p),p.planned.other??0]));
  put();put('Caixinhas - Depósito',null,null,'Calculos');
  put('Impostos',completeSum(people.map(reportedTax)),null,'Despesas',completeSum(bills.map(b=>b.amount===null?null:-b.amount)));
  put('Despesas',completeSum(people.map(p=>p.planned.business)),null,'Saldo Anterior');
  for(const [i,p] of people.entries())put('Decimo Terceiro - '+p.name,bonus(p),null,i===0?'Adição':i===1?'Total':null,i===0?completeSum(people.map(p=>p.planned.business)):null);
  for(let i=0;i<people.length;i+=2){
    const pair=people.slice(i,i+2);
    put();put(...pair.flatMap(p=>[p.name,null,null]));
    for(const [label,read] of [
      ['Salário',(p:MonthlyPerson)=>p.gross],['Abatimento - INSS',(p:MonthlyPerson)=>p.applied.inss],
      ['Abatimento - Empresa',(p:MonthlyPerson)=>p.applied.business],['Abatimento - Imposto',reportedTax],
      ['Abatimento - Caixinha',(p:MonthlyPerson)=>p.applied.bonus],['Total',(p:MonthlyPerson)=>reportedTax(p)===null?null:p.net]
    ] as const)put(...pair.flatMap(p=>[label,read(p),null]));
  }
  put();put();put();put('Saldo - Conta');for(const p of people)put(p.name+' (13o)');put('Resto das Contas');
  const salaryHeader=rows.findIndex(r=>r[1]==='H/H');
  const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  return rows.map((row,r)=>row.map((cell,c)=>typeof cell==='number'&&!(c===2&&r>salaryHeader&&r<=salaryHeader+people.length)?brl.format(cell):cell));

}
