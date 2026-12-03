import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateGoal,simulatePurchase,financialRadar} from '../src/finance-ai-model.ts';
import {bankBalance,parseMoney,sourceForecast} from '../src/income-model.ts';
import {executeFinanceTool,safeCalculate} from '../supabase/functions/financial-assistant/tools.ts';
import {externalAllowed,getProvider,providerStatus} from '../supabase/functions/financial-assistant/provider.ts';
import {salaryForecast} from '../supabase/functions/financial-assistant/native.ts';

const data={accounts:[{balance:5000}],reserves:[{balance:1000,target:2000,name:'Meta'}],titles:[],cash:[]};

test('Resumo e Finance AI usam a mesma taxa herdada e preservam os descontos base',()=>{
  const sources=[{id:'salary',company_id:'personal',name:'Projeto',active:true,starts_on:'2026-01-01',ends_on:null}];
  const base={source_id:'salary',mode:'hourly',effective:'2026-01-01',hourly:40,start_time:'08:00',end_time:'17:00',
    break_minutes:60,weekdays:62,percent_deduction:10,fixed_deduction:25,interval_months:1};
  const terms=[base,{...base,effective:'2026-02-01',hourly:52,percent_deduction:12,month_only:true,carry_hourly:true}];
  const forecast=sourceForecast({sources,terms,history:[]},'2026-03-01')[0];
  const model=salaryForecast({...data,categories:[],incomeSources:sources,incomeTerms:terms},'2026-03')[0];
  assert.equal(forecast.term.hourly,52);
  assert.equal(forecast.rateMonth,'2026-02-01');
  assert.equal(forecast.term.percent_deduction,10);
  assert.deepEqual([forecast.gross,forecast.net,forecast.term.hourly],[model.gross,model.net,model.hourly]);
});

test('calculadora da IA interpreta expressões sem executar código',()=>{
  assert.equal(safeCalculate('15 / 100 * 7500'),1125);
  assert.equal(safeCalculate('2^3^2'),512);
  assert.equal(safeCalculate('-2^2'),-4);
  assert.ok(Math.abs(safeCalculate('(1 + 0.99 / 100) ^ 12')-1.12549)<.0001);
  assert.throws(()=>safeCalculate('globalThis.process.exit()'),/inválida/);
});

test('ferramentas da IA agregam dados e calculam financiamento de forma determinística',()=>{
  const snapshot={accounts:[{id:'bank',active:true,balance:1000}],openings:[{destination_id:'bank'}],reserves:[{balance:200}],categories:[{id:'food',name:'Alimentação'}],
    titles:[{status:'open',direction:'out',amount:50,outstanding:50,due:'2026-11-10',category_id:'food'}],incomeSources:[],incomeHistory:[]};
  const overview=executeFinanceTool({name:'financial_overview',arguments:{from:'2026-11-01',to:'2026-11-30'}},snapshot);
  assert.equal(overview.expenses,50);assert.equal(overview.known_account_balance,1000);
  assert.equal(executeFinanceTool({name:'financial_overview',arguments:{}},{...snapshot,openings:[]}).known_account_balance,null);
  const financing=executeFinanceTool({name:'simulate_financing',arguments:{price:1000,down_payment:0,monthly_rate_percent:0,installments:10}},snapshot);
  assert.equal(financing.payment,100);assert.equal(financing.total_paid,1000);
});

test('simula parcelas sem juros e com entrada',()=>{
  const result=simulatePurchase({price:1200,downPayment:200,installments:10,monthlyRate:0,firstDue:'2026-12-01',fees:0},data);
  assert.equal(result.installment,100);
  assert.equal(result.total,1200);
  assert.equal(result.interest,0);
  assert.equal(result.projection.length,10);
});

test('simula financiamento com juros determinísticos',()=>{
  const result=simulatePurchase({price:1000,downPayment:0,installments:2,monthlyRate:10,firstDue:'2026-12-01',fees:0},data);
  assert.ok(Math.abs(result.installment-576.190476)<0.001);
  assert.ok(result.interest>152&&result.interest<153);
});

test('radar não trata conta ausente como saldo zero preenchido',()=>{
  const insights=financialRadar({...data,accounts:[]});
  assert.ok(insights.some(x=>x.title==='Saldo ainda não informado'));
});

test('projeta aporte mensal de meta sem alterar dados reais',()=>{
  const result=simulateGoal(10000,4000,0,12);
  assert.equal(result.missing,6000);
  assert.equal(result.monthly,500);
  assert.equal(result.months,12);
});

test('saldo desconhecido não vira déficit e as contas inversas usam o limite de parcela',()=>{
  assert.equal(parseMoney('R$ 32.500,50'),32500.5);
  assert.equal(parseMoney('0,99%'),.99);
  assert.equal(bankBalance({accounts:[{id:'a',active:true}],cash:[]},'2026-11-30'),null);
  const scenario=simulatePurchase({price:70000,downPayment:30000,installments:24,monthlyRate:0,firstDue:'2026-12-01',fees:0,targetPayment:1200},data);
  assert.equal(scenario.maxPrice,58800);
  assert.equal(scenario.neededDown,41200);
  assert.equal(scenario.neededMonths,34);
  assert.ok(scenario.projection.every(row=>row.balance===null&&!row.deficit));
});

test('Groq, Gemini e OpenAI enviam conversa, preservam chamadas de ferramentas e retornam a resposta',async t=>{
  const env={};
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    const body=JSON.parse(request.body);
    assert.equal(new URL(url).hostname,hosts[env.FINANCE_AI_PROVIDER]);
    assert.equal(request.headers.Authorization,'Bearer synthetic');
    const last=body.messages.at(-1);
    if(last.role==='tool')assert.equal(JSON.parse(last.content).result,42);
    return Response.json({choices:[last.role==='tool'?{message:{role:'assistant',content:'Resultado 42'}}:{
      finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:'calc',type:'function',function:{name:'calculate',arguments:'{"expression":"6*7"}'}}]}}]});
  });
  const hosts={groq:'api.groq.com',gemini:'generativelanguage.googleapis.com',openai:'api.openai.com'};
  const prior=globalThis.Deno;
  globalThis.Deno={env:{get:key=>env[key]}};
  try{
    for(const name of Object.keys(hosts)){
      env.FINANCE_AI_PROVIDER=name;env[name.toUpperCase()+'_API_KEY']='synthetic';
      assert.equal(providerStatus().active,name);
      assert.equal(externalAllowed(name,{external_processing_enabled:true,consented_provider:'other'}),false);
      assert.equal(externalAllowed(name,{external_processing_enabled:true,consented_provider:name}),true);
      const reply=await getProvider().answer({message:'Calcule',data,history:[]});
      assert.equal(reply.provider,name);assert.equal(reply.content,'Resultado 42');
      assert.equal((await getProvider(false).answer({message:'Quanto é 12% de 300?',data,history:[]})).content,'36');
    }
  }finally{if(prior===undefined)delete globalThis.Deno;else globalThis.Deno=prior;}
});
