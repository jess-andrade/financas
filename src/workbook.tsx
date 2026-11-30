import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,Download,Save} from 'lucide-react';
import {BooleanNumber,CellValueType,CommandType,LocaleType,createUniver,defaultTheme,type IBorderStyleData,type ICellData,type IWorkbookData} from '@univerjs/presets';
import {UniverSheetsCorePreset} from '@univerjs/preset-sheets-core';
import ptBR from '@univerjs/preset-sheets-core/locales/pt-BR';
import '@univerjs/preset-sheets-core/lib/index.css';
import {csv,db,result} from './data';
import {pendingEdit} from './edit-state';
import {Modal} from './ui';
import type {Sheet,SheetRow} from './workspace-data';
import {downloadFile} from './finance-export';

async function downloadWorkbook(snapshot:IWorkbookData,name:string){
  const {Workbook}=(await import('exceljs')).default;
  const output=new Workbook();
  const usedNames=new Set<string>();
  for(const id of snapshot.sheetOrder){
    const source=snapshot.sheets[id];
    if(!source)continue;
    const safe=(source.name??'').replace(/[\[\]:*?/\\]/g,' ').trim().slice(0,27)||'Planilha';
    let label=safe, index=2;
    while(usedNames.has(label.toLowerCase()))label=safe+' '+index++;
    usedNames.add(label.toLowerCase());
    const target=output.addWorksheet(label);
    const xSplit=source.freeze?.xSplit??0, ySplit=source.freeze?.ySplit??0;
    if(xSplit||ySplit)target.views=[{state:'frozen',xSplit,ySplit}];
    for(const [column,config] of Object.entries(source.columnData??{})){
      target.getColumn(Number(column)+1).width=Math.max(2,(config.w??110)/7);
      target.getColumn(Number(column)+1).hidden=config.hd===BooleanNumber.TRUE;
    }
    for(const [row,config] of Object.entries(source.rowData??{})){
      if(config.h)target.getRow(Number(row)+1).height=config.h*.75;
      target.getRow(Number(row)+1).hidden=config.hd===BooleanNumber.TRUE;
    }
    const cells=source.cellData as Record<string,Record<string,ICellData>>|undefined;
    for(const [row,columns] of Object.entries(cells??{}))for(const [column,cell] of Object.entries(columns)){
      const next=target.getCell(Number(row)+1,Number(column)+1);
      const value=cell.t===CellValueType.BOOLEAN?Boolean(cell.v):typeof cell.v==='string'||typeof cell.v==='number'?cell.v:null;
      next.value=cell.f?{formula:cell.f.replace(/^=/,''),result:value??undefined}:value;
      const style=typeof cell.s==='string'?snapshot.styles?.[cell.s]:cell.s;
      if(!style)continue;
      const argb=(rgb?:string|null|void)=>rgb&&/^#[a-f\d]{6}$/i.test(rgb)?{argb:'FF'+rgb.slice(1).toUpperCase()}:undefined;
      next.font={name:style.ff??undefined,size:style.fs??undefined,bold:style.bl===BooleanNumber.TRUE,italic:style.it===BooleanNumber.TRUE,
        underline:style.ul?.s===BooleanNumber.TRUE,color:argb(style.cl?.rgb)};
      const fill=argb(style.bg?.rgb);
      if(fill)next.fill={type:'pattern',pattern:'solid',fgColor:fill};
      if(style.n?.pattern)next.numFmt=style.n.pattern;
      const side=(edge:IBorderStyleData|null|undefined|void)=>{
        const color=argb(edge?.cl?.rgb??undefined);
        return edge?.s?{style:'thin' as const,color}:undefined;
      };
      if(style.bd)next.border={top:side(style.bd.t),bottom:side(style.bd.b),left:side(style.bd.l),right:side(style.bd.r)};
    }
    for(const merge of source.mergeData??[])target.mergeCells(merge.startRow+1,merge.startColumn+1,merge.endRow+1,merge.endColumn+1);
  }
  downloadFile(name+'.xlsx',new Blob([new Uint8Array(await output.xlsx.writeBuffer())],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}

function initialWorkbook(sheet:Sheet,rows:SheetRow[]):Partial<IWorkbookData>{
  if(sheet.workbook)return {...sheet.workbook,id:sheet.id,name:sheet.name} as Partial<IWorkbookData>;
  const cellData:Record<number,Record<number,ICellData>>={0:{}};
  const columnData:NonNullable<IWorkbookData['sheets'][string]['columnData']>={};
  sheet.columns.forEach((column,index)=>{
    cellData[0][index]={v:column.name,s:{bl:BooleanNumber.TRUE}};
    columnData[index]={w:column.width??145,hd:column.hidden?BooleanNumber.TRUE:BooleanNumber.FALSE};
    rows.forEach((row,i)=>{
      const v=row.cells[column.id];
      if(v==null)return;
      cellData[i+1]??={};
      cellData[i+1][index]=typeof v==='boolean'?{v:v?1:0,t:CellValueType.BOOLEAN}:
        {v,t:typeof v==='string'?CellValueType.FORCE_STRING:CellValueType.NUMBER};
    });
  });
  return {id:sheet.id,name:sheet.name,locale:LocaleType.PT_BR,sheetOrder:['principal'],
    sheets:{principal:{id:'principal',name:'Planilha 1',rowCount:Math.max(100,rows.length+21),columnCount:Math.max(26,sheet.columns.length+5),cellData,columnData}}};
}

type WorkbookProps={sheet:Sheet;rows:SheetRow[];editable:boolean;afterSave:(revision:number,workbook:Record<string,unknown>,name:string)=>void;back:()=>void};
export default function Workbook(props:WorkbookProps){
  const host=useRef<HTMLDivElement>(null),initial=useRef(props),afterSave=useRef(props.afterSave);
  const title=useRef(props.sheet.name);
  const actions=useRef<{flush:()=>Promise<boolean>;download:()=>void;xlsx:()=>Promise<void>;discard:()=>void;dirty:()=>boolean;mark:()=>void}|undefined>(undefined);
  const [status,setStatus]=useState(''),[failure,setFailure]=useState(''),[exit,setExit]=useState(false),[leaving,setLeaving]=useState(false);
  const [name,setName]=useState(props.sheet.name);
  useEffect(()=>{afterSave.current=props.afterSave;},[props.afterSave]);
  useEffect(()=>{
    if(!host.current)return;
    const {sheet,rows,editable}=initial.current, element=host.current;
    let revision=sheet.revision,timer:number|undefined,active=true,writing:Promise<boolean>|undefined;
    const key=Symbol();
    const {univer,univerAPI}=createUniver({locale:LocaleType.PT_BR,locales:{[LocaleType.PT_BR]:ptBR},
      presets:[UniverSheetsCorePreset({container:element,header:true,toolbar:true,formulaBar:true,contextMenu:true,disableAutoFocus:true})]});
    const workbook=univerAPI.createWorkbook(initialWorkbook(sheet,rows));
    workbook.setEditable(editable);
    let previousAccent='',previousDark:boolean|undefined;
    const theme=()=>{
      const root=document.documentElement;
      const accent=getComputedStyle(root).getPropertyValue('--user-accent').trim();
      if(accent&&accent!==previousAccent){
        previousAccent=accent;
        univerAPI.setTheme({...defaultTheme,primary:{...defaultTheme.primary,400:accent,500:accent,600:accent}});
      }
      const dark=root.dataset.theme==='dark';
      if(dark!==previousDark){previousDark=dark;univerAPI.toggleDarkMode(dark);}
    };
    theme();
    const observer=new MutationObserver(theme);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','style']});
    const snapshot=()=>({...workbook.save(),name:title.current.trim()});
    let written=JSON.stringify(snapshot());
    const dirty=()=>editable&&JSON.stringify(snapshot())!==written;
    async function flush():Promise<boolean>{
      window.clearTimeout(timer);
      if(!active||!editable)return true;
      if(writing){const saved=await writing;return saved&&flush();}
      const current=snapshot(), serialized=JSON.stringify(current);
      if(serialized===written){pendingEdit(key,false);setStatus('Salvo');return true;}
      pendingEdit(key,true);setStatus('Salvando…');setFailure('');
      writing=(async()=>{
        try{
          if(!current.name)throw new Error('Informe o título da planilha.');
          if(new TextEncoder().encode(serialized).length>4_900_000)throw new Error('A planilha atingiu o limite de 5 MB.');
          const saved=await result<{revision:number}|null>(db.from('custom_sheets').update({workbook:current,name:current.name})
            .eq('company_id',sheet.company_id).eq('id',sheet.id).eq('revision',revision).select('revision').maybeSingle());
          if(!saved)throw new Error('A planilha foi alterada em outra sessão. O rascunho continua aberto. Exporte os valores antes de atualizar.');
          revision=saved.revision;written=serialized;
          if(active){afterSave.current(revision,current as unknown as Record<string,unknown>,current.name);setStatus(dirty()?'Alterações pendentes':'Salvo');}
          return true;
        }catch(e){
          if(active){
            setStatus('Não foi possível salvar');
            setFailure(e instanceof Error?e.message:'Falha ao salvar a planilha.');
          }
          return false;
        }
      })();
      try{return await writing;}
      finally{writing=undefined;if(active)pendingEdit(key,dirty());}
    }
    function mark(){
      pendingEdit(key,true);setStatus('Alterações pendentes');
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>void flush(),600);
    }
    const event=univerAPI.addEvent(univerAPI.Event.CommandExecuted,({type})=>{
      if(editable&&type===CommandType.MUTATION)mark();
    });
    actions.current={
      flush,dirty,mark,discard:()=>{window.clearTimeout(timer);pendingEdit(key,false);},
      xlsx:()=>downloadWorkbook(workbook.save(),title.current.trim()||sheet.name),
      download:()=>{
        const values=workbook.getActiveSheet().getDataRange().getValues();
        const rowValues=values.map(row=>row.map(v=>typeof v==='number'?v:String(v??'')));
        const [header,...data]=rowValues;
        csv(title.current.trim()||sheet.name,header?.map(String)??[],data);
      },
    };
    return ()=>{
      active=false;window.clearTimeout(timer);observer.disconnect();event.dispose();univer.dispose();pendingEdit(key,false);actions.current=undefined;
    };
  },[]);
  return <div className="workbook">
    <div className="workbook-options">
      <button className="secondary" onClick={()=>{if(actions.current?.dirty())setExit(true);else props.back();}}><ArrowLeft size={16}/> Voltar</button>
      {props.editable&&<input className="workbook-title" aria-label="Título da planilha" value={name} maxLength={100}
        onChange={e=>{title.current=e.target.value;setName(e.target.value);actions.current?.mark();}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void actions.current?.flush();}}}/>}
      {props.editable&&<button className="primary" onClick={()=>void actions.current?.flush()}><Save size={15}/> Salvar</button>}
      <button className="secondary" onClick={()=>actions.current?.download()} title="Exporta os valores da aba atual, sem fórmulas, formatação ou outras abas"><Download size={15}/> CSV da aba</button>
      <button className="secondary" onClick={()=>void actions.current?.xlsx().catch(e=>setFailure(e instanceof Error?e.message:'Falha ao exportar XLSX.'))}><Download size={15}/> XLSX</button>
      <small role="status">{props.editable?status:'Somente leitura'}</small>
      {failure&&status==='Não foi possível salvar'&&<button className="subtle" onClick={()=>actions.current?.flush()}>Tentar novamente</button>}
    </div>
    {failure&&<p className="error" role="alert">{failure}</p>}
    <div ref={host} className="workbook-grid" aria-label="Editor de planilha"/>
    {exit&&<Modal title="Alterações pendentes" onClose={()=>{if(!leaving)setExit(false);}}>
      <div className="dialog-form">{failure&&<p className="error" role="alert">{failure}</p>}
        <button className="primary" disabled={leaving} onClick={async()=>{
          setLeaving(true);
          const api=actions.current;
          if(api&&await api.flush()&&!api.dirty()){api.discard();props.back();}
          setLeaving(false);
        }}>Salvar e sair</button>
        <button className="secondary" disabled={leaving||status==='Salvando…'} onClick={()=>{actions.current?.discard();props.back();}}>Descartar alterações</button>
        <button className="text" disabled={leaving} onClick={()=>setExit(false)}>Continuar editando</button>
      </div>
    </Modal>}
  </div>;
}
