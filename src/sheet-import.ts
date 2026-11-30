import type {ICellData,IWorkbookData} from '@univerjs/presets';

export const sheetMime={csv:'text/csv',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'} as const;
export type SheetExtension=keyof typeof sheetMime;
const cap=40_000;

function decodeCsv(bytes:Uint8Array){
  if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le').decode(bytes);
  if(bytes[0]===0xfe&&bytes[1]===0xff)return new TextDecoder('utf-16be').decode(bytes);
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{return new TextDecoder('windows-1252').decode(bytes);}
}

export function readCsv(bytes:Uint8Array){
  const content=decodeCsv(bytes).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const first=content.split(/\n/,1)[0].replace(/"(?:""|[^"])*"/g,'');
  const separator=[';',',','\t'].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
  const rows:string[][]=[];let row:string[]=[],value='',quoted=false,count=0;
  for(let index=0;index<=content.length;index++){
    const character=content[index]??'\n';
    if(character==='"'&&(quoted||!value)){
      if(quoted&&content[index+1]==='"'){value+='"';index++;}
      else quoted=!quoted;
    }else if(!quoted&&(character===separator||character==='\n')){
      if(++count>cap)throw new Error('Use um arquivo de até 40 mil células.');
      row.push(value);value='';
      if(character==='\n'){if(row.some(cell=>cell!==''))rows.push(row);row=[];}
    }else value+=character;
  }
  if(quoted)throw new Error('Há aspas sem fechamento no CSV.');
  return {rows,separator};
}

function checkZip(bytes:Uint8Array){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  for(let end=bytes.length-22;end>=Math.max(0,bytes.length-65_557);end--){
    if(view.getUint32(end,true)!==0x06054b50||end+22+view.getUint16(end+20,true)!==bytes.length)continue;
    const entries=view.getUint16(end+10,true);
    let offset=view.getUint32(end+16,true),total=0;
    for(let index=0;index<entries;index++){
      if(offset+46>end||view.getUint32(offset,true)!==0x02014b50)throw new Error('Estrutura XLSX inválida.');
      total+=view.getUint32(offset+24,true);
      if(total>25_000_000||entries>400)throw new Error('O conteúdo descompactado do XLSX é grande demais.');
      offset+=46+view.getUint16(offset+28,true)+view.getUint16(offset+30,true)+view.getUint16(offset+32,true);
    }
    if(entries>0)return;
  }
  throw new Error('Escolha um XLSX válido.');
}

function asCell(value:string|number|boolean):ICellData{
  return typeof value==='number'?{v:value,t:2}:typeof value==='boolean'?{v:Number(value),t:3}:{v:value,t:4};
}

export async function importSheet(bytes:Uint8Array,ext:SheetExtension,name:string){
  if(!bytes.length||bytes.length>2_000_000)throw new Error('Escolha um arquivo de até 2 MB.');
  const sheets:IWorkbookData['sheets']={};
  if(ext==='csv'){
    if(bytes.includes(0)&&!([0xfe,0xff].includes(bytes[0])&&[0xfe,0xff].includes(bytes[1])))throw new Error('CSV inválido.');
    const {rows,separator}=readCsv(bytes);
    if(!rows.length)throw new Error('O CSV está vazio.');
    const cellData=Object.fromEntries(rows.map((row,y)=>[y,Object.fromEntries(row.map((value,x)=>{
      const brazilian=separator!==','&&/^-?(?:[1-9]\d*|0|\d{1,3}(?:\.\d{3})+),\d+$/.test(value);
      const decimal=/^-?(?:[1-9]\d*|0)(?:\.\d+)?$/.test(value);
      const parsed=brazilian?Number(value.replaceAll('.','').replace(',','.')):decimal?Number(value):NaN;
      return [x,asCell(Number.isFinite(parsed)&&value.replace(/\D/g,'').length<=15?parsed:value)];
    }))]));
    sheets.principal={id:'principal',name:'Planilha 1',rowCount:Math.max(100,rows.length+10),columnCount:Math.max(26,...rows.map(row=>row.length)),cellData};
  }else{
    checkZip(bytes);
    const {Workbook}=(await import('exceljs')).default;
    const input=new Workbook();
    const buffer=Uint8Array.from(bytes).buffer;
    await input.xlsx.load(buffer);
    let count=0;
    if(input.worksheets.length>25)throw new Error('Importe até 25 abas por arquivo.');
    for(const sheet of input.worksheets){
      const id='aba-'+sheet.id,cellData:Record<number,Record<number,ICellData>>={};
      const rowData:NonNullable<IWorkbookData['sheets'][string]['rowData']>={};
      const columnData:NonNullable<IWorkbookData['sheets'][string]['columnData']>={};
      if(sheet.rowCount>100_000||sheet.columnCount>512)throw new Error('O XLSX excede as dimensões suportadas.');
      sheet.columns.forEach((column,index)=>{if(column.width||column.hidden)columnData[index]={w:Math.round((column.width??14)*7),hd:column.hidden?1:0};});
      sheet.eachRow(row=>{
        if(row.height||row.hidden)rowData[row.number-1]={h:row.height?Math.round(row.height/.75):undefined,hd:row.hidden?1:0};
        row.eachCell((source,column)=>{
          if(++count>cap)throw new Error('Use um arquivo de até 40 mil células.');
          if(source.isMerged&&source.master.address!==source.address)return;
          const value=source.value,formula=source.formula;
          const raw=formula?source.result:value;
          const plain=raw instanceof Date?raw.getTime()/86400000+25569:typeof raw==='number'||typeof raw==='boolean'?raw:source.text;
          const cell=asCell(plain);
          if(formula)cell.f='='+formula;
          const color=(argb?:string)=>argb&&/^[\da-f]{8}$/i.test(argb)?'#'+argb.slice(2):undefined;
          const textColor=color(source.font?.color?.argb),fill=source.fill;
          const background=fill?.type==='pattern'&&fill.pattern==='solid'?color(fill.fgColor?.argb):undefined;
          cell.s={ff:source.font?.name,fs:source.font?.size,bl:source.font?.bold?1:0,it:source.font?.italic?1:0,
            ul:source.font?.underline?{s:1}:undefined,cl:textColor?{rgb:textColor}:undefined,bg:background?{rgb:background}:undefined,
            n:source.numFmt?{pattern:source.numFmt}:undefined};
          (cellData[row.number-1]??={})[column-1]=cell;
        });
      });
      const mergeData=sheet.model.merges.map(range=>{
        const [start,end]=range.split(':').map(address=>sheet.getCell(address));
        return {startRow:Number(start.row)-1,endRow:Number(end.row)-1,startColumn:Number(start.col)-1,endColumn:Number(end.col)-1};
      });
      sheets[id]={id,name:sheet.name,rowCount:Math.max(100,sheet.rowCount+10),columnCount:Math.max(26,sheet.columnCount),cellData,rowData,columnData,mergeData};
    }
  }
  const sheetOrder=Object.keys(sheets);
  if(!sheetOrder.length)throw new Error('A planilha não contém abas.');
  return {name,locale:'ptBR',sheetOrder,sheets};
}
