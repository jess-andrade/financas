import {useState,type FormEvent} from 'react';
import {ArrowDownToLine,Check,Ellipsis,History,Pencil,Plus} from 'lucide-react';
import {brl,db,fmtDate,result,sum,today,type Data,type Reserve,type ReserveMove} from './data';
import {Empty,Modal,Panel,Table,type Range} from './ui';
import {savings} from './personal-finance-model';

import {VisualFields,VisualIcon} from './visual-fields';
import {FinancialChart} from './financial-chart';
import {savingSeries} from './income-model';
type Movement={box:Reserve;kind:'deposit'|'withdrawal'|'adjustment';existing?:ReserveMove};
async function compressCover(file:File,position:string){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8_000_000)throw new Error('Escolha uma imagem JPG, PNG ou WebP de até 8 MB.');
  const image=await createImageBitmap(file);
  try{
    const canvas=document.createElement('canvas');canvas.width=480;canvas.height=480;
    const context=canvas.getContext('2d');if(!context)throw new Error('Não foi possível preparar a capa.');
    const scale=Math.max(480/image.width,480/image.height);
    const x=(480-image.width*scale)*Number(position), y=(480-image.height*scale)*Number(position);
    context.fillStyle='#151c26';context.fillRect(0,0,480,480);
    context.drawImage(image,x,y,image.width*scale,image.height*scale);
    const data=canvas.toDataURL('image/jpeg',.75);
    if(data.length>240000)throw new Error('A imagem ficou muito detalhada. Use uma capa mais simples.');
    return data;
  }finally{image.close();}
}
export function PersonalReserves({data,range,company,refresh,writable}:{data:Data;range:Range;company:string;refresh:()=>void;writable:boolean}){
  const [editor,setEditor]=useState<Reserve|'new'>(),[movement,setMovement]=useState<Movement>();
  const [details,setDetails]=useState<string>();
  const [actions,setActions]=useState<Reserve>();
  const [file,setFile]=useState<File>(),[cover,setCover]=useState<string|null>(null),[crop,setCrop]=useState('0.5');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const active=data.reserves.filter(r=>r.active), total=savings(data.moves,range.start,range.end);
  const visible=data.reserves.filter(r=>!r.hidden_at);
  const month=range.end.slice(0,7)+'-01';
  const current=editor==='new'?undefined:editor;
  const currentMove=movement?.existing;
  const selected=data.reserves.find(r=>r.id===details);
  function edit(box:Reserve|'new'){
    setError('');setCover(box==='new'?null:box.cover??null);setCrop('0.5');setFile(undefined);setEditor(box);
  }
  async function execute(task:()=>Promise<unknown>,onDone:()=>void){
    setBusy(true);setError('');
    try{await task();onDone();refresh();}
    catch(error){setError(error instanceof Error?error.message:'Não foi possível salvar.');}
    finally{setBusy(false);}
  }
  function saveBox(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const f=new FormData(event.currentTarget);
    const values={name:String(f.get('name')).trim(),purpose:String(f.get('purpose')).trim(),icon:f.get('icon'),color:f.get('color'),
      target:Number(f.get('target')), target_day:f.get('targetDay')||null,cover,active:f.get('state')!=='archived',
      completed_on:f.get('state')==='completed'?current?.completed_on??today():null};
    if(!values.name){setError('Informe o nome.');return;}
    void execute(()=>current?result(db.from('reserves').update(values).eq('company_id',company).eq('id',current.id).select('id').single()):
      result(db.rpc('create_personal_goal',{c:company,box:crypto.randomUUID(),fields:values,initial:Number(f.get('initial')),posted:today()})),()=>setEditor(undefined));
  }
  function startMovement(box:Reserve,kind:Movement['kind'],existing?:ReserveMove){
    setError('');setMovement({box,kind,existing});
  }
  async function saveMovement(event?:FormEvent<HTMLFormElement>){
    event?.preventDefault();if(!movement)return;
    const f=event?new FormData(event.currentTarget):null;
    if(!f&&!window.confirm('Excluir este registro da caixinha?'))return;
    await execute(()=>result(db.rpc('save_personal_saving',{
      c:company, movement:currentMove?.id??crypto.randomUUID(),box:movement.box.id,posted:f?.get('day')??null,
      competence:f?String(f.get('reference'))+'-01':null,operation:f?movement.kind:'delete',
      value:f?Number(f.get('value')):null,memo:f?.get('memo')??'',edit:Boolean(currentMove),
    })),()=>setMovement(undefined));
  }
  async function preview(next:File,position:string){
    setBusy(true);setError('');
    try{setCover(await compressCover(next,position));setFile(next);}
    catch(e){setError(e instanceof Error?e.message:'Imagem inválida.');}
    finally{setBusy(false);}
  }
  return <>
    <div className="summary-strip personal-kpis">{([
      ['Total guardado',brl(sum(data.reserves,r=>r.balance))],['Aportes do mês',brl(total.deposits)],['Retiradas do mês',brl(total.withdrawals)],
      ['Economia líquida',brl(total.net)],['Metas ativas',active.filter(r=>Number(r.target)>Number(r.balance)&&Number(r.target)>0&&!r.completed_on).length],
    ] as const).map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <Panel title="Objetivos">
      <div className="personal-goals padded">{visible.map(box=>{
        const target=Number(box.target),balance=Number(box.balance);
        const remaining=Math.max(0,target-balance);
        const activity=data.moves.filter(m=>m.source_id===box.id||m.destination_id===box.id);
        const saved=savings(activity,range.start,range.end);
        const achieved=Boolean(box.completed_on)||(target>0&&balance>=target);
        return <article key={box.id} className="personal-goal goal-phase-four" data-close={target>0&&balance/target>=.8} data-achieved={achieved}>
          <div className="goal-identity"><button type="button" className="goal-open" onClick={()=>setDetails(box.id)} aria-label={'Detalhes de '+box.name}>
            <div className="goal-cover" style={{backgroundColor:box.color+'22'}}>
              {box.cover?<img src={box.cover} alt="" loading="lazy"/>:<VisualIcon id={box.icon} color={box.color} size={40}/>}
            </div>
          </button><div><h3><button className="text" onClick={()=>setDetails(box.id)}>{box.name}</button></h3><strong>{brl(balance)}</strong>
            <small>{target>0?'Meta '+brl(target):'Guardado'}</small></div></div>
          <div className="goal-content">
          {target>0&&<><progress className="reserve-progress" aria-label={'Progresso de '+box.name} max={target} value={Math.max(0,Math.min(target,balance))}/>
            <p className="goal-progress-label">{achieved?<><Check size={15}/> Meta alcançada</>:Math.max(0,Math.floor(balance/target*100))+'% · Faltam '+brl(remaining)}</p></>}
          <p>Guardado no mês {saved.count?brl(saved.net):'—'}</p>
          {box.completed_on&&<p className="reserve-achieved">Concluída em {fmtDate(box.completed_on)}</p>}
          <div className="goal-buttons">
            {writable&&box.active&&<><button className="secondary" onClick={()=>startMovement(box,'deposit')}><Plus size={15}/> Aportar</button>
              <button className="icon" aria-label="Retirar" title="Retirar" onClick={()=>startMovement(box,'withdrawal')}><ArrowDownToLine size={17}/></button></>}
            {writable&&<button className="icon" aria-label="Editar" title="Editar" onClick={()=>edit(box)}><Pencil size={16}/></button>}
            <button className="icon" aria-label="Histórico" title="Histórico" onClick={()=>setDetails(box.id)}><History size={17}/></button>
            {writable&&<button className="icon" aria-label="Mais ações" title="Mais ações" onClick={()=>setActions(box)}><Ellipsis size={17}/></button>}
          </div>
        </div></article>;
      })}{writable&&<button className="secondary goal-create" onClick={()=>edit('new')}><Plus size={27}/> Nova caixinha</button>}
        {!visible.length&&!writable&&<Empty title="Nenhuma caixinha criada"/>}</div>
    </Panel>
    <Panel title="Economia ao longo do tempo"><FinancialChart rows={savingSeries(data.moves,month)} labels={['Aportes menos retiradas']}/></Panel>
    <Panel title="Histórico da competência"><Table sticky headers={['Data','Caixinha','Tipo','Valor','Observação','']} rows={data.moves
      .filter(m=>{const day=m.reference_month??m.day;return day>=range.start&&day<=range.end;}).sort((a,b)=>b.day.localeCompare(a.day)).map(m=>{
        const box=data.reserves.find(r=>r.id===(m.destination_id??m.source_id));
        const kind=m.kind==='withdrawal'?'withdrawal':m.kind==='adjustment'?'adjustment':'deposit';
        return [fmtDate(m.day),box?.name??'—',({deposit:'Aporte',withdrawal:'Retirada',adjustment:'Ajuste',transfer:'Transferência'} as Record<string,string>)[m.kind],
          brl(m.amount),m.notes,m.personal_entry&&writable&&box?.active?<button className="subtle" onClick={()=>startMovement(box,kind,m)}>Editar</button>:null];
    })}/></Panel>
    {actions&&<Modal title={actions.name} onClose={()=>setActions(undefined)}><div className="dialog-form">
      <button className="secondary" onClick={()=>{setDetails(actions.id);setActions(undefined);}}>Consultar histórico</button>
      {actions.active&&!data.moves.some(m=>m.source_id===actions.id||m.destination_id===actions.id)&&<button className="secondary"
        onClick={()=>{startMovement(actions,'adjustment');setActions(undefined);}}>Registrar saldo inicial</button>}
      <button className="text" onClick={()=>{edit(actions);setActions(undefined);}}>Editar ou arquivar</button>
    </div></Modal>}
    {selected&&!editor&&!movement&&<Modal title={selected.name} onClose={()=>setDetails(undefined)} side>
      <div className="dialog-form"><p>{selected.purpose||'—'}</p><strong>{brl(selected.balance)} acumulados</strong>
        {Number(selected.target)>0&&<><p>Meta de {brl(selected.target)}</p>
          <progress className="reserve-progress" aria-label="Progresso da meta" max={Number(selected.target)} value={Math.max(0,Number(selected.balance))}/></>}
        {selected.target_day&&<p>Prazo {fmtDate(selected.target_day)}</p>}
        <p>Economia do mês {brl(savings(data.moves.filter(m=>m.source_id===selected.id||m.destination_id===selected.id),range.start,range.end).net)}</p>
        {writable&&<div className="row-actions">{selected.active&&<><button className="secondary" onClick={()=>startMovement(selected,'deposit')}><Plus size={15}/> Registrar aporte</button>
          <button className="secondary" onClick={()=>startMovement(selected,'withdrawal')}>Registrar retirada</button></>}
          <button className="text" onClick={()=>edit(selected)}>Editar objetivo</button></div>}
        <Table compact headers={['Data','Movimentação','Valor','']} rows={data.moves.filter(m=>m.source_id===selected.id||m.destination_id===selected.id)
          .sort((a,b)=>b.day.localeCompare(a.day)).map(m=>[fmtDate(m.day),m.kind==='withdrawal'?'Retirada':m.kind==='deposit'?'Aporte':m.kind==='transfer'?'Transferência':'Ajuste',
            brl(Number(m.amount)*(m.source_id===selected.id?-1:1)),writable&&m.personal_entry&&selected.active?
            <button className="subtle" onClick={()=>startMovement(selected,m.kind==='withdrawal'?'withdrawal':m.kind==='adjustment'?'adjustment':'deposit',m)}>Editar</button>:null])}/>
      </div>
    </Modal>}
    {editor&&<Modal title={current?'Editar caixinha':'Nova caixinha'} onClose={()=>{if(!busy)setEditor(undefined);}}><form className="dialog-form" onSubmit={saveBox}>
      <label className="field">Nome<input name="name" required maxLength={120} defaultValue={current?.name}/></label>
      <label className="field">Descrição<textarea name="purpose" maxLength={500} rows={2} defaultValue={current?.purpose}/></label>
      <div className="fields-2">
        <label className="field">Meta em reais<input name="target" type="number" min="0" step=".01" defaultValue={current?.target}/></label>
        <label className="field">Prazo<input name="targetDay" type="date" min={current?undefined:today()} defaultValue={current?.target_day??undefined}/></label>
        {!current&&<label className="field">Saldo inicial (opcional)<input name="initial" type="number" min="0" step=".01"/></label>}
        <VisualFields initialColor={current?.color??'#49b8bc'} initialIcon={current?.icon??'vault'}/>
      </div>
      {current&&<label className="field">Status<select name="state" defaultValue={current.active?(current.completed_on?'completed':'active'):'archived'}>
        <option value="active">Ativa</option><option value="completed">Concluída</option><option value="archived">Arquivada</option></select></label>}
      {cover&&<div className="goal-cover"><img src={cover} alt="Prévia da capa"/></div>}
      <label className="field">Foto de capa<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>{const next=e.target.files?.[0];if(next)void preview(next,crop);}}/></label>
      {file&&<label className="field">Enquadramento<select value={crop} disabled={busy} onChange={e=>{setCrop(e.target.value);void preview(file,e.target.value);}}>
        <option value="0">Início</option><option value="0.5">Centro</option><option value="1">Fim</option></select></label>}
      {cover&&<button type="button" className="text" disabled={busy} onClick={()=>{setCover(null);setFile(undefined);}}>Remover capa</button>}
      {error&&<p className="error" role="alert">{error}</p>}<footer>
        {current&&<button type="button" className="text danger" disabled={busy} onClick={()=>{
          if(window.confirm('Remover esta caixinha da galeria? O saldo e o histórico serão preservados.'))void execute(()=>result(db.from('reserves')
            .update({active:false,hidden_at:new Date().toISOString()}).eq('company_id',company).eq('id',current.id).select('id').single()),()=>{setEditor(undefined);setDetails(undefined);});
        }}>Excluir da galeria</button>}
        <button className="primary" disabled={busy}>Salvar caixinha</button></footer>
    </form></Modal>}
    {movement&&<Modal title={movement.kind==='deposit'?'Registrar aporte':movement.kind==='withdrawal'?'Registrar retirada':'Registrar saldo inicial'}
      onClose={()=>{if(!busy)setMovement(undefined);}}><form className="dialog-form" onSubmit={e=>void saveMovement(e)}>
      <p>{movement.box.name}</p>
      <div className="fields-2"><label className="field">Valor<input name="value" type="number" min=".01" step=".01" required defaultValue={currentMove?.amount}/></label>
        <label className="field">Data<input name="day" type="date" max={today()} required defaultValue={currentMove?.day??today()}/></label>
        <label className="field">Mês de referência<input name="reference" type="month" required defaultValue={(currentMove?.reference_month??month).slice(0,7)}/></label></div>
      <label className="field">Observação<textarea name="memo" rows={2} defaultValue={currentMove?.notes}/></label>
      {error&&<p className="error" role="alert">{error}</p>}<footer>
        {currentMove&&<button className="text danger" type="button" disabled={busy} onClick={()=>void saveMovement()}>Excluir</button>}
        <button className="primary" disabled={busy}>{busy?'Salvando…':'Salvar registro'}</button>
      </footer>
    </form></Modal>}
  </>;
}
