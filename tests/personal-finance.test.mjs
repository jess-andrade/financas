import test from 'node:test';
import assert from 'node:assert/strict';
import {centsTotal,expenseDates,installmentSchedule,payTermAt,realizedSpending,savings,spending} from '../src/personal-finance-model.ts';
import {holidayName} from '../src/holidays.ts';
import {occurs,paymentWindow} from '../src/calendar-model.ts';
import {importSheet} from '../src/sheet-import.ts';
import ExcelJS from 'exceljs';

test('gasto sem data entra na competência sem virar compromisso',()=>{
  const dates=expenseDates(null,'2026-11-01');
  assert.deepEqual(dates,{purchased_on:null,competence:'2026-11-01',due:'2026-11-01'});
  const expense={...dates,origin:'personal_expense',direction:'out',status:'open',amount:150,outstanding:0,settled:150};
  const commitment={...expense,origin:'manual',outstanding:200,settled:0,amount:200};
  assert.equal(realizedSpending([expense,commitment],'2026-11-01','2026-11-30').total,150);
  assert.equal(realizedSpending([expense],'2026-12-01','2026-12-31').total,0);
});

test('próximos pagamentos obedecem recorrência, exclusões e confirmação',()=>{
  const event={day:'2026-10-31',repeat_rule:'monthly',event_kind:'payment',done:false,excluded_days:['2026-11-30']};
  const {upcoming,overdue}=paymentWindow([event,{...event,done:true},{...event,event_kind:'receipt'}],'2026-11-29');
  assert.deepEqual(upcoming.map(x=>x.day),['2026-12-31']);
  assert.deepEqual(overdue.map(x=>x.day),['2026-10-31']);
});

test('importa CSV brasileiro com Windows-1252, valores e códigos literais',async()=>{
  const csv=Buffer.from('Descrição;Preço;Código\r\n"Compras; mês";1.234,56;001\r\n','latin1');
  const {sheets}=await importSheet(csv,'csv','Gastos');
  assert.equal(sheets.principal.cellData[0][0].v,'Descrição');
  assert.equal(sheets.principal.cellData[1][0].v,'Compras; mês');
  assert.equal(sheets.principal.cellData[1][1].v,1234.56);
  assert.equal(sheets.principal.cellData[1][2].v,'001');
});

test('importa abas, fórmulas, estilos e mesclagem do XLSX',async()=>{
  const workbook=new ExcelJS.Workbook();
  const one=workbook.addWorksheet('Primeira'),two=workbook.addWorksheet('Segunda');
  one.getCell('A1').value=27;one.getCell('A1').font={bold:true,color:{argb:'FF993344'}};
  one.getCell('B1').value={formula:'A1*2',result:54};one.mergeCells('A2:B2');
  two.getCell('A1').value='Outra aba';
  const {sheets,sheetOrder}=await importSheet(new Uint8Array(await workbook.xlsx.writeBuffer()),'xlsx','Importação');
  const [a,b]=sheetOrder.map(id=>sheets[id]);
  assert.equal(b.cellData[0][0].v,'Outra aba');
  assert.equal(a.cellData[0][0].s.cl.rgb,'#993344');
  assert.equal(a.cellData[0][1].f,'=A1*2');
  assert.deepEqual(a.mergeData,[{startRow:1,endRow:1,startColumn:0,endColumn:1}]);
});
import {nativeAnswer} from '../supabase/functions/financial-assistant/native.ts';
import {actualReceipts,sourceForecast} from '../src/income-model.ts';
import {exportCsv,exportXlsx} from '../src/finance-export.ts';

test('exporta o histórico em abas e preserva moeda e horas como números',async()=>{
  const files=[];
  const prior=globalThis.document;
  globalThis.document={createElement:()=>({click(){files.push({name:this.download,blob:fetch(this.href).then(r=>r.blob())});}})};
  try{
    const matrix=[['Mês','Receitas','Horas'],['2026-11',32500.5,160]];
    exportCsv('Histórico',matrix);
    await exportXlsx('Histórico',[{name:'Resumo mensal',rows:matrix,currencyColumns:[1]},
      ...['Receitas','Gastos','Economia','Histórico salarial'].map(name=>({name,rows:matrix}))]);
    const csv=await (await files[0].blob).text();
    assert.ok(csv.includes('"2026-11";"32500,5";"160"'));
    const xlsx=new ExcelJS.Workbook();
    await xlsx.xlsx.load(await (await files[1].blob).arrayBuffer());
    assert.deepEqual(xlsx.worksheets.map(s=>s.name),['Resumo mensal','Receitas','Gastos','Economia','Histórico salarial']);
    assert.equal(xlsx.worksheets[0].getCell('B2').value,32500.5);
    assert.equal(xlsx.worksheets[0].getCell('B2').numFmt,'"R$" #,##0.00');
    assert.equal(xlsx.worksheets[0].getCell('C2').value,160);
  }finally{if(prior)globalThis.document=prior;else delete globalThis.document;}
});

test('renda prevista soma fontes vigentes e mantém remuneração histórica fora do caixa',()=>{
  const income={
    sources:[
      {id:'fixed',active:true,starts_on:'2026-01-01',ends_on:null},
      {id:'variable',active:true,starts_on:'2026-01-01',ends_on:null},
      {id:'archived',active:false,starts_on:'2026-01-01',ends_on:'2026-11-30'},
    ],
    terms:[
      {source_id:'fixed',effective:'2026-01-01',mode:'fixed',gross:5000,net:null,fixed_deduction:200,percent_deduction:10},
      {source_id:'variable',effective:'2026-01-01',mode:'variable',net:900},
    ],
    history:[{source_id:'archived',competence:'2026-11-01',net:2500}],
  };
  const forecast=sourceForecast(income,'2026-11-01');
  assert.deepEqual(forecast.map(item=>item.net),[4300,900]);
  const receipts=actualReceipts({titles:[
    {id:'p',title:'Título futuro',direction:'in',amount:5000,due:'2026-11-20',status:'open',origin:'manual'},
    {id:'r',title:'Recebido',direction:'in',amount:4300,due:'2026-11-10',status:'open',origin:'income_recurring',income_source_id:'fixed'},
  ],cash:[]},{start:'2026-11-01',end:'2026-11-30'});
  assert.equal(receipts.total,4300);
  assert.equal(receipts.records.length,1);
});

test('parcelamento usa o valor exato e a competência de cada vencimento',()=>{
  const plan=installmentSchedule(100,3,'2027-01-31');
  assert.deepEqual(plan.map(x=>x.due),['2027-01-31','2027-02-28','2027-03-31']);
  assert.equal(centsTotal(plan,x=>x.amount),100);
  const titles=plan.map(x=>({...x,direction:'out',status:'open',outstanding:x.amount,purchase_total:100}));
  assert.deepEqual(spending(titles,'2027-02-01','2027-02-28'),{rows:[titles[1]],total:33.33,pending:33.33,paid:0});
});

test('economia usa competência, deduz retiradas e ignora transferências e saldo inicial',()=>{
  const rows=[
    {kind:'deposit',day:'2026-11-05',reference_month:'2026-10-01',amount:500,source_id:null,destination_id:'a'},
    {kind:'withdrawal',day:'2026-10-20',amount:125,source_id:'a',destination_id:null},
    {kind:'transfer',day:'2026-10-20',amount:100,source_id:'a',destination_id:'b'},
    {kind:'adjustment',day:'2026-10-20',amount:5000,source_id:null,destination_id:'b'},
  ];
  assert.deepEqual(savings(rows,'2026-10-01','2026-10-31'),{deposits:500,withdrawals:125,net:375,count:2});
});

test('vigência salarial não muda o valor aplicado a um mês anterior',()=>{
  const terms=[
    {valid_from:'2026-12-01',mode:'fixed',monthly_amount:4000,payday:31},
    {valid_from:'2026-10-01',mode:'fixed',monthly_amount:3000,payday:30},
  ];
  assert.equal(payTermAt(terms,'2026-11-01')?.monthly_amount,3000);
  assert.equal(payTermAt(terms,'2026-12-01')?.monthly_amount,4000);
  assert.equal(payTermAt(terms,'2026-09-01'),undefined);
});

test('recorrência, limite da série e feriados têm regras explícitas',()=>{
  assert.equal(occurs('2026-01-31','2026-02-28','monthly',null,1,true),true);
  assert.equal(occurs('2026-01-31','2026-03-31','monthly','2026-02-28',1,true),false);
  assert.equal(occurs('2026-11-01','2026-11-07','interval',null,3,true),true);
  assert.equal(holidayName('2026-11-02'),'Finados');
  assert.equal(holidayName('2026-11-20'),'Dia Nacional de Zumbi e da Consciência Negra');
  assert.equal(holidayName('2026-02-17'),undefined);
});

test('assistente não declara saldo disponível quando a conta está ausente',()=>{
  const result=nativeAnswer('Há risco de saldo negativo?',{accounts:[],titles:[],reserves:[],categories:[]});
  assert.match(result.content,/ainda não está informado/);
  assert.equal(result.payload.metrics,undefined);
});
