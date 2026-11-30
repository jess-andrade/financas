import {test} from 'node:test';
import assert from 'node:assert/strict';
import {operationRows,searchable} from '../src/operations.ts';

test('consolida compromissos e baixas com as respectivas datas e identifica estorno',()=>{
  const data={
    titles:[{id:'t',due:'2026-04-04',direction:'out',title:'Telefone',category_id:'serv',amount:90,
      payment_status:'partial',responsible:'luiz',notes:'Plano mensal'}],
    categories:[{id:'serv',name:'Serviços'}],
    cash:[
      {id:'p',kind:'payment',title_id:'t',day:'2026-04-03',amount:35,created_by:'luiz'},
      {id:'est',kind:'reversal',reverses:'p',title_id:'t',day:'2026-04-05',amount:35,created_by:'luiz'}
    ],
    moves:[{id:'r',kind:'deposit',destination_id:'a',day:'2026-04-02',amount:22,created_by:'luiz'}],
    reserves:[{id:'a',name:'Impostos'}],members:[{user_id:'luiz',name:'Luiz'}],
    professionals:[],payroll:[],deductions:[],work:[],
  };
  const rows=Object.fromEntries(operationRows(data).map(r=>[r.id,r]));
  assert.equal(rows['title-t'].kind,'payable');
  assert.equal(rows['title-t'].day,'2026-04-04');
  assert.equal(rows['cash-p'].day,'2026-04-03');
  assert.equal(rows['cash-p'].status,'reversed');
  assert.equal(rows['cash-est'].kind,'adjustment');
  assert.equal(rows['cash-p'].category,'Serviços');
  assert.equal(rows['move-r'].description,'Depósito · Impostos');
  assert.equal(rows['move-r'].responsible,'Luiz');
  assert.equal(searchable('Depósito · Serviços'),'deposito · servicos');
});
