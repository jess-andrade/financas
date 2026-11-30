import {test} from 'node:test';
import assert from 'node:assert/strict';
import {periodFigures,latestReportedReserve,monthDates,totalKnown} from '../src/routine-model.ts';
import {prepareHistory} from '../scripts/historical-import.mjs';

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
