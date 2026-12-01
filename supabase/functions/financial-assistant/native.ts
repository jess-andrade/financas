import {accountingRules,calculateSalary,type SalaryDeduction} from './salary.ts';
import {holidayName,worksOnHoliday,type PersonalHoliday} from './holidays.ts';
import {effectiveIncomeTerm} from './hourly.ts';
type Row=Record<string,unknown>;
export type Snapshot={accounts:Row[];reserves:Row[];titles:Row[];categories:Row[];payTerms?:Row[];work?:Row[];movements?:Row[];cash?:Row[];
  openings?:Row[];incomeSources?:Row[];incomeTerms?:Row[];incomeHistory?:Row[];reminders?:Row[];accounting?:Row[];
  holidays?:PersonalHoliday[];blockedDays?:string[]};
const money=(value:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value);
const total=(rows:Row[],field:string)=>rows.reduce((sum,row)=>sum+Number(row[field]??0),0);
const currentMonth=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bahia',year:'numeric',month:'2-digit'}).format(new Date());
const allowedLinks={summary:{label:'Abrir resumo',route:'resumo'},moves:{label:'Ver movimentações',route:'movimentacoes'},boxes:{label:'Ver caixinhas',route:'caixinhas'},settings:{label:'Completar informações',route:'configuracoes'}};
const dayMs=86_400_000;

function plannedAgenda(reminders:Row[],from:string,until:string){
  const start=Date.parse(from),end=Date.parse(until);
  return reminders.filter(r=>r.event_kind==='payment'&&!r.done&&Number(r.event_amount)>0).reduce((sum,r)=>{
    const anchor=String(r.day),date=Date.parse(anchor),last=typeof r.repeat_until==='string'?Date.parse(r.repeat_until):end;
    const skips=new Set(Array.isArray(r.excluded_days)?r.excluded_days:[]);
    for(let cursor=Math.max(start,date);cursor<=Math.min(last,end);cursor+=dayMs){
      const day=new Date(cursor).toISOString().slice(0,10);
      if(skips.has(day))continue;
      const offset=(cursor-date)/dayMs;
      const monthEnd= new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).getUTCDate();
      const sameDay=Number(day.slice(8))===Math.min(Number(anchor.slice(8)),monthEnd);
      const repeat=r.repeat_rule;
      if(offset===0||repeat==='daily'||repeat==='weekly'&&offset%7===0||
        repeat==='monthly'&&sameDay||repeat==='yearly'&&sameDay&&day.slice(5,7)===anchor.slice(5,7)||
        repeat==='interval'&&offset%Math.max(1,Number(r.repeat_interval??1))===0)sum+=Number(r.event_amount);
    }
    return sum;
  },0);
}

export function salaryForecast(data:Snapshot,month=currentMonth()){
  const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  return (data.incomeSources??[]).filter(s=>s.active&&String(s.starts_on)<=end&&(!s.ends_on||String(s.ends_on)>=month+'-01'))
    .flatMap(source=>{
      const terms=(data.incomeTerms??[]).filter(term=>term.source_id===source.id);
      const forDay=(date:string)=>effectiveIncomeTerm(terms,source.id,date)?.term;
      const t=forDay(end);
      if(!t)return [];
      const distance=(Number(month.slice(0,4))-Number(String(t.effective).slice(0,4)))*12+
        Number(month.slice(5,7))-Number(String(t.effective).slice(5,7));
      if(t.mode==='recurring'&&distance%Number(t.interval_months??1)!==0)return [];
      const shared=data.accounting?.find(a=>a.source_id===source.id&&a.competence===month+'-01');
      const rules:SalaryDeduction[]=Array.isArray(t.deduction_rules)?[...t.deduction_rules]:[];
      if(Number(t.fixed_deduction)>0)rules.push({name:'Desconto fixo',kind:'fixed',value:Number(t.fixed_deduction)});
      if(Number(t.percent_deduction)>0)rules.push({name:'Imposto',kind:'percent',value:Number(t.percent_deduction)});
      const configured=shared&&!t.override_shared?accountingRules(shared as Parameters<typeof accountingRules>[0]):rules.length||t.override_shared?rules:null;
      let gross=t.gross==null?null:Number(t.gross);
      if(t.mode==='hourly'){
        const work=(data.work??[]).filter(w=>w.income_source_id===source.id);
        gross=total(work,'gross');
        const occupied=new Set([...(data.blockedDays??[]),...work.map(w=>String(w.day))]);
        const minutes=(time:unknown)=>Number(String(time).slice(0,2))*60+Number(String(time).slice(3,5));
        for(let cursor=Math.max(Date.parse(month+'-01'),Date.parse(String(source.starts_on)));cursor<=Date.parse(end);cursor+=dayMs){
          const date=new Date(cursor).toISOString().slice(0,10),term=forDay(date);
          if(occupied.has(date)||source.ends_on&&date>String(source.ends_on)||term?.mode!=='hourly')continue;
          const eligible=holidayName(date,data.holidays)?worksOnHoliday(date,data.holidays??[]):Boolean(Number(term.weekdays)&(1<<new Date(cursor).getUTCDay()));
          if(eligible)gross+=((minutes(term.end_time)-minutes(term.start_time)+1440)%1440-Number(term.break_minutes??0))/60*Number(term.hourly);
        }
      }
      const net=t.net!=null?Number(t.net):calculateSalary(gross,configured,month+'-01').net;
      return [{source:String(source.name??'Fonte'),gross,net,hourly:t.hourly==null?null:Number(t.hourly)}];
    });
}

export function nativeAnswer(message:string,data:Snapshot){
  const query=message.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
  const month=currentMonth();
  const open=data.titles.filter(x=>x.status!=='cancelled'&&Number(x.outstanding)>0);
  const income=data.titles.filter(x=>x.direction==='in'&&String(x.competence).startsWith(month)&&x.status!=='cancelled');
  const expenses=data.titles.filter(x=>x.direction==='out'&&String(x.competence).startsWith(month)&&x.status!=='cancelled');
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bahia'}).format(new Date());
  const realized=data.titles.filter(x=>x.status!=='cancelled'&&String(x.due)<=day&&['personal_expense','personal_extra','personal_salary','income_recurring','income_variable'].includes(String(x.origin)));
  const activeAccounts=data.accounts.filter(x=>x.active!==false);
  const openingIds=new Set((data.openings??[]).map(x=>x.destination_id));
  const hasBalance=activeAccounts.length>0&&activeAccounts.every(x=>openingIds.has(x.id));
  const cash=total(activeAccounts,'balance');
  const end=new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).toISOString().slice(0,10);
  const agendaPending=plannedAgenda(data.reminders??[],day,end);
  const futureSources=salaryForecast(data,month);
  const netProjected=futureSources.length&&futureSources.every(s=>s.net!==null)?futureSources.reduce((n,s)=>n+Number(s.net),0):null;
  const historic=new Map<string,number>();
  for(const row of data.incomeHistory??[]){
    const competence=String(row.competence);
    if(row.net!=null)historic.set(competence,(historic.get(competence)??0)+Number(row.net));
  }
  const historicalMonths=[...historic.entries()].sort(([a],[b])=>b.localeCompare(a)).slice(0,12).map(([,n])=>n);
  const historicalAverage=historicalMonths.length?historicalMonths.reduce((a,b)=>a+b,0)/historicalMonths.length:null;
  const late=open.filter(x=>x.direction==='out'&&String(x.due)<day);
  const term=data.payTerms?.filter(t=>String(t.valid_from)<=month+'-01').sort((a,b)=>String(b.valid_from).localeCompare(String(a.valid_from)))[0];
  const monthlyWork=(data.work??[]).filter(w=>String(w.day).startsWith(month));
  const paid=(data.cash??[]).filter(x=>data.titles.some(t=>t.id===x.title_id&&t.direction==='in'));
  const receivedDirect=realized.filter(x=>x.direction==='in'&&String(x.due).startsWith(month));
  const received=paid.reduce((value,row)=>value+Number(row.amount)*(row.kind==='reversal'?-1:1),0)+total(receivedDirect,'amount');
  const movements=(data.movements??[]).filter(m=>String(m.reference_month??m.day).startsWith(month)&&['deposit','withdrawal'].includes(String(m.kind)));
  const saved=total(movements.filter(m=>m.kind==='deposit'),'amount')-total(movements.filter(m=>m.kind==='withdrawal'),'amount');
  if(/posso gastar|quanto gastar|quanto sobra|capacidade|assumir.*parcela|posso pagar/.test(query)){
    if(!hasBalance)return {content:'Informe o saldo inicial das contas para estimar quanto sobra após os pagamentos.',payload:{links:[allowedLinks.settings]}};
    const pending=total(open.filter(t=>t.direction==='out'&&String(t.due).slice(0,7)<=month),'outstanding')+agendaPending;
    return {content:'Estimativa para o mês atual com base no saldo e nos pagamentos em aberto registrados no Finance.',payload:{metrics:[
      {label:'Saldo disponível',value:money(cash),status:'realizado'},{label:'Compromissos até o fim do mês',value:money(pending),status:'previsto'},
      {label:'Renda líquida prevista',value:netProjected===null?'Não informada':money(netProjected),status:'previsto'},
      {label:'Saldo após compromissos',value:money(cash-pending),status:'estimado'}],links:[allowedLinks.summary,{label:'Simular compra',route:'finance-ai/compra'}]}};
  }
  if(query.includes('meta')&&/simul|planej|tempo|prazo/.test(query))return {content:'Informe o valor da meta, o montante já guardado e o aporte mensal ou o prazo desejado.',payload:{links:[{label:'Simular meta',route:'finance-ai/meta'}]}};
  if(/simul|financi|posso comprar|quero comprar|a vista/.test(query))return {content:'Use o simulador para comparar o preço à vista com o custo e o impacto das parcelas.',payload:{links:[{label:'Abrir simulador',route:'finance-ai/compra'}]}};
  if(/salario|horas|receitas|economizei|orcamento/.test(query))return {content:'Valores da competência atual.',payload:{metrics:[
    {label:'Renda líquida prevista',value:netProjected!==null?money(netProjected):futureSources.length?'Líquido incompleto nas fontes':term?.mode==='fixed'?'Valor anterior sem classificação bruto/líquido':'Não configurada',status:'previsto'},
    {label:'Média líquida histórica informada',value:historicalAverage===null?'Sem histórico':money(historicalAverage)},
    {label:'Horas registradas',value:monthlyWork.length?total(monthlyWork,'total_hours')+' h':'Sem registros'},
    {label:'Receitas realizadas',value:paid.length||receivedDirect.length?money(received):'Sem recebimentos registrados'},
    {label:'Economia líquida',value:movements.length?money(saved):'Sem registros'},
    {label:'Saldo disponível',value:hasBalance?money(cash):'Não informado'},
  ],links:[allowedLinks.summary]}};
  if(query.includes('atras')||query.includes('venc'))return {content:late.length?`Encontrei ${late.length} conta(s) atrasada(s). Os valores abaixo são pendentes, não realizados.`:'Não encontrei contas atrasadas nos dados disponíveis.',payload:{metrics:[{label:'Total atrasado',value:money(total(late,'outstanding')),status:'previsto'}],table:{headers:['Conta','Vencimento','Pendente'],rows:late.slice(0,12).map(x=>[String(x.title),String(x.due),money(Number(x.outstanding))])},links:[allowedLinks.moves]}};
  if(query.includes('caix')||query.includes('meta')||query.includes('guard'))return {content:data.reserves.length?'Estes são os valores registrados nas suas caixinhas. Metas sem valor preenchido não foram tratadas como zero para fins de progresso.':'Ainda não há caixinhas cadastradas.',payload:{metrics:[{label:'Total guardado',value:money(total(data.reserves,'balance')),status:'realizado'}],table:{headers:['Caixinha','Saldo','Meta'],rows:data.reserves.map(x=>[String(x.name),money(Number(x.balance)),Number(x.target)>0?money(Number(x.target)):'Não informada'])},links:[allowedLinks.boxes]}};
  if(query.includes('parcela')){
    const rows=open.filter(x=>Number(x.installment_count)>1&&x.direction==='out').sort((a,b)=>String(a.due).localeCompare(String(b.due)));
    return {content:rows.length?'Parcelas em aberto registradas no Finance.':'Nenhuma parcela em aberto registrada.',payload:{
      table:{headers:['Compra','Parcela','Vencimento','Pendente'],rows:rows.slice(0,20).map(x=>[String(x.title),x.installment_no+'/'+String(x.installment_count),String(x.due),money(Number(x.outstanding))])},links:[allowedLinks.moves]}};
  }
  if(query.includes('cartao')||query.includes('fatura'))return {content:'Este espaço não possui cadastro de faturas de cartão.',payload:{links:[allowedLinks.moves]}};
  if(query.includes('categoria')){
    const rows=[...data.categories,{id:null,name:'Não categorizado'}].map(c=>{
      const items=expenses.filter(x=>x.category_id===c.id&&(x.origin==='personal_expense'||x.purchased_on||Number(x.settled)>0));
      return [String(c.name),money(total(items,'amount'))];
    }).filter(x=>x[1]!==money(0));
    return {content:'Gastos por categoria na competência atual.',payload:{table:{headers:['Categoria','Valor'],rows},links:[allowedLinks.moves]}};
  }
  if(query.includes('negativ')||query.includes('risco')){
    if(!hasBalance)return {content:'O saldo disponível ainda não está informado. Cadastre uma conta e o saldo inicial para avaliar a projeção.',payload:{links:[allowedLinks.settings]}};
    const balance=cash+total(income,'outstanding')-total(expenses,'outstanding')-agendaPending;
    return {content:balance<0?'A projeção simples com os compromissos conhecidos indica déficit. Revise vencimentos e dados ausentes.':'Com os compromissos atualmente registrados, a projeção simples não indica déficit. Isso não inclui informações ainda não cadastradas.',payload:{metrics:[{label:'Saldo projetado',value:money(balance),status:'estimado'}],links:[allowedLinks.moves]}};
  }
  const missing=[];if(!hasBalance)missing.push('conta financeira e saldo inicial');
  if(data.reserves.some(x=>!Number(x.target)))missing.push('metas de caixinhas');
  return {content:'Resumo da competência atual. Valores realizados, previstos e ausentes são apresentados separadamente.',payload:{metrics:[{label:'Saldo disponível',value:hasBalance?money(cash):'Não informado',status:'realizado'},{label:'Receitas previstas',value:money(total(income,'outstanding')),status:'previsto'},{label:'Despesas pendentes',value:money(total(expenses,'outstanding')),status:'previsto'},{label:'Dados ausentes',value:missing.length?missing.join(', '):'Nenhum essencial',status:'ausente'}],links:[allowedLinks.summary,...(missing.length?[allowedLinks.settings]:[])]}};
}
