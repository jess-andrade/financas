import {lazy,Suspense,useState,type FormEvent} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Archive,ArrowLeft,Copy,Download,Folder,FolderPlus,Plus,Star,Table2,Upload} from 'lucide-react';
import {db,list,result,supabase} from './data';
import {Empty,Modal,Panel,Table} from './ui';
import {canLeaveEdits} from './edit-state';
import {loadSheetRows,type Cell,type Column,type ColumnKind,type Sheet,type SheetFolder} from './workspace-data';
import {ColorField} from './visual-fields';
import {downloadFile} from './finance-export';

const Workbook=lazy(()=>import('./workbook'));

const templates:Record<string,[string,ColumnKind][]>={
  'Em branco':[['Descrição','text']],
  'Controle mensal de gastos':[['Data','date'],['Despesa','text'],['Categoria','text'],['Valor','currency']],
  'Cartão de crédito':[['Data','date'],['Compra','text'],['Parcela','number'],['Valor','currency'],['Pago','boolean']],
  'Planejamento financeiro':[['Mês','text'],['Objetivo','text'],['Previsto','currency'],['Realizado','currency']],
  'Controle de receitas':[['Data','date'],['Fonte','text'],['Valor','currency'],['Recebido','boolean']],
  'Metas financeiras':[['Meta','text'],['Prazo','date'],['Valor alvo','currency'],['Acumulado','currency']],
  'Investimentos':[['Ativo','text'],['Data','date'],['Valor','currency'],['Rentabilidade','percent']],
  'Assinaturas':[['Serviço','text'],['Renovação','date'],['Valor','currency'],['Ativa','boolean']],
  'Dívidas':[['Credor','text'],['Vencimento','date'],['Valor','currency'],['Quitada','boolean']],
};
const makeColumn=(name:string,type:ColumnKind):Column=>({id:crypto.randomUUID(),name,type});
const storage=()=>supabase.storage.from('finance-sheet-originals');
const originalPath=(sheet:Sheet)=>sheet.company_id+'/'+sheet.id+'.'+sheet.original_ext;
const folderRoute=(id?:string|null)=>id?'planilhas/pasta-'+id:'planilhas';
const saveFavorite=(sheet:Sheet,favorite:boolean)=>favorite
  ? result(db.from('sheet_favorites').delete().eq('company_id',sheet.company_id).eq('sheet_id',sheet.id))
  : result(db.from('sheet_favorites').insert({company_id:sheet.company_id,sheet_id:sheet.id}));
type CatalogProps={company:string;sheets:Sheet[];favoriteIds:string[];writable:boolean;refresh:()=>void;go:(s:string)=>void;id?:string};
export function SheetCatalog(props:CatalogProps){
  const {company,sheets,refresh,go,id,writable}=props;
  const [create,setCreate]=useState(false),[error,setError]=useState(''),[archived,setArchived]=useState(false);
  const [search,setSearch]=useState(''),[busy,setBusy]=useState(false),[drag,setDrag]=useState(false);
  const [folderEdit,setFolderEdit]=useState<SheetFolder|'new'>(),[file,setFile]=useState<File>();
  const folderQuery=useQuery({queryKey:['sheet-folders',company],queryFn:()=>list<SheetFolder>('sheet_folders',company,'name')});
  const folders=folderQuery.data??[];
  const selected=sheets.find(s=>s.id===id&&s.deleted_at===null);
  const folder=folders.find(item=>id==='pasta-'+item.id),folderId=folder?.id??null;
  const trail:SheetFolder[]=[];
  for(let part=folder;part&&!trail.includes(part);part=folders.find(item=>item.id===part?.parent_id))trail.unshift(part);
  const matches=(name:string)=>name.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR'));
  const visibleFolders=folders.filter(f=>f.parent_id===folderId&&matches(f.name));
  const visibleSheets=sheets.filter(s=>(s.folder_id??null)===folderId&&s.archived===archived&&!s.deleted_at&&matches(s.name));
  const currentFolder=folderEdit==='new'?undefined:folderEdit;
  async function operation(task:()=>Promise<void>){
    if(busy)return;setBusy(true);setError('');
    try{await task();}
    catch(e){setError(e instanceof Error?e.message:'Não foi possível concluir.');}
    finally{setBusy(false);}
  }
  async function make(name:string,columns:Column[],rows:Record<string,Cell>[]=[],workbook?:Record<string,unknown>|null){
    const sheet=await result<Sheet>(db.from('custom_sheets').insert({company_id:company,folder_id:selected?.folder_id??folderId,name,columns,...(workbook?{workbook}: {})}).select().single());
    if(rows.length)await result(db.from('custom_rows').insert(rows.map(cells=>({company_id:company,sheet_id:sheet.id,cells}))));
    refresh();setCreate(false);go('planilhas/'+sheet.id);
  }
  async function importFile(file:File,mode:string){
    const ext=file.name.split('.').pop()?.toLowerCase();
    if(ext!=='csv'&&ext!=='xlsx')throw new Error('Escolha um arquivo CSV ou XLSX.');
    if(file.size>2_000_000)throw new Error('Escolha um arquivo de até 2 MB.');
    const name=file.name.replace(/\.(csv|xlsx)$/i,'').trim().slice(0,100)||'Planilha importada';
    const {importSheet,sheetMime}=await import('./sheet-import');
    const workbook=await importSheet(new Uint8Array(await file.arrayBuffer()),ext,name);
    if(mode==='editable'){await make(name,[],[],workbook);setFile(undefined);return;}
    const sheet=await result<Sheet>(db.from('custom_sheets').insert({company_id:company,folder_id:folderId,name,original_ext:ext,original_name:file.name.slice(0,255)}).select().single());
    try{await result(storage().upload(originalPath(sheet),file,{contentType:sheetMime[ext]}));}
    catch(e){
      await db.from('custom_sheets').update({deleted_at:new Date().toISOString()}).eq('company_id',company).eq('id',sheet.id);
      throw e;
    }
    setFile(undefined);refresh();go('planilhas/'+sheet.id);
  }
  if(selected){
    const back=()=>go(folderRoute(selected.folder_id));
    const parent=folders.find(f=>f.id===selected.folder_id);
    const favorite=props.favoriteIds.includes(selected.id);
    return selected.original_ext?<OriginalSheet key={selected.id} sheet={selected} {...{writable,folders,refresh,back,favorite}}/>:
      <Spreadsheet key={selected.id} sheet={selected} folderName={parent?.name} {...{writable,refresh,back,folders,favorite}} make={make}/>;
  }
  return <Panel title="Biblioteca de planilhas" action={writable&&<div className="row-actions">
    <button className="secondary" onClick={()=>{setError('');setFolderEdit('new');}}><FolderPlus size={16}/> Nova pasta</button>
    <label className="secondary contextual-upload"><Upload size={16}/> Importar arquivo<input type="file" accept=".csv,.xlsx" onChange={e=>{
      const next=e.target.files?.[0];if(next){setError('');setFile(next);}e.target.value='';
    }}/></label>
    <button className="primary" onClick={()=>{setError('');setCreate(true);}}><Plus size={16}/> Nova planilha</button></div>}>
    <div className={'sheet-index'+(drag?' sheet-drag':'')} onDragOver={e=>{if(writable&&e.dataTransfer.types.includes('Files')){e.preventDefault();setDrag(true);}}}
      onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))setDrag(false);}} onDrop={e=>{
        if(!writable)return;e.preventDefault();setDrag(false);const next=e.dataTransfer.files[0];if(next){setError('');setFile(next);}
      }}>
      <nav className="sheet-breadcrumb" aria-label="Pastas"><button className="text" onClick={()=>go(folderRoute())}>Planilhas</button>
        {trail.map(f=><span key={f.id}> / <button className="text" aria-current={f.id===folderId?'page':undefined} onClick={()=>go(folderRoute(f.id))}>{f.name}</button></span>)}</nav>
      <div className="row-actions"><input aria-label="Buscar nesta pasta" placeholder="Buscar nesta pasta" value={search} onChange={e=>setSearch(e.target.value)}/>
        <button className="text" onClick={()=>setArchived(!archived)}>{archived?'Ver ativas':'Ver arquivadas'}</button>
        {folder&&writable&&<button className="text" onClick={()=>{setError('');setFolderEdit(folder);}}>Gerenciar pasta</button>}</div>
      {visibleFolders.map(f=><button className="sheet-item" key={f.id} onClick={()=>go(folderRoute(f.id))}><Folder size={18}/><strong>{f.name}</strong></button>)}
      {visibleSheets.map(s=><button className="sheet-item" key={s.id} onClick={()=>go('planilhas/'+s.id)}>
        <Table2 size={18} style={{color:s.color}}/><span><strong>{s.name}</strong><small>{s.original_ext?s.original_ext.toUpperCase()+' · Arquivo original':s.description||'Planilha editável'}</small></span>
        {props.favoriteIds.includes(s.id)&&<Star size={15}/>}</button>)}
      {!visibleFolders.length&&!visibleSheets.length&&<Empty title={search?'Nenhum resultado':archived?'Sem planilhas arquivadas':'Pasta vazia'}>{writable&&!search&&!archived?'Crie uma planilha ou arraste um CSV ou XLSX para cá.':undefined}</Empty>}
      {folderQuery.error&&<p className="error" role="alert">{folderQuery.error.message}</p>}
      {error&&!file&&!folderEdit&&!create&&<p className="error" role="alert">{error}</p>}</div>
    {create&&<Modal title="Nova planilha" onClose={()=>{if(!busy)setCreate(false);}}><form className="dialog-form" onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);
      void operation(()=>make(String(f.get('name')).trim(),templates[String(f.get('model'))].map(([n,t])=>makeColumn(n,t))));
    }}><label className="field"><span>Nome</span><input name="name" required maxLength={100}/></label>
      <label className="field"><span>Modelo</span><select name="model">{Object.keys(templates).map(model=><option key={model}>{model}</option>)}</select></label>
      {error&&<p className="error">{error}</p>}<footer><button className="primary" disabled={busy}>Criar</button></footer></form></Modal>}
    {file&&<Modal title="Importar planilha" onClose={()=>{if(!busy)setFile(undefined);}}><form className="dialog-form" onSubmit={e=>{
      e.preventDefault();const mode=String(new FormData(e.currentTarget).get('mode'));void operation(()=>importFile(file,mode));
    }}><strong>{file.name}</strong>
      <label className="row-actions"><input type="radio" name="mode" value="original" defaultChecked/> Arquivo para consulta</label>
      <label className="row-actions"><input type="radio" name="mode" value="editable"/> Planilha editável</label>
      <p>A edição importa células, fórmulas e estilos suportados. Macros, gráficos, tabelas dinâmicas e outros recursos avançados podem ser omitidos. Até 2 MB por arquivo e 25 originais por espaço.</p>
      {error&&<p className="error" role="alert">{error}</p>}<footer><button className="primary" disabled={busy}>{busy?'Importando…':'Importar'}</button></footer>
    </form></Modal>}
    {folderEdit&&<Modal title={currentFolder?'Gerenciar pasta':'Nova pasta'} onClose={()=>{if(!busy)setFolderEdit(undefined);}}><form className="dialog-form" onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget),name=String(f.get('name')).trim();
      void operation(async()=>{
        if(currentFolder)await result(db.from('sheet_folders').update({name,parent_id:f.get('parent')||null}).eq('company_id',company).eq('id',currentFolder.id).select('id').single());
        else await result(db.from('sheet_folders').insert({company_id:company,name,parent_id:folderId}));
        setFolderEdit(undefined);await folderQuery.refetch();
      });
    }}><label className="field">Nome<input name="name" required maxLength={100} defaultValue={currentFolder?.name}/></label>
      {currentFolder&&<label className="field">Pasta superior<select name="parent" defaultValue={currentFolder.parent_id??''}><option value="">Biblioteca</option>
        {folders.filter(f=>f.id!==currentFolder.id).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
      {error&&<p className="error" role="alert">{error}</p>}<footer>{currentFolder&&<button type="button" className="text danger" disabled={busy} onClick={()=>{
        const names=[...folders.filter(f=>f.parent_id===currentFolder.id),...sheets.filter(s=>s.folder_id===currentFolder.id&&!s.deleted_at)].map(f=>f.name);
        if(window.confirm(names.length?'Excluir a pasta e mover para a pasta superior: '+names.join(', ')+'?':'Excluir esta pasta vazia?'))
          void operation(async()=>{await result(db.rpc('remove_sheet_folder',{c:company,folder:currentFolder.id}));setFolderEdit(undefined);refresh();await folderQuery.refetch();go(folderRoute(currentFolder.parent_id));});
      }}>Excluir pasta</button>}<button className="primary" disabled={busy}>Salvar pasta</button></footer>
    </form></Modal>}
  </Panel>;
}

function FolderSelect({folders,value}:{folders:SheetFolder[];value?:string|null}){
  return <label className="field">Pasta<select name="folder_id" defaultValue={value??''}><option value="">Biblioteca</option>
    {folders.map(f=><option value={f.id} key={f.id}>{f.name}</option>)}</select></label>;
}

function OriginalSheet({sheet,folders,writable,refresh,back,favorite}:{sheet:Sheet;folders:SheetFolder[];writable:boolean;refresh:()=>void;back:()=>void;favorite:boolean}){
  const [index,setIndex]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false),[editing,setEditing]=useState(false);
  const ext=sheet.original_ext!;
  const preview=useQuery({queryKey:['original-sheet',sheet.company_id,sheet.id],gcTime:0,retry:false,queryFn:async()=>{
    const blob=await result<Blob>(storage().download(originalPath(sheet)));
    const {importSheet}=await import('./sheet-import');
    return {blob,...await importSheet(new Uint8Array(await blob.arrayBuffer()),ext,sheet.name)};
  }});
  const current=preview.data?.sheets[preview.data.sheetOrder[index]];
  const matrix=Object.entries(current?.cellData??{}).sort(([a],[b])=>Number(a)-Number(b)).slice(0,50);
  async function run(action:()=>Promise<void>){
    if(busy)return;setBusy(true);setError('');
    try{await action();}catch(e){setError(e instanceof Error?e.message:'Não foi possível concluir.');}
    finally{setBusy(false);}
  }
  return <Panel title={sheet.name} sub={ext.toUpperCase()+' · Arquivo original'} action={<div className="row-actions">
    <button className="secondary" onClick={back}><ArrowLeft size={16}/> Voltar</button>
    <button className="icon" disabled={busy} aria-label={favorite?'Desafixar':'Fixar no menu'} title={favorite?'Desafixar':'Fixar no menu'}
      onClick={()=>void run(async()=>{await saveFavorite(sheet,favorite);refresh();})}><Star size={18} fill={favorite?'currentColor':'none'}/></button>
    <button className="secondary" disabled={busy} onClick={()=>void run(async()=>{
      const blob=preview.data?.blob??await result<Blob>(storage().download(originalPath(sheet)));
      downloadFile(sheet.original_name??sheet.name+'.'+ext,blob);
    })}><Download size={16}/> Baixar original</button>
    {writable&&<button className="secondary" onClick={()=>{setError('');setEditing(true);}}>Gerenciar</button>}
  </div>}>
    {preview.isPending&&<p className="padded" role="status">Carregando arquivo…</p>}
    {preview.isError&&<p className="error" role="alert">{preview.error.message} <button className="text" onClick={()=>void preview.refetch()}>Tentar novamente</button></p>}
    {error&&!editing&&<p className="error" role="alert">{error}</p>}
    {preview.data&&<div className="padded"><div className="row-actions">{preview.data.sheetOrder.map((id,i)=><button className="secondary" aria-pressed={i===index}
      key={id} onClick={()=>setIndex(i)}>{preview.data.sheets[id].name}</button>)}</div>
      <p>Prévia de até 50 linhas e 20 colunas. Baixe o original para consultar o arquivo completo.</p>
      <Table headers={['Linha',...Array.from({length:Math.min(current?.columnCount??0,20)},(_,i)=>String.fromCharCode(65+i))]}
        rows={matrix.map(([r,columns])=>[Number(r)+1,...Array.from({length:Math.min(current?.columnCount??0,20)},(_,i)=>columns[i]?.v??columns[i]?.f??'')])}/>
    </div>}
    {editing&&<Modal title="Gerenciar arquivo" onClose={()=>{if(!busy)setEditing(false);}}><form className="dialog-form" onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);
      void run(async()=>{
        await result(db.from('custom_sheets').update({name:String(f.get('name')).trim(),folder_id:f.get('folder_id')||null})
          .eq('company_id',sheet.company_id).eq('id',sheet.id).eq('revision',sheet.revision).select('id').single());
        refresh();setEditing(false);
      });
    }}><label className="field">Nome<input required name="name" maxLength={100} defaultValue={sheet.name}/></label>
      <FolderSelect folders={folders} value={sheet.folder_id}/>
      {error&&<p className="error" role="alert">{error}</p>}<footer>
        <button type="button" className="text danger" disabled={busy} onClick={()=>{if(window.confirm('Excluir o arquivo original deste espaço?'))void run(async()=>{
          await result(storage().remove([originalPath(sheet)]));
          await result(db.from('custom_sheets').update({deleted_at:new Date().toISOString()}).eq('company_id',sheet.company_id).eq('id',sheet.id).select('id').single());
          refresh();back();
        });}}>Excluir original</button><button className="primary" disabled={busy}>Salvar</button></footer>
    </form></Modal>}
  </Panel>;
}

function Spreadsheet({sheet,writable,favorite,refresh,back,make,folderName,folders}:{sheet:Sheet;writable:boolean;favorite:boolean;
  refresh:()=>void;back:()=>void;folderName?:string;folders:SheetFolder[];make:(name:string,cols:Column[],rows:Record<string,Cell>[],workbook?:Record<string,unknown>|null)=>Promise<void>}){
  const c=sheet.company_id,sid=sheet.id;
  const qc=useQueryClient();
  const query=useQuery({queryKey:['sheet-rows',c,sid],queryFn:()=>loadSheetRows(c,sid),enabled:!sheet.workbook});
  const [properties,setProperties]=useState(false),[feedback,setFeedback]=useState(''),[failure,setFailure]=useState(''),[saving,setSaving]=useState(false);
  const [editorVersion,setEditorVersion]=useState(0);
  async function action(work:()=>Promise<void>){
    if(saving)return;
    setSaving(true);setFailure('');setFeedback('');
    try{await work();setFeedback('Salvo');refresh();}
    catch(e){setFailure(e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{setSaving(false);}
  }
  async function patchSheet(values:Record<string,unknown>){
    const updated=await result<Sheet|null>(db.from('custom_sheets').update(values).eq('company_id',c).eq('id',sid)
      .eq('revision',sheet.revision).select().maybeSingle());
    if(!updated)throw new Error('A planilha foi alterada em outra sessão.');
    qc.setQueriesData<Sheet[]>({queryKey:['sheets',c]},items=>items?.map(s=>s.id===sid&&s.revision<=updated.revision?updated:s));
    setEditorVersion(version=>version+1);
  }
  function afterSave(revision:number,workbook:Record<string,unknown>,name:string){
    qc.setQueriesData<Sheet[]>({queryKey:['sheets',c]},items=>items?.map(s=>s.id===sid&&s.revision<=revision?{...s,revision,workbook,name}:s));
  }
  return <>
    <Panel title={sheet.name} sub={folderName??'Biblioteca'} action={<div className="row-actions">
      {!sheet.workbook&&!query.data&&<button className="secondary" onClick={back}><ArrowLeft size={16}/> Voltar</button>}
      <button className="icon" title={favorite?'Desafixar':'Fixar no menu'} aria-label={favorite?'Desafixar':'Fixar no menu'} onClick={()=>void action(async()=>{
        await saveFavorite(sheet,favorite);
      })}><Star size={18} fill={favorite?'currentColor':'none'}/></button>
      {writable&&<button className="secondary" onClick={()=>{if(canLeaveEdits())setProperties(true);}}>Configurar</button>}</div>}>
      {query.error&&<p className="error" role="alert">{query.error.message}</p>}
      {(sheet.workbook||query.data)&&<Suspense fallback={<p className="padded" role="status">Carregando editor…</p>}>
        <Workbook key={String(sheet.archived)+'-'+editorVersion} {...{sheet,afterSave,back}} rows={query.data??[]} editable={writable&&!sheet.archived}/>
      </Suspense>}
      <small role="status">{saving?'Salvando…':feedback}</small>
      {failure&&!properties&&<p className="error" role="alert">{failure}</p>}
    </Panel>
    {properties&&<Modal title="Configurar planilha" onClose={()=>setProperties(false)}><form className="dialog-form" onSubmit={(e:FormEvent<HTMLFormElement>)=>{
      e.preventDefault();const f=new FormData(e.currentTarget);void action(async()=>{
        await patchSheet({...Object.fromEntries(f),folder_id:f.get('folder_id')||null});setProperties(false);
      });
    }}>
      <label className="field"><span>Nome</span><input name="name" defaultValue={sheet.name} required maxLength={100}/></label>
      <label className="field"><span>Descrição</span><textarea name="description" defaultValue={sheet.description} maxLength={500}/></label>
      <div className="fields-2"><label className="field"><span>Ícone</span><select name="icon" defaultValue={sheet.icon}><option value="table">Tabela</option><option value="wallet">Carteira</option>
        <option value="target">Meta</option><option value="calendar">Calendário</option></select></label>
        <ColorField initialColor={sheet.color}/></div>
      <FolderSelect folders={folders} value={sheet.folder_id}/>
      <div className="row-actions"><button type="button" className="secondary" disabled={saving} onClick={()=>void action(()=>make(
        sheet.name.slice(0,90)+' (cópia)',sheet.columns,(query.data??[]).map(r=>r.cells),sheet.workbook))}><Copy size={15}/> Duplicar</button>
        <button type="button" className="secondary" disabled={saving} onClick={()=>void action(async()=>{await patchSheet({archived:!sheet.archived});setProperties(false);})}><Archive size={15}/> {sheet.archived?'Reativar':'Arquivar'}</button>
        <button type="button" className="text danger" disabled={saving} onClick={()=>{if(window.confirm('Excluir esta planilha da visualização?'))void action(async()=>{
          await patchSheet({deleted_at:new Date().toISOString()});back();
        });}}>Excluir</button></div>
      {failure&&<p className="error" role="alert">{failure}</p>}<footer><button className="primary" disabled={saving}>Salvar</button></footer>
    </form></Modal>}
  </>;
}
