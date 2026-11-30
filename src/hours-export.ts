export type ExportDay={
  day:string; entry:string; lunchMinutes:number|null; exit:string;
  base:number; extra:number; total:number; gross:number|null; notes:string;
};
export const hoursHeaders=['Dia','Entrada','Almoço','Saída','Total de Horas','Hora Adicional','Observação','','','','','',''];
const weekdays=['Domingo','Segunda-Feira','Terça-Feira','Quarta-Feira','Quinta-Feira','Sexta-Feira','Sábado'];
export const weekdayOf=(day:string)=>new Date(day+'T12:00:00Z').getUTCDay();
const dayLabel=(day:string)=>weekdays[weekdayOf(day)]+' ('+day.slice(8,10)+'/'+day.slice(5,7)+')';
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const round=(value:number)=>Math.round(value*100)/100;
const summary=(days:ExportDay[])=>({
  base:days.reduce((s,d)=>s+d.base,0),
  hours:days.reduce((s,d)=>s+d.total,0),
  gross:days.length&&days.every(d=>d.gross!==null)?round(days.reduce((s,d)=>s+(d.gross??0),0)):null,
});
export function duration(hours:number,seconds=false){
  const units=Math.round(hours*(seconds?3600:60));
  const h=Math.floor(units/(seconds?3600:60));
  const m=Math.floor(units/(seconds?60:1))%60;
  return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+(seconds?':'+String(units%60).padStart(2,'0'):'');
}
const chronological=(rows:ExportDay[])=>[...rows].sort((a,b)=>a.day.localeCompare(b.day));
const clockSerial=(value:string)=>value?/^\d{2}:\d{2}$/.test(value)?(Number(value.slice(0,2))*60+Number(value.slice(3,5)))/1440:null:null;
export function hoursFilename(month:string,name:string){
  const label=new Intl.DateTimeFormat('pt-BR',{month:'long',timeZone:'UTC'}).format(new Date(month+'T12:00:00Z'));
  const safe=name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').trim()||'Usuário';
  return 'Horas - '+label.charAt(0).toUpperCase()+label.slice(1)+' '+month.slice(0,4)+' - '+safe;
}
export function hoursCsv(rows:ExportDay[],rate:number|null){
  const days=chronological(rows),{base,hours,gross}=summary(days);
  const table:Array<Array<string>>=[hoursHeaders,...days.map(d=>[dayLabel(d.day),d.entry,d.lunchMinutes===null?'':duration(d.lunchMinutes/60),d.exit,duration(d.base),d.extra?duration(d.extra):'',d.notes])];
  if(table.length===1)table.push([]);
  table[1][8]='Valor da Hora';
  table[1][9]=rate===null?'':money.format(rate);
  table.push([],[],['Total','','','',duration(base,true),'',duration(hours,true)],
    ['Total em Reais','','','','','',gross===null?'':money.format(gross)],[],[],
    ['Total','','','','','',gross===null?'':money.format(gross)]);
  const field=(raw:string|undefined)=>{
    const value=raw??'';
    const safe=/^[\s\u0000-\u0020]*[=+@-]/.test(value)?"'"+value:value;
    return /[";\r\n]/.test(safe)?'"'+safe.replaceAll('"','""')+'"':safe;
  };
  return '\uFEFF'+table.map(row=>Array.from({length:13},(_,i)=>field(row[i])).join(';')).join('\r\n')+'\r\n';
}
export async function hoursXlsx(rows:ExportDay[],rate:number|null){
  const {Workbook}=(await import('exceljs')).default;
  const workbook=new Workbook();
  const sheet=workbook.addWorksheet('Horas');
  sheet.columns=[28,12,12,12,18,18,34,4,19,18,4,4,4].map(width=>({width}));
  sheet.views=[{state:'frozen',ySplit:1}];
  sheet.addRow(hoursHeaders);
  sheet.getRow(1).font={bold:true,color:{argb:'FFF1F4F8'}};
  sheet.getRow(1).height=24;
  for(let i=1;i<=13;i++)sheet.getCell(1,i).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A2330'}};
  const days=chronological(rows),{base,hours,gross}=summary(days);
  for(const d of days){
    const line=sheet.addRow([dayLabel(d.day),clockSerial(d.entry),d.lunchMinutes===null?null:d.lunchMinutes/1440,
      clockSerial(d.exit),d.base/24,d.extra?d.extra/24:null,d.notes]);
    for(let col=2;col<=6;col++)line.getCell(col).numFmt='hh:mm';
  }
  const brl='"R$" #,##0.00', last=Math.max(2,days.length+1);
  sheet.getCell('I2').value='Valor da Hora';
  sheet.getCell('J2').value=rate;
  sheet.getCell('J2').numFmt=brl;
  const total=last+3;
  sheet.getCell(total,1).value='Total';
  sheet.getCell(total,5).value={formula:'SUM(E2:E'+last+')',result:base/24};
  sheet.getCell(total,7).value={formula:'SUM(E2:F'+last+')',result:hours/24};
  for(const col of [5,7])sheet.getCell(total,col).numFmt='[h]:mm:ss';
  sheet.getCell(total+1,1).value='Total em Reais';
  if(gross!==null)sheet.getCell(total+1,7).value=rate!==null&&days.every(d=>Math.abs(round(d.total*rate)-(d.gross??0))<.001)
    ?{formula:'ROUND(G'+total+'*24*J2,2)',result:gross}:gross;
  sheet.getCell(total+4,1).value='Total';
  if(gross!==null)sheet.getCell(total+4,7).value={formula:'SUM(G'+(total+1)+':G'+(total+3)+')',result:gross};
  for(let row=total+1;row<=total+4;row++)sheet.getCell(row,7).numFmt=brl;
  sheet.getRow(total).font={bold:true};
  sheet.getRow(total+4).font={bold:true};
  return workbook.xlsx.writeBuffer();
}
