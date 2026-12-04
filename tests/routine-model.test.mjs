import {test} from 'node:test';
import assert from 'node:assert/strict';
import {periodFigures,latestReportedReserve,monthDates,totalKnown} from '../src/routine-model.ts';
import {prepareHistory} from '../scripts/historical-import.mjs';
import {billsForMonth} from '../src/company-bills.ts';
import {monthlyMatrix,sourceMatrix} from '../src/accounting-export.ts';

const history=prepareHistory().files.flatMap(f=>f.entries);
const routine={people:[{professional_id:'g',bonus_reserve:'b1'},{professional_id:'l',bonus_reserve:'b2'}],payroll:[],expenses:[],deposits:[]};
const data={professionals:[{id:'g',name:'Giovanni'},{id:'l',name:'Luiz'}],cash:[],titles:[],rates:[],payroll:[]};
test('consolida competência histórica sem reclassificar salário ou saldo como caixa',()=>{
  const october=periodFigures(data,routine,history,'2026-10-01');
  assert.equal(october.people[0].gross,10687.95);
  assert.equal(october.people[0].planned.business,250);
  assert.equal(october.people[0].applied.business,2000);
  assert.equal(october.people[0].net,7876.67);
  assert.equal(october.people[1].hourly,45);
  assert.equal(october.people[1].rate,6);
  assert.equal(october.people[1].net,6186.4);
  assert.equal(october.tax,1094.88);
  assert.equal(october.expenses,300);
  assert.equal(october.deposit,null);
  const savings=latestReportedReserve(history,'2026-11-01','Luiz');
  assert.equal(savings.amount,3230);
  assert.match(savings.details.heading,/Julho/);
});
test('preserva ausência de valores e gera comparativo anual sem somar snapshots de saldo',()=>{
  const months=monthDates('2026').map(m=>periodFigures(data,routine,history,m));
  assert.equal(months.filter(m=>m.hasData).length,9);
  assert.equal(months[10].net,null);
  assert.equal(months[10].expenses,null);
  assert.equal(totalKnown(months.map(m=>m.deposit)),null);
  assert.equal(totalKnown(months.map(m=>m.expenses)),4371.12);
});
test('reaproveita pagamentos anuais repetidos em 2026 sem contar a referência geral como despesa',()=>{
  const schedules=[
    {id:'alvara',label:'Alvará',active:true,annual_month:2,value:175.56},
    {id:'aso',label:'ASO — Luiz',active:true,annual_month:1,value:52},
    {id:'crea',label:'Taxa CREA (PGR)',active:false,annual_month:null,value:null},
  ];
  const entries=monthDates('2026').flatMap(m=>billsForMonth(data,{...routine,obligations:schedules},history,m,true));
  assert.equal(entries.filter(b=>b.schedule?.id==='alvara'&&b.paid).length,1);
  const aso=entries.filter(b=>b.schedule?.id==='aso');
  assert.deepEqual(aso.map(b=>[b.month,b.amount,b.paid]),[['2026-02-01',55,55]]);
  assert.equal(entries.find(b=>b.schedule?.id==='crea').frequency,'A revisar');
  assert.ok(!entries.some(b=>b.amount===3600));
});
test('exporta modelo mensal com valores fixos, imposto desconhecido vazio e zero informado',()=>{
  const original=prepareHistory().files.find(f=>f.competence==='2026-10-01');
  const source=sourceMatrix(original.raw_rows);
  assert.equal(source[2][0],'CONTAS P/ PAGAR');
  assert.equal(source[14][1],'H/H');
  assert.equal(source[3][4],'Giovanni (13o)');
  assert.equal(source[8].length,6);
  assert.ok(source[8].every(cell=>cell===null));
  const people=periodFigures(data,routine,history,'2026-10-01').people.map((p,i)=>({
    ...p,history:false,record:{reported_tax:i===0?0:null},
  }));
  const rows=monthlyMatrix('Dezembro de 2026',people,[],p=>p.planned.bonus);
  assert.deepEqual(rows[14],source[14]);
  assert.match(rows[15][1],/56,55/);
  assert.match(rows[15][5],/0,00/);
  assert.equal(rows[16][5],null);
  assert.equal(rows[19][5],null);
});
