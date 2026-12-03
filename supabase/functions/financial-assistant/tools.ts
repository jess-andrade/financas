import {salaryForecast,type Snapshot} from './native.ts';

type Row=Record<string,unknown>;
export type FinanceToolCall={name:string;arguments:Record<string,unknown>};
const cents=(value:unknown)=>Math.round(Number(value??0)*100)/100;
const total=(rows:Row[],field:string)=>cents(rows.reduce((sum,row)=>sum+Number(row[field]??0),0));
const monthOf=(value:unknown)=>String(value??'').slice(0,7);
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bahia'}).format(new Date());
const inRange=(value:unknown,from?:unknown,to?:unknown)=>{const date=String(value??'');return (!from||date>=String(from))&&(!to||date<=String(to));};

export const financeTools=[
  {type:'function',function:{name:'calculate',description:'Calcula com segurança uma expressão matemática. Use para porcentagens e operações livres.',parameters:{type:'object',properties:{expression:{type:'string'}},required:['expression'],additionalProperties:false}}},
  {type:'function',function:{name:'financial_overview',description:'Retorna totais agregados de receitas, despesas, compromissos, caixinhas e saldos conhecidos.',parameters:{type:'object',properties:{from:{type:'string'},to:{type:'string'}},additionalProperties:false}}},
  {type:'function',function:{name:'spending_by_category',description:'Consulta gastos agregados por categoria, sem enviar o extrato completo.',parameters:{type:'object',properties:{from:{type:'string'},to:{type:'string'},limit:{type:'integer',minimum:1,maximum:20}},additionalProperties:false}}},
  {type:'function',function:{name:'income_history',description:'Consulta histórico agregado de remuneração bruta e líquida e fontes de renda.',parameters:{type:'object',properties:{from_month:{type:'string'},to_month:{type:'string'},limit:{type:'integer',minimum:1,maximum:36}},additionalProperties:false}}},
  {type:'function',function:{name:'salary_forecast',description:'Consulta a previsão salarial do mês atual por fonte: valor da hora, bruto e líquido estimados.',parameters:{type:'object',properties:{},additionalProperties:false}}},
  {type:'function',function:{name:'recent_transactions',description:'Consulta uma lista curta de lançamentos. Use somente quando os detalhes forem necessários.',parameters:{type:'object',properties:{direction:{type:'string',enum:['in','out','all']},from:{type:'string'},to:{type:'string'},limit:{type:'integer',minimum:1,maximum:30}},additionalProperties:false}}},
  {type:'function',function:{name:'simulate_financing',description:'Calcula prestação PRICE, custo total e juros de um financiamento.',parameters:{type:'object',properties:{price:{type:'number',minimum:0},down_payment:{type:'number',minimum:0},monthly_rate_percent:{type:'number',minimum:0},installments:{type:'integer',minimum:1,maximum:600},fees:{type:'number',minimum:0}},required:['price','down_payment','monthly_rate_percent','installments'],additionalProperties:false}}},
  {type:'function',function:{name:'simulate_goal',description:'Calcula prazo ou aporte mensal para uma meta.',parameters:{type:'object',properties:{target:{type:'number',minimum:0},saved:{type:'number',minimum:0},monthly_contribution:{type:'number',minimum:0},desired_months:{type:'integer',minimum:1,maximum:1200}},required:['target','saved'],additionalProperties:false}}},
] as const;

// Parser pequeno: não executa JavaScript nem aceita nomes, propriedades ou chamadas.
export function safeCalculate(source:string){
  const text=source.replace(/\s+/g,'');
  if(!text||text.length>240||!/^[0-9.,+\-*/%^()]+$/.test(text))throw new Error('Expressão matemática inválida.');
  const normalized=text.includes(',')?text.replaceAll('.','').replaceAll(',','.'):text;
  const tokens=normalized.match(/\d+(?:\.\d+)?|[()+\-*/%^]/g);
  if(!tokens||tokens.join('')!==normalized)throw new Error('Expressão matemática inválida.');
  let position=0;
  function primary():number{
    const token=tokens![position++];
    if(token==='('){const value=add();if(tokens![position++]!==')')throw new Error('Parênteses inválidos.');return value;}
    const value=Number(token);
    if(!Number.isFinite(value))throw new Error('Número inválido.');
    return value;
  }
  function signed():number{
    const sign=tokens![position];
    if(sign==='-'||sign==='+'){position++;return (sign==='-'?-1:1)*signed();}
    const base=primary();
    if(tokens![position]!=='^')return base;
    position++;
    return base**signed();
  }
  const multiply=():number=>{let value=signed();while(['*','/','%'].includes(tokens[position])){const op=tokens[position++],right=signed();if((op==='/'||op==='%')&&right===0)throw new Error('Divisão por zero.');value=op==='*'?value*right:op==='/'?value/right:value%right;}return value;};
  const add=():number=>{let value=multiply();while(tokens[position]==='+'||tokens[position]==='-'){const op=tokens[position++];value=op==='+'?value+multiply():value-multiply();}return value;};
  const value=add();if(position!==tokens.length||!Number.isFinite(value))throw new Error('Expressão matemática inválida.');return Math.round(value*100000000)/100000000;
}

export function executeFinanceTool(call:FinanceToolCall,data:Snapshot){
  const args=call.arguments??{};
  if(call.name==='salary_forecast')return {competence:monthOf(today()),sources:salaryForecast(data).slice(0,12)};
  if(call.name==='calculate')return {expression:String(args.expression??''),result:safeCalculate(String(args.expression??''))};
  if(call.name==='simulate_financing'){
    const price=cents(args.price),down=cents(args.down_payment),fees=cents(args.fees),months=Math.trunc(Number(args.installments)),rate=Number(args.monthly_rate_percent)/100;
    const financed=Math.max(0,price-down+fees),factor=rate===0?months:(1-(1+rate)**-months)/rate,payment=cents(factor?financed/factor:0),totalPaid=cents(down+payment*months);
    return {price,down_payment:down,financed,installments:months,monthly_rate_percent:Number(args.monthly_rate_percent),payment,total_paid:totalPaid,interest_and_fees:cents(totalPaid-price)};
  }
  if(call.name==='simulate_goal'){
    const target=cents(args.target),saved=cents(args.saved),missing=Math.max(0,cents(target-saved)),desired=args.desired_months?Math.trunc(Number(args.desired_months)):null,monthly=desired?cents(missing/desired):cents(args.monthly_contribution);
    return {target,saved,missing,monthly_contribution:monthly,months:missing===0?0:monthly>0?Math.ceil(missing/monthly):null};
  }
  if(call.name==='financial_overview'){
    const titles=data.titles.filter(t=>t.status!=='cancelled'&&inRange(t.due,args.from,args.to)),accounts=data.accounts.filter(a=>a.active!==false);
    const openings=new Set((data.openings??[]).map(row=>row.destination_id));
    const knownBalance=accounts.length>0&&accounts.every(account=>openings.has(account.id))?total(accounts,'balance'):null;
    return {period:{from:args.from??null,to:args.to??null},income:total(titles.filter(t=>t.direction==='in'),'amount'),expenses:total(titles.filter(t=>t.direction==='out'),'amount'),pending_expenses:total(titles.filter(t=>t.direction==='out'&&Number(t.outstanding)>0),'outstanding'),known_account_balance:knownBalance,reserves_balance:total(data.reserves,'balance'),active_income_sources:(data.incomeSources??[]).filter(x=>x.active).length,generated_on:today()};
  }
  if(call.name==='spending_by_category'){
    const names=new Map(data.categories.map(x=>[x.id,String(x.name)])),grouped=new Map<string,number>();
    for(const row of data.titles.filter(t=>t.direction==='out'&&t.status!=='cancelled'&&inRange(t.due,args.from,args.to))){const name=names.get(row.category_id)??'Sem categoria';grouped.set(name,(grouped.get(name)??0)+Number(row.amount));}
    return [...grouped].map(([category,amount])=>({category,amount:cents(amount)})).sort((a,b)=>b.amount-a.amount).slice(0,Math.min(20,Number(args.limit??10)));
  }
  if(call.name==='income_history'){
    const rows=(data.incomeHistory??[]).filter(r=>(!args.from_month||monthOf(r.competence)>=String(args.from_month))&&(!args.to_month||monthOf(r.competence)<=String(args.to_month))).slice(0,Math.min(36,Number(args.limit??12))).map(r=>({source:(data.incomeSources??[]).find(s=>s.id===r.source_id)?.name??'Fonte',competence:monthOf(r.competence),gross:r.gross==null?null:cents(r.gross),net:r.net==null?null:cents(r.net)}));
    return {rows,largest_gross:rows.length?Math.max(...rows.map(r=>r.gross??0)):null,largest_net:rows.length?Math.max(...rows.map(r=>r.net??0)):null};
  }
  if(call.name==='recent_transactions'){
    const direction=String(args.direction??'all'),limit=Math.min(30,Number(args.limit??12));
    return data.titles.filter(t=>t.status!=='cancelled'&&(direction==='all'||t.direction===direction)&&inRange(t.due,args.from,args.to)).sort((a,b)=>String(b.due).localeCompare(String(a.due))).slice(0,limit).map(t=>({date:t.due,description:t.title,direction:t.direction,amount:cents(t.amount),status:t.payment_status??t.status,category:data.categories.find(c=>c.id===t.category_id)?.name??null}));
  }
  throw new Error('Ferramenta não autorizada.');
}
