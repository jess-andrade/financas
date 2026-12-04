import {useMemo,useState,type FormEvent} from 'react';
import {useQuery} from '@tanstack/react-query';
import {brl,db,fmtDate,result,supabase,today,type Data} from './data';
import {Empty,Modal,Panel,Table} from './ui';
import {BankConnectionPrompt,ConnectionStatus,type ConnectionState} from './connection-state';

type ImportRow={description:string;date:string;amount:number;direction:'in'|'out';externalId?:string};
type RawRow=Record<string,string|number>;
const normalize=(value:unknown)=>String(value??'').trim();
const amountOf=(value:unknown)=>{const text=normalize(value).replace(/[^\d,.-]/g,'');if(!text)return NaN;return Number(text.includes(',')?text.replaceAll('.','').replace(',','.'):text);};
const isoDate=(value:unknown)=>{
  const text=normalize(value);if(/^\d{4}-\d{2}-\d{2}/.test(text))return text.slice(0,10);
  const br=text.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);if(br)return `${br[3]}-${br[2].padStart(2,'0')}-${br[1].padStart(2,'0')}`;
  const parsed=new Date(text);return Number.isNaN(parsed.valueOf())?'':parsed.toISOString().slice(0,10);
};
function csvRows(text:string){
  const first=text.split(/\r?\n/,1)[0]??'',delimiter=(first.match(/;/g)?.length??0)>(first.match(/,/g)?.length??0)?';':',';
  const parse=(line:string)=>{const cells:string[]=[];let value='',quoted=false;for(let i=0;i<line.length;i++){const char=line[i];if(char==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(char===delimiter&&!quoted){cells.push(value);value='';}else value+=char;}cells.push(value);return cells;};
  const lines=text.split(/\r?\n/).filter(Boolean).map(parse),headers=lines.shift()?.map(x=>x.trim())??[];
  return lines.map(cells=>Object.fromEntries(headers.map((header,index)=>[header,cells[index]??''])));
}
function ofxRows(text:string):RawRow[]{
  return [...text.matchAll(/<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi)].map(match=>{
    const block=match[1],field=(name:string)=>block.match(new RegExp(`<${name}>([^<\\r\\n]+)`,'i'))?.[1]?.trim()??'';
    return {Descrição:field('MEMO')||field('NAME'),Data:field('DTPOSTED').slice(0,8).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'),Valor:field('TRNAMT'),Tipo:field('TRNTYPE'),ID:field('FITID')};
  });
}
async function readFile(file:File){
  const ext=file.name.split('.').pop()?.toLowerCase();
  if(ext==='ofx')return ofxRows(await file.text());
  if(ext==='csv')return csvRows(await file.text());
  if(ext==='xlsx'){
    const ExcelJS=(await import('exceljs')).default,workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await file.arrayBuffer());const sheet=workbook.worksheets[0];if(!sheet)return [];
    const headers=(sheet.getRow(1).values as unknown[]).slice(1).map(normalize),rows:RawRow[]=[];
    sheet.eachRow((row,index)=>{if(index>1)rows.push(Object.fromEntries(headers.map((header,i)=>[header,normalize((row.values as unknown[])[i+1])])));});return rows;
  }
  throw new Error('Use um arquivo CSV, OFX ou XLSX.');
}
async function fingerprint(row:ImportRow){const bytes=new TextEncoder().encode([row.date,row.description,row.amount.toFixed(2),row.direction].join('|'));return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');}

export function StatementImport({company,onDone}:{company:string;onDone:()=>Promise<unknown>}){
  const [raw,setRaw]=useState<RawRow[]>([]),[headers,setHeaders]=useState<string[]>([]),[name,setName]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [mapping,setMapping]=useState({description:'',date:'',amount:'',type:''});
  const mapped=useMemo(()=>raw.map(row=>{const amount=amountOf(row[mapping.amount]),kind=normalize(row[mapping.type]).toLowerCase();return {description:normalize(row[mapping.description]),date:isoDate(row[mapping.date]),amount:Math.abs(amount),direction:(amount<0||/deb|sa[ií]da|out/.test(kind)?'out':'in') as 'in'|'out'};}).filter(row=>row.description&&row.date&&Number.isFinite(row.amount)&&row.amount>0),[raw,mapping]);
  async function choose(file?:File){if(!file)return;setError('');try{const rows=await readFile(file),keys=Object.keys(rows[0]??{});setRaw(rows);setHeaders(keys);setName(file.name);const find=(test:RegExp)=>keys.find(k=>test.test(k.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase()))??'';setMapping({description:find(/desc|histor|memo|nome/),date:find(/data|date/),amount:find(/valor|amount|trnamt/),type:find(/tipo|type|natureza/)});}catch(e){setError(e instanceof Error?e.message:'Não foi possível ler o arquivo.');}}
  async function confirm(){if(!mapped.length||busy)return;setBusy(true);setError('');try{const {data:{user}}=await supabase.auth.getUser();if(!user)throw new Error('Entre novamente.');const provider=name.toLowerCase().endsWith('.ofx')?'manual_ofx':name.toLowerCase().endsWith('.xlsx')?'manual_xlsx':'manual_csv';const rows=[];for(const row of mapped)rows.push({company_id:company,id:crypto.randomUUID(),user_id:user.id,provider,external_id:await fingerprint(row),transaction_date:row.date,original_description:row.description,amount:row.amount,direction:row.direction,source_payload:{filename:name}});
    const ids=rows.map(row=>row.external_id),existing=await result<{external_id:string}[]>(db.from('bank_transactions').select('external_id').eq('company_id',company).eq('provider',provider).in('external_id',ids));
    const known=new Set(existing.map(row=>row.external_id)),pending=rows.filter(row=>!known.has(row.external_id));
    if(pending.length)await result(db.from('bank_transactions').insert(pending));setRaw([]);setHeaders([]);await onDone();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível importar.');}finally{setBusy(false);}}
  const selector=(label:string,key:keyof typeof mapping)=><label className="field">{label}<select value={mapping[key]} onChange={e=>setMapping({...mapping,[key]:e.target.value})}><option value="">Selecione</option>{headers.map(h=><option key={h}>{h}</option>)}</select></label>;
  return <Panel title="Importar extrato" sub="CSV, OFX ou XLSX · nenhuma linha é gravada antes da confirmação"><div className="padded dialog-form">
    <label className="secondary contextual-upload">Selecionar arquivo<input type="file" accept=".csv,.ofx,.xlsx" onChange={e=>void choose(e.target.files?.[0])}/></label>
    {!!raw.length&&<><div className="fields-2">{selector('Descrição','description')}{selector('Data','date')}{selector('Valor','amount')}{selector('Tipo (opcional)','type')}</div>
      <p>{mapped.length} de {raw.length} linhas válidas.</p><Table compact headers={['Data','Descrição','Tipo','Valor']} rows={mapped.slice(0,10).map(r=>[r.date,r.description,r.direction==='out'?'Saída':'Entrada',brl(r.amount)])}/>
      <button className="primary" disabled={!mapped.length||busy} onClick={()=>void confirm()}>{busy?'Importando…':'Confirmar importação'}</button></>}
    {error&&<p className="error" role="alert">{error}</p>}
  </div></Panel>;
}

type BankStatus={connections:{id:string;provider:string;institution_name:string|null;status:string;consent_expires_at:string|null;last_synced_at:string|null;last_error_code:string|null}[]};
function connectionState(connection:BankStatus['connections'][number]):ConnectionState{
  if(connection.status==='disconnected')return 'disconnected';
  if(connection.status==='consent_expired'||connection.consent_expires_at&&Date.parse(connection.consent_expires_at)<=Date.now())return 'expired';
  if(connection.last_error_code||connection.status==='login_error'||connection.status==='error')return 'error';
  switch(connection.status){
    case 'configured':case 'connected':case 'syncing':case 'updated':case 'stale':return connection.status;
    default:return 'unknown';
  }
}
export function BankConnections({company}:{company:string}){
  const [busy,setBusy]=useState<{id:string;kind:'sync'|'disconnect'}>(),[error,setError]=useState('');
  const status=useQuery({queryKey:['bank-connections',company],queryFn:async()=>{const {data,error}=await supabase.functions.invoke<BankStatus>('banking-sync',{body:{action:'status',companyId:company}});if(error)throw error;return data;}});
  async function action(id:string,kind:'sync'|'disconnect'){setBusy({id,kind});setError('');try{const {error}=await supabase.functions.invoke('banking-sync',{timeout:55000,body:{action:kind,companyId:company,connectionId:id}});if(error)throw error;await status.refetch();}catch{setError('Não foi possível atualizar a conexão.');}finally{setBusy(undefined);}}
  return <Panel title="Contas conectadas"><div className="padded">
    {status.data?.connections.map(c=><article className="income-card bank-account" key={c.id}><strong>{c.institution_name??'Meu Pluggy'}</strong>
      <ConnectionStatus state={busy?.id===c.id&&busy.kind==='sync'?'syncing':connectionState(c)}/>
      <small>{c.last_synced_at?'Última importação em '+fmtDate(c.last_synced_at.slice(0,10)):'Nenhuma importação registrada'}</small>
      {c.status!=='disconnected'&&<div className="row-actions"><button className="secondary" disabled={!!busy} onClick={()=>void action(c.id,'sync')}>Importar últimas transações</button><button className="text" disabled={!!busy} onClick={()=>void action(c.id,'disconnect')}>Desconectar</button></div>}</article>)}
    {status.isPending&&<p className="muted" role="status">Consultando conexões…</p>}
    {status.isSuccess&&status.data?.connections.length===0&&<BankConnectionPrompt/>}
    {status.isError&&<div className="bank-error"><ConnectionStatus state="error"/><p>Não foi possível consultar as conexões.</p></div>}{error&&<p className="error" role="alert">{error}</p>}
  </div></Panel>;
}

type Imported={id:string;transaction_date:string;original_description:string;custom_description:string|null;amount:number;direction:'in'|'out';classification:string;category_id:string|null;provider:string};
export function ImportedTransactions({company,data}:{company:string;data:Data}){
  const [filter,setFilter]=useState('all'),[error,setError]=useState('');
  const rows=useQuery({queryKey:['bank-transactions',company],queryFn:()=>result<Imported[]>(db.from('bank_transactions').select('id,transaction_date,original_description,custom_description,amount,direction,classification,category_id,provider').eq('company_id',company).order('transaction_date',{ascending:false}).limit(300))});
  async function patch(id:string,values:Partial<Imported>){setError('');try{await result(db.from('bank_transactions').update(values).eq('company_id',company).eq('id',id).select('id').single());await rows.refetch();}catch{setError('Não foi possível salvar a classificação.');}}
  const shown=(rows.data??[]).filter(r=>filter==='all'||filter==='unclassified'?filter==='all'||r.classification==='unclassified':r.direction===filter);
  return <Panel title="Transações importadas" sub="Entradas e saídas permanecem fora dos totais até você classificá-las ou conciliá-las."><div className="padded"><div className="expense-filters"><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Todas</option><option value="in">Entradas</option><option value="out">Saídas</option><option value="unclassified">Sem classificação</option></select></div>
    {!shown.length&&!rows.isLoading?<Empty title="Nenhuma transação importada"/>:<div className="table-wrap"><table><thead><tr><th>Data</th><th>Descrição original</th><th>Valor</th><th>Classificação</th><th>Categoria</th></tr></thead><tbody>{shown.map(r=><tr key={r.id}><td>{fmtDate(r.transaction_date)}</td><td><strong>{r.custom_description||r.original_description}</strong><small>{r.provider.startsWith('manual_')?'Importação manual':'Pluggy'}</small></td><td>{r.direction==='out'?'-':'+'}{brl(r.amount)}</td><td><select value={r.classification} onChange={e=>void patch(r.id,{classification:e.target.value})}><option value="unclassified">Revisar</option><option value="purchase">Compra</option><option value="income">Receita</option><option value="own_transfer">Transferência própria</option><option value="card_payment">Pagamento de fatura</option><option value="refund">Estorno</option><option value="reimbursement">Reembolso</option><option value="investment">Aporte</option><option value="withdrawal">Retirada</option></select></td><td><select value={r.category_id??''} onChange={e=>void patch(r.id,{category_id:e.target.value||null})}><option value="">Sem categoria</option>{data.categories.filter(c=>c.direction===r.direction&&!c.archived).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></td></tr>)}</tbody></table></div>}{error&&<p className="error">{error}</p>}</div></Panel>;
}

export function FixedBills({company,data,refresh,writable}:{company:string;data:Data;refresh:()=>Promise<unknown>;writable:boolean}){
  const [editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const bills=data.recurring.filter(r=>r.fixed_bill),occurrences=data.titles.filter(t=>t.recurring_id&&bills.some(r=>r.id===t.recurring_id));
  async function save(event:FormEvent<HTMLFormElement>){event.preventDefault();setBusy(true);setError('');try{const f=new FormData(event.currentTarget),first=String(f.get('start')),day=Math.max(1,Math.min(31,Number(f.get('day')))),due=first.slice(0,8)+String(day).padStart(2,'0');await result(db.rpc('save_fixed_bill',{c:company,bill:crypto.randomUUID(),details:{title:String(f.get('name')).trim(),amount:Number(f.get('amount')),first_due:due,ends_on:f.get('end')||null,category_id:f.get('category')||null,active:true}}));setEditing(false);await refresh();}catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}finally{setBusy(false);}}
  return <><Panel title="Contas fixas" action={writable&&<button className="primary" onClick={()=>setEditing(true)}>Nova conta fixa</button>}><div className="padded">
    <Table headers={['Conta','Valor habitual','Próximo vencimento','Situação']} rows={bills.map(b=>{const next=occurrences.filter(t=>t.recurring_id===b.id&&t.due>=today()&&t.status!=='cancelled').sort((a,b)=>a.due.localeCompare(b.due))[0];return [b.title,brl(b.amount),next?fmtDate(next.due):'—',b.active?(next?.payment_status==='settled'?'Paga':next?.payment_status==='late'?'Atrasada':'Pendente'):'Inativa'];})}/>
    {!bills.length&&<Empty title="Nenhuma conta fixa"/>}{error&&<p className="error">{error}</p>}</div></Panel>
    {editing&&<Modal title="Nova conta fixa" onClose={()=>!busy&&setEditing(false)}><form className="dialog-form" onSubmit={e=>void save(e)}><label className="field">Nome<input name="name" required maxLength={160}/></label><div className="fields-2"><label className="field">Valor<input name="amount" type="number" min=".01" step=".01" required/></label><label className="field">Dia do vencimento<input name="day" type="number" min="1" max="31" required/></label><label className="field">Data de início<input name="start" type="date" required defaultValue={today().slice(0,8)+'01'}/></label><label className="field">Data de término (opcional)<input name="end" type="date"/></label></div><label className="field">Categoria<select name="category"><option value="">Contas</option>{data.categories.filter(c=>c.direction==='out'&&!c.archived).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><footer><button className="primary" disabled={busy}>Salvar conta fixa</button></footer></form></Modal>}
  </>;
}
