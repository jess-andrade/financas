export type ExportCell=string|number|null;
export type ExportSheet={name:string;rows:ExportCell[][];currencyColumns?:number[]};
export function downloadFile(name:string,blob:Blob){
  const url=URL.createObjectURL(blob), link=document.createElement('a');
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
const real=/^\s*(-?)\s*R\$\s*(-|\d[\d.]*(?:,\d{1,2})?)\s*$/;
export function exportCsv(name:string,rows:ExportCell[][],separator=';'){
  const value=(cell:ExportCell)=>{
    const raw=cell===null?'':typeof cell==='number'?String(cell).replace('.',','):cell;
    const safe=typeof cell==='string'&&!real.test(raw)&&/^[\s\u0000-\u0020]*[=+@-]/.test(raw)?"'"+raw:raw;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  downloadFile(name+'.csv',new Blob(['\uFEFF',rows.map(row=>row.map(value).join(separator)).join('\r\n'),'\r\n'],{type:'text/csv;charset=utf-8'}));
}
export async function exportXlsx(name:string,tabs:ExportSheet[]){
  const {Workbook}=(await import('exceljs')).default;
  const workbook=new Workbook();
  for(const tab of tabs){
    const sheet=workbook.addWorksheet(tab.name.slice(0,31));
    sheet.addRows(tab.rows);
    sheet.eachRow(row=>row.eachCell(cell=>{
      if(typeof cell.value!=='string')return;
      const value=cell.value.trim(),match=real.exec(value);
      if(match){
        cell.value=match[2]==='-'?0:Number(match[1]+match[2].replaceAll('.','').replace(',','.'));
        cell.numFmt='"R$" #,##0.00;-"R$" #,##0.00;"R$" 0.00';
      }else if(/^\d+(?:[,.]\d+)?%$/.test(value)){
        cell.value=Number(value.slice(0,-1).replace(',','.'))/100;cell.numFmt='0.##%';
      }
    }));
    sheet.getRow(1).font={bold:true};
    for(const [index,column] of sheet.columns.entries()){
      column.width=18;
      if(tab.currencyColumns?.includes(index))column.numFmt='"R$" #,##0.00';
    }
    sheet.views=[{state:'frozen',ySplit:1}];
  }
  downloadFile(name+'.xlsx',new Blob([new Uint8Array(await workbook.xlsx.writeBuffer())],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}
