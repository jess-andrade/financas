export type ExportCell=string|number|null;
export type ExportSheet={name:string;rows:ExportCell[][];currencyColumns?:number[]};
export function downloadFile(name:string,blob:Blob){
  const url=URL.createObjectURL(blob), link=document.createElement('a');
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function exportCsv(name:string,rows:ExportCell[][]){
  const value=(cell:ExportCell)=>{
    const raw=cell===null?'':typeof cell==='number'?String(cell).replace('.',','):cell;
    const safe=typeof cell==='string'&&/^[\s\u0000-\u0020]*[=+@-]/.test(raw)?"'"+raw:raw;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  downloadFile(name+'.csv',new Blob(['\uFEFF',rows.map(row=>row.map(value).join(';')).join('\r\n'),'\r\n'],{type:'text/csv;charset=utf-8'}));
}
export async function exportXlsx(name:string,tabs:ExportSheet[]){
  const {Workbook}=(await import('exceljs')).default;
  const workbook=new Workbook();
  for(const tab of tabs){
    const sheet=workbook.addWorksheet(tab.name.slice(0,31));
    sheet.addRows(tab.rows);
    sheet.getRow(1).font={bold:true};
    for(const [index,column] of sheet.columns.entries()){
      column.width=18;
      if(tab.currencyColumns?.includes(index))column.numFmt='"R$" #,##0.00';
    }
    sheet.views=[{state:'frozen',ySplit:1}];
  }
  downloadFile(name+'.xlsx',new Blob([new Uint8Array(await workbook.xlsx.writeBuffer())],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}
