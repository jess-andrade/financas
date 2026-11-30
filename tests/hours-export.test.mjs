import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ExcelJS from 'exceljs';
import {hoursCsv,hoursFilename,hoursXlsx} from '../src/hours-export.ts';
const {Workbook}=ExcelJS;
const serial=value=>value instanceof Date?(value-Date.UTC(1899,11,30))/86400000:value;

const reference=readFileSync(new URL('../Horas - Abril 2026 - Luiz.csv',import.meta.url),'utf8').replace(/^\uFEFF/,'').split(/\r?\n/);
const fixture=reference.slice(1,21).map((line,index)=>{
  const [label,entry,,exit]=line.split(';');
  // The first reference row has a divergent month. Use 01/04 in this synthetic April fixture.
  const day='2026-04-'+(index===0?'01':label.match(/\((\d{2})\//)[1]);
  return {day,entry,exit,lunchMinutes:60,base:8,extra:0,total:8,gross:360,notes:index===0?'=1+1':''};
});

test('CSV preserva a referência de 13 colunas, duas linhas vazias e o total de 160 horas',()=>{
  const csv=hoursCsv([...fixture].reverse(),45);
  const rows=csv.slice(1).trimEnd().split('\r\n').map(line=>line.split(';'));
  assert.equal(csv.charCodeAt(0),0xfeff);
  assert.deepEqual(rows[0],reference[0].split(';'));
  assert.ok(rows.every(row=>row.length===13));
  assert.equal(rows[1][0],'Quarta-Feira (01/04)');
  assert.equal(rows[1][6],"'=1+1");
  assert.equal(rows[1][8],'Valor da Hora');
  assert.match(rows[1][9],/45,00/);
  assert.ok(rows[21].every(value=>value==='')&&rows[22].every(value=>value===''));
  assert.equal(rows[23][4],'160:00:00');
  assert.equal(rows[23][6],'160:00:00');
  assert.match(rows[24][6],/7\.200,00/);
  assert.match(rows[27][6],/7\.200,00/);
  assert.equal(hoursFilename('2026-04-01','Luiz'),'Horas - Abril 2026 - Luiz');
});

test('XLSX reabre com horários, valores numéricos e fórmulas na posição correta',async()=>{
  const bytes=await hoursXlsx(fixture,45);
  const workbook=new Workbook();
  await workbook.xlsx.load(bytes);
  const sheet=workbook.getWorksheet('Horas');
  assert.equal(sheet.getCell('I2').value,'Valor da Hora');
  assert.equal(sheet.getCell('J2').value,45);
  assert.equal(serial(sheet.getCell('B2').value),450/1440);
  assert.equal(sheet.getCell('B2').numFmt,'hh:mm');
  assert.equal(sheet.getCell('G2').value,'=1+1');
  assert.equal(sheet.getCell('E24').formula,'SUM(E2:E21)');
  assert.equal(serial(sheet.getCell('E24').result),160/24);
  assert.equal(sheet.getCell('G24').formula,'SUM(E2:F21)');
  assert.equal(serial(sheet.getCell('G24').result),160/24);
  assert.equal(sheet.getCell('G24').numFmt,'[h]:mm:ss');
  assert.equal(sheet.getCell('G25').result,7200);
  assert.equal(sheet.getCell('G28').result,7200);
});

test('XLSX contabiliza adicional uma vez',async()=>{
  const workbook=new Workbook();
  await workbook.xlsx.load(await hoursXlsx([{...fixture[0],extra:2,total:10,gross:450}],45));
  const sheet=workbook.getWorksheet('Horas');
  assert.equal(serial(sheet.getCell('E5').result),8/24);
  assert.equal(serial(sheet.getCell('G5').result),10/24);
  assert.equal(sheet.getCell('G6').result,450);
});
