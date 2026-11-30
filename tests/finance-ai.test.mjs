import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateGoal,simulatePurchase,financialRadar} from '../src/finance-ai-model.ts';
import {bankBalance,parseMoney} from '../src/income-model.ts';

const data={accounts:[{balance:5000}],reserves:[{balance:1000,target:2000,name:'Meta'}],titles:[],cash:[]};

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
