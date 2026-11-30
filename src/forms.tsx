import {useState,type FormEvent,type ReactNode} from 'react';
import {z} from 'zod';
import {brl,db,fmtDate,nameOf,operations,result,today,type Cash,type Data,type Member,type Recurring,type Reserve,type Title,type Work} from './data';
import {ColorField} from './visual-fields';
import {Modal} from './ui';
import type {Reminder} from './workspace-data';

export type Dialog =
  | {kind:'quick';date?:string}
  | {kind:'reminder';date:string;item?:Reminder;occurrence?:string}
  | {kind:'account'|'category'|'professional'|'rate'|'generate'|'company'|'invite'|'password'}
  | {kind:'rule';item?:Data['rules'][number]}
  | {kind:'title';direction:'in'|'out';item?:Title;copy?:boolean;professional?:string;month?:string;amount?:number;date?:string;realized?:boolean}
  | {kind:'cash';operation:'opening'|'transfer'|'reversal'|'settle';item?:Title;entry?:Cash}
  | {kind:'reserve';item?:Reserve}
  | {kind:'move';operation:'deposit'|'withdrawal'|'transfer'|'adjustment';id?:string;date?:string}
  | {kind:'work';item?:Work;date?:string}
  | {kind:'recurring';item?:Recurring}
  | {kind:'entry';item:Title}
  | {kind:'closing';operation:string;month:string}
  | {kind:'memberRole';member:Member};
type FormProps={dialog:Dialog;data:Data;company:string;month:string;onClose:()=>void;onChange:(dialog:Dialog)=>void;
  onSaved:()=>void;invite:(data:Record<string,string>)=>Promise<void>;password:(password:string)=>Promise<void>;admin:boolean;readOnly?:boolean};
const money=z.string().trim().regex(/^\d{1,12}([.,]\d{1,2})?$/,'Informe o valor com até duas casas decimais.').transform(v=>Number(v.replace(',','.')));
const labels:Record<Dialog['kind'],string>={quick:'Novo lançamento',title:'Título financeiro',cash:'Movimentação financeira',reserve:'Caixinha',
  move:'Movimentação de reserva',work:'Horas trabalhadas',recurring:'Despesa ou receita recorrente',account:'Conta financeira',category:'Categoria',
  professional:'Profissional',rate:'Parâmetros de remuneração',rule:'Regra de abatimento',generate:'Gerar vencimentos',company:'Dados da empresa',
  invite:'Convidar usuário',password:'Alterar senha',entry:'Detalhes do lançamento',closing:'Fechamento mensal',memberRole:'Alterar permissão',reminder:'Novo lembrete'};
function Field({label,children}:{label:string;children:ReactNode}){return <label className="field"><span>{label}</span>{children}</label>;}
function Options({items}:{items:{id:string;name:string}[]}){return items.map(x=><option value={x.id} key={x.id}>{x.name}</option>);}
const typeNames={fixed:'Fixo',percent:'Percentual',tax:'Imposto calculado',custom:'Personalizado'};
export default function FinanceDialog({dialog:d,data,company:c,month,onClose,onChange,onSaved,invite,password,admin,readOnly}:FormProps){
  const [error,setError]=useState('');
  const [reminderScope,setReminderScope]=useState('all');
  const [busy,setBusy]=useState(false);
  const [request]=useState(()=>crypto.randomUUID());
  const [direction,setDirection]=useState(d.kind==='title'?d.direction:d.kind==='recurring'?d.item?.direction??'out':'out');
  const [professional,setProfessional]=useState(d.kind==='work'?d.item?.professional_id??'':'');
  const [day,setDay]=useState(d.kind==='work'?d.item?.day??d.date??today():today());
  const [mode,setMode]=useState(d.kind==='work'?d.item?.mode??'daily':'daily');
  const [unit,setUnit]=useState(d.kind==='work'&&d.item?.days!=null?'days':'hours');
  const [quantity,setQuantity]=useState(d.kind==='work'&&d.item?String(d.item.days??d.item.hours):'');
  const [extra,setExtra]=useState(d.kind==='work'&&d.item?String(d.item.extra):'0');
  const [byClock,setByClock]=useState(d.kind==='work'&&!!d.item?.started_at);
  const [startClock,setStartClock]=useState(d.kind==='work'?d.item?.started_at?.slice(0,5)??'07:30':'07:30');
  const [endClock,setEndClock]=useState(d.kind==='work'?d.item?.ended_at?.slice(0,5)??'16:30':'16:30');
  const [pause,setPause]=useState(d.kind==='work'?d.item?.break_minutes??60:60);
  const [included,setIncluded]=useState(d.kind==='work'&&!!d.item?.extra_in_total);
  const [adjust,setAdjust]=useState('deposit');
  const [ruleKind,setRuleKind]=useState(d.kind==='rule'?d.item?.kind??'fixed':'fixed');
  const [settleNow,setSettleNow]=useState(d.kind==='title'&&!!d.realized);
  const [allDay,setAllDay]=useState(d.kind==='reminder'?d.item?.all_day??true:true);
  const [paymentRequest]=useState(()=>crypto.randomUUID());
  const [pendingSettlement,setPendingSettlement]=useState<{amount:number;due:string}>();
  const cp=(table:string)=>db.from(table);
  const write=async(table:string,values:Record<string,unknown>,id?:string)=>{
    if (id) {
      const updated=await result<{id:string}[]>(cp(table).update(values).eq('company_id',c).eq('id',id).select('id'));
      if(!updated.length)throw new Error('Registro indisponível.');
    } else await result(cp(table).insert({company_id:c,...values}));
  };
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const values=new FormData(event.currentTarget);
    const f=(field:string)=>String(values.get(field)??'').trim();
    const amount=(field='amount')=>money.parse(f(field)||'0');
    const rpc=(name:string,args:Record<string,unknown>)=>result(db.rpc(name,{c,...args}));
    setBusy(true);setError('');
    try{
      switch(d.kind){
        case 'title': {
          const payload={title:f('title'),party:f('party'),amount:amount(),competence:f('competence')||f('due'),due:f('due'),category_id:f('category')||null,notes:f('notes')};
          if(d.item&&!d.copy)await write('titles',payload,d.item.id);
          else if(d.professional)await write('titles',{...payload,id:request,direction,payroll_professional_id:d.professional,payroll_month:d.month});
          else if(settleNow||pendingSettlement){
            const account=f('account');
            if(!account||(pendingSettlement?.due??payload.due)>today())throw new Error('Informe uma conta financeira e uma data até hoje para registrar a baixa.');
            if(!pendingSettlement)await result(cp('titles').upsert({company_id:c,id:request,direction,...payload},{onConflict:'company_id,id',ignoreDuplicates:true}));
            const saved=pendingSettlement??await result<{amount:number;due:string}>(cp('titles').select('amount,due').eq('company_id',c).eq('id',request).single());
            try{
              await rpc('post_cash',{request:paymentRequest,d:saved.due,operation:direction==='in'?'receipt':'payment',
                value:saved.amount,source:direction==='out'?account:null,destination:direction==='in'?account:null,title:request});
            }catch(e){setPendingSettlement(saved);throw new Error('O título foi salvo, mas a baixa falhou. Você pode tentar novamente. '+(e instanceof Error?e.message:''));}
          }
          else if(Number(f('installments')||1)===1)
            await result(cp('titles').upsert({company_id:c,id:request,direction,...payload},{onConflict:'company_id,id',ignoreDuplicates:true}));
          else await rpc('create_installments',{request,description:payload.title,counterparty:payload.party,direction,total:payload.amount,
            count_installments:Number(f('installments')),first_due:payload.due,competence:payload.competence,category:payload.category_id,memo:payload.notes});
          break;
        }
        case 'cash': {
          const isReceipt=d.item?.direction==='in';
          const operation=d.operation==='settle'?(isReceipt?'receipt':'payment'):d.operation;
          await rpc('post_cash',{request,d:f('day'),operation,value:amount(),
            source:(operation==='payment'?f('account'):f('source'))||null,
            destination:(operation==='receipt'||operation==='opening'?f('account'):f('destination'))||null,
            title:d.item?.id??null,reversal:d.entry?.id??null,memo:f('notes')});
          break;
        }
        case 'reserve':await write('reserves',{name:f('name'),purpose:f('purpose'),color:f('color'),icon:f('icon'),target:amount('target'),
          monthly:amount('monthly'),active:f('active')!=='false'},d.item?.id);break;
        case 'move':await rpc('move_reserve',{request,d:f('day'),operation:d.operation,value:amount(),source:f('source')||null,
          destination:f('destination')||null,memo:f('notes')});break;
        case 'work': {
          const q=byClock?0:Number(quantity.replace(',','.'));
          if(!byClock&&(!Number.isFinite(q)||!quantity.trim()))throw new Error('Informe a quantidade de horas ou dias.');
          await write('work_entries',{...(!d.item?{id:request,professional_id:professional}:{}),day:mode==='monthly'?day.slice(0,7)+'-01':day,
            mode,hours:unit==='hours'||byClock?q:null,days:unit==='days'&&!byClock?q:null,extra:amount('extra'),notes:f('notes'),
            started_at:byClock?startClock:null,ended_at:byClock?endClock:null,break_minutes:byClock?pause:null,extra_in_total:included},d.item?.id);
          break;
        }
        case 'recurring':await write('recurring',{...(d.item?{}:{id:request,direction}),title:f('title'),party:f('party'),amount:amount(),
          category_id:f('category')||null,every_months:Number(f('repeat')),first_due:f('due')||null,active:f('active')!=='false'},d.item?.id);break;
        case 'account':await write('accounts',{id:request,name:f('name'),kind:f('accountKind')});break;
        case 'category':await write('categories',{id:request,name:f('name'),direction});break;
        case 'professional':await write('professionals',{id:request,name:f('name'),user_id:f('user')||null});break;
        case 'rate':await write('rates',{professional_id:f('professional'),valid_from:f('from'),hourly:amount('hourly'),
          daily_hours:amount('hours'),tax_rate:Number(f('tax').replace(',','.'))});break;
        case 'rule':await write('deduction_rules',{id:request,professional_id:f('professional'),name:f('name'),kind:ruleKind,
          amount:ruleKind==='tax'?0:amount(),treatment:f('treatment'),valid_from:f('from'),valid_until:f('until')||null,reserve_id:f('reserve')||null});break;
        case 'generate':await rpc('generate_recurring',{through_date:f('through')});break;
        case 'company':await result(cp('companies').update({name:f('name'),icon:f('spaceIcon')}).eq('id',c));break;
        case 'invite':await invite({companyId:c,name:f('name'),email:f('email'),role:f('role')});break;
        case 'memberRole':await rpc('set_member_role',{member_id:d.member.user_id,new_role:f('role')});break;
        case 'reminder': {
          const values={day:f('day'),label:f('name'),all_day:allDay,start_time:allDay?null:f('time'),description:f('description'),
            color:f('color'),event_kind:f('eventKind'),event_amount:f('eventAmount')?Number(f('eventAmount')):null,
            repeat_rule:f('repeat'),repeat_until:f('repeatUntil')||null,repeat_interval:Number(f('repeatInterval'))||1,done:f('status')==='done'};
          if(d.item&&d.occurrence&&reminderScope!=='all'){
            await rpc('edit_reminder_occurrence',{reminder:d.item.id,expected:d.item.revision,occurrence:d.occurrence,scope:reminderScope,changes:values});
          }else if(d.item){
            await result(cp('reminders').update(values).eq('company_id',c).eq('id',d.item.id).eq('revision',d.item.revision).select('id').single());
          }else await write('reminders',{id:request,...values});
          break;
        }
        case 'closing':await rpc('save_closing',{m:d.month,operation:d.operation,explanation:f('notes')});break;
        case 'password':if(values.get('password')!==values.get('repeat'))throw new Error('As senhas precisam ser iguais.');
          await password(String(values.get('password')));break;
      }
      onSaved();
    }catch(e){setError(e instanceof z.ZodError?e.issues[0].message:e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{setBusy(false);}
  }
  const t=d.kind==='title'||d.kind==='entry'?d.item:undefined;
  const recurrence=d.kind==='recurring'?d.item:undefined;
  const r=d.kind==='reserve'?d.item:undefined;
  const categories=data.categories.filter(x=>x.direction===direction);
  const editTitle=d.kind==='title'&&d.item&&!d.copy;
  const availableAccounts=data.accounts.filter(x=>x.active);
  const boxes=data.reserves.filter(x=>x.active);
  const directionField=<Field label="Tipo"><select value={direction} onChange={e=>setDirection(e.target.value as 'in'|'out')}>
    <option value="out">Despesa</option><option value="in">Receita</option></select></Field>;
  const categoryField=<Field label="Categoria"><select key={direction} name="category" defaultValue={t?.category_id??recurrence?.category_id??''}><option value="">Sem categoria</option><Options items={categories}/></select></Field>;
  const amountField=(value:unknown='',label='Valor (R$)',name='amount')=><Field label={label}><input required name={name} defaultValue={String(value)} inputMode="decimal" placeholder="0,00"/></Field>;
  const notes=(value='',required=false)=><Field label={required?'Justificativa':'Observações'}><textarea name="notes" defaultValue={value} required={required} rows={2}/></Field>;
  const picker=(label:string,name:string,items:{id:string;name:string}[],selected='',required=true)=><Field label={label}><select required={required} name={name} defaultValue={selected}><option value="">{required?'Selecione':'Nenhum'}</option><Options items={items}/></select></Field>;
  const dateField=(label:string,name:string,value='',required=true)=><Field label={label}><input type="date" name={name} defaultValue={value} required={required}/></Field>;
  const nameField=(value='',label='Nome')=><Field label={label}><input name="name" required maxLength={120} defaultValue={value}/></Field>;
  const rate=data.rates.filter(x=>x.professional_id===professional&&(x.valid_from==='-infinity'||x.valid_from<=(mode==='monthly'?day.slice(0,7)+'-01':day))).at(-1);
  const toMinutes=(v:string)=>Number(v.slice(0,2))*60+Number(v.slice(3,5));
  const baseHours=byClock?((toMinutes(endClock)-toMinutes(startClock)+1440)%1440-pause)/60:
    Number(quantity.replace(',','.'))*(unit==='days'?Number(rate?.daily_hours??0):1);
  const previewHours=baseHours+(included?0:Number(extra.replace(',','.')));
  const selectedDay=d.kind==='quick'?d.date:undefined;
  const actions:[string,Dialog][]=[['Entrada',{kind:'title',direction:'in',realized:true,date:selectedDay}],['Saída',{kind:'title',direction:'out',realized:true,date:selectedDay}],
    ['Conta a pagar',{kind:'title',direction:'out',date:selectedDay}],['Conta a receber',{kind:'title',direction:'in',date:selectedDay}],
    ['Horas trabalhadas',{kind:'work',date:selectedDay}],['Depósito em caixinha',{kind:'move',operation:'deposit',date:selectedDay}],
    ['Retirada de caixinha',{kind:'move',operation:'withdrawal',date:selectedDay}],['Remuneração (horas)',{kind:'work',date:selectedDay}]];
  if(admin) actions.push(['Abatimento',{kind:'rule'}],['Ajuste de caixinha',{kind:'move',operation:'adjustment',date:selectedDay}]);
  const outstanding=data.titles.filter(x=>Number(x.outstanding)>0).sort((a,b)=>a.due.localeCompare(b.due));
  const modalTitle=d.kind==='title'?(editTitle?'Editar lançamento':d.realized?(direction==='in'?'Nova entrada':'Nova saída'):(direction==='in'?'Nova conta a receber':'Nova conta a pagar'))
    :d.kind==='move'?operations[d.operation]:d.kind==='cash'?d.operation==='settle'?(d.item?.direction==='in'?'Registrar recebimento':'Registrar pagamento'):operations[d.operation]:labels[d.kind];
  return <Modal title={d.kind==='reminder'&&d.item?'Editar lembrete':modalTitle} onClose={onClose} side={d.kind==='entry'}>
    {d.kind==='quick'?<div className="quick-options">{actions.map(([label,next])=><button key={label} className="secondary" onClick={()=>onChange(next)}>{label}</button>)}
      {outstanding.length>0&&<Field label="Pagar ou receber um título"><select value="" onChange={e=>{const item=outstanding.find(x=>x.id===e.target.value);if(item)onChange({kind:'cash',operation:'settle',item});}}>
        <option value="">Selecione o lançamento</option>{outstanding.map(x=><option value={x.id} key={x.id}>{x.title} · {brl(x.outstanding)}</option>)}</select></Field>}</div>
      :d.kind==='entry'&&t?<div className="entry-details"><strong>{t.title}</strong><p>{t.party||'Sem contraparte'} · {nameOf(data.categories,t.category_id)}</p>
        <dl><dt>Competência</dt><dd>{fmtDate(t.competence)}</dd><dt>Vencimento</dt><dd>{fmtDate(t.due)}</dd><dt>Previsto</dt><dd>{brl(t.amount)}</dd>
          <dt>Liquidado</dt><dd>{brl(t.settled)}</dd><dt>Em aberto</dt><dd>{brl(t.outstanding)}</dd>
          <dt>Responsável</dt><dd>{data.members.find(x=>x.user_id===t.responsible)?.name??'Membro da empresa'}</dd></dl>{t.notes&&<p>{t.notes}</p>}
        {!readOnly&&<div className="row-actions">{Number(t.outstanding)>0&&<button className="primary" onClick={()=>onChange({kind:'cash',operation:'settle',item:t})}>Registrar baixa</button>}
          <button className="secondary" onClick={()=>onChange({kind:'title',direction:t.direction,item:t})}>Editar</button>
          <button className="secondary" onClick={()=>onChange({kind:'title',direction:t.direction,item:t,copy:true})}>Duplicar</button>
          {t.status!=='cancelled'&&Number(t.settled)===0&&<button className="text danger" disabled={busy} onClick={async()=>{
            if(!window.confirm('Cancelar este lançamento?'))return;
            setBusy(true);try{await write('titles',{status:'cancelled'},t.id);onSaved();}catch(e){setError(String(e));}finally{setBusy(false);}
          }}>Cancelar título</button>}</div>}{error&&<p role="alert">{error}</p>}</div>
      :<form className="dialog-form" onSubmit={submit}>
        {d.kind==='title'&&pendingSettlement&&<>
          <p>{brl(pendingSettlement.amount)} · {fmtDate(pendingSettlement.due)}</p>
          {picker('Conta financeira','account',availableAccounts,availableAccounts.length===1?availableAccounts[0].id:'')}
        </>}
        {d.kind==='title'&&!pendingSettlement&&<><Field label="Descrição"><input name="title" required maxLength={160} defaultValue={t?.title??(d.professional?'Remuneração · '+nameOf(data.professionals,d.professional):'')}/></Field>
          <div className="fields-2">{amountField(t?.amount??d.amount??'')}{categoryField}</div>
          <div className="fields-2">{dateField(d.realized?'Data':'Vencimento','due',d.date??(d.copy?today():t?.due??today()))}
            {!editTitle&&!d.professional&&!d.realized&&<Field label="Status"><select value={settleNow?'paid':'pending'} onChange={e=>setSettleNow(e.target.value==='paid')}>
              <option value="pending">Pendente</option><option value="paid">Liquidado</option></select></Field>}</div>
          {settleNow&&picker('Conta financeira','account',availableAccounts,availableAccounts.length===1?availableAccounts[0].id:'')}
          {settleNow&&!availableAccounts.length&&<p className="notice">Cadastre uma conta em Configurações → Contas antes de registrar a baixa.</p>}
          <details className="form-options"><summary>Mais opções</summary>
            <Field label={direction==='in'?'Cliente ou origem':'Fornecedor ou destinatário'}><input name="party" defaultValue={t?.party??''}/></Field>
            {d.professional?<input type="hidden" name="competence" value={d.month}/>:dateField('Competência','competence',d.copy?'':t?.competence??'',false)}
            {!editTitle&&!d.professional&&!settleNow&&<Field label="Parcelas mensais"><input name="installments" type="number" min="1" max="120" defaultValue={1}/></Field>}
          </details>{notes(t?.notes)}</>}
        {d.kind==='cash'&&<>{d.item&&<div className="notice">{d.item.title} · {brl(d.item.outstanding)} em aberto</div>}{d.entry&&<div className="notice">Estorno de {brl(d.entry.amount)} · {fmtDate(d.entry.day)}</div>}
          <div className="fields-2">{dateField('Data efetiva','day',today())}{d.operation!=='reversal'&&amountField(d.item?.outstanding)}</div>
          {d.operation==='transfer'?<>{picker('Conta de origem','source',availableAccounts)}{picker('Conta de destino','destination',availableAccounts)}</>
            :d.operation!=='reversal'&&picker('Conta financeira','account',availableAccounts)}{notes('',d.operation==='reversal')}</>}
        {d.kind==='reserve'&&<>{nameField(r?.name)}<Field label="Objetivo"><input name="purpose" defaultValue={r?.purpose}/></Field>
          <div className="fields-2">{amountField(r?.target??0,'Meta (R$)','target')}{amountField(r?.monthly??0,'Aporte mensal (R$)','monthly')}</div>
          <div className="fields-2"><ColorField initialColor={r?.color??'#31816b'}/>
            <Field label="Ícone"><select name="icon" defaultValue={r?.icon??'vault'}><option value="vault">Cofre</option><option value="tax">Impostos</option><option value="gift">Benefícios</option><option value="briefcase">Empresa</option></select></Field></div>
          {r&&<Field label="Situação"><select name="active" defaultValue={String(r.active)}><option value="true">Ativa</option><option value="false">Arquivada</option></select></Field>}</>}
        {d.kind==='move'&&<><div className="fields-2">{amountField()}{dateField('Data efetiva','day',d.date??today())}</div>
          {d.operation==='adjustment'&&<Field label="Sentido"><select value={adjust} onChange={e=>setAdjust(e.target.value)}><option value="deposit">Adicionar</option><option value="withdrawal">Remover</option></select></Field>}
          {(d.operation==='transfer'||d.operation==='withdrawal'||(d.operation==='adjustment'&&adjust==='withdrawal'))&&picker('Caixinha de origem','source',boxes,d.id)}
          {(d.operation==='transfer'||d.operation==='deposit'||(d.operation==='adjustment'&&adjust==='deposit'))&&picker('Caixinha de destino','destination',boxes,d.operation==='transfer'?'':d.id)}
          {notes('',d.operation==='adjustment')}</>}
        {d.kind==='work'&&<><Field label="Profissional"><select required disabled={!!d.item} value={professional} onChange={e=>setProfessional(e.target.value)}><option value="">Selecione</option><Options items={data.professionals.filter(x=>x.active||x.id===professional)}/></select></Field>
          <div className="fields-2"><Field label={mode==='monthly'?'Mês':'Data'}><input required type={mode==='monthly'?'month':'date'} value={mode==='monthly'?day.slice(0,7):day} onChange={e=>setDay(mode==='monthly'?e.target.value+'-01':e.target.value)}/></Field>
            <Field label="Preenchimento"><select value={byClock?'clock':'total'} onChange={e=>setByClock(e.target.value==='clock')}>
              <option value="total">Total de horas ou dias</option><option value="clock">Entrada, intervalo e saída</option></select></Field></div>
          {byClock?<div className="fields-2"><Field label="Entrada"><input type="time" required value={startClock} onChange={e=>setStartClock(e.target.value)}/></Field>
            <Field label="Saída"><input type="time" required value={endClock} onChange={e=>setEndClock(e.target.value)}/></Field>
            <Field label="Intervalo em minutos"><input type="number" required min={0} max={1440} value={pause} onChange={e=>setPause(Number(e.target.value))}/></Field></div>
            :<Field label={unit==='days'?'Dias':'Horas'}><input inputMode="decimal" required value={quantity} onChange={e=>setQuantity(e.target.value)}/></Field>}
          {notes(d.item?.notes,mode==='adjustment')}
          <details className="form-options"><summary>Mais opções</summary>
            <Field label="Tipo de lançamento"><select value={mode} onChange={e=>setMode(e.target.value)}><option value="daily">Diário</option><option value="monthly">Mensal consolidado</option><option value="adjustment">Ajuste</option></select></Field>
            <Field label="Unidade"><select value={unit} onChange={e=>setUnit(e.target.value)}><option value="hours">Horas</option><option value="days">Dias</option></select></Field>
            <Field label="Horas adicionais"><input name="extra" inputMode="decimal" value={extra} onChange={e=>setExtra(e.target.value)}/></Field>
            <label className="row-actions"><input type="checkbox" checked={included} onChange={e=>setIncluded(e.target.checked)}/> Adicionais já incluídas no total</label>
          </details>
          {rate&&(quantity||byClock)&&Number.isFinite(previewHours)&&previewHours>0&&<div className="notice">Estimativa de {brl(previewHours*Number(rate.hourly))} bruto</div>}</>}
        {d.kind==='recurring'&&<>{!d.item&&directionField}<Field label="Descrição"><input required name="title" defaultValue={d.item?.title}/></Field>
          <Field label="Fornecedor ou cliente"><input name="party" defaultValue={d.item?.party}/></Field>
          <div className="fields-2">{amountField(d.item?.amount)}{categoryField}</div>
          <div className="fields-2">{dateField('Primeiro vencimento','due',d.item?.first_due??'',false)}
            <Field label="Repete a cada (meses)"><input type="number" name="repeat" required min={1} max={120} defaultValue={d.item?.every_months??1}/></Field></div>
          <Field label="Situação"><select name="active" defaultValue={String(d.item?.active??true)}><option value="true">Ativa</option><option value="false">Desativada</option></select></Field></>}
        {d.kind==='account'&&<>{nameField()}<Field label="Tipo de conta"><select name="accountKind"><option value="bank">Conta bancária</option><option value="cash">Dinheiro em espécie</option><option value="other">Outra</option></select></Field></>}
        {d.kind==='category'&&<>{nameField()}{directionField}</>}
        {d.kind==='professional'&&<>{nameField()}{picker('Vincular usuário','user',data.members.map(m=>({id:m.user_id,name:m.name})),'',false)}</>}
        {(d.kind==='rate'||d.kind==='rule')&&picker('Profissional','professional',data.professionals,d.kind==='rule'?d.item?.professional_id:'')}
        {d.kind==='rate'&&<>{dateField('Vigente desde','from',today())}<div className="fields-2">{amountField('','Valor da hora (R$)','hourly')}{amountField('','Jornada diária','hours')}</div>
          <Field label="Imposto (%)"><input required name="tax" type="number" min="0" max="100" step="0.0001"/></Field></>}
        {d.kind==='rule'&&<>{d.item&&<p>Salve uma nova vigência para manter o histórico da regra.</p>}{nameField(d.item?.name,'Nome da regra')}<div className="fields-2"><Field label="Cálculo"><select value={ruleKind} onChange={e=>setRuleKind(e.target.value)}>
          {Object.entries(typeNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></Field>
          {ruleKind!=='tax'&&amountField(d.item?.amount??'',ruleKind==='percent'?'Percentual (%)':'Valor (R$)')}</div>
          <Field label="Tratamento"><select name="treatment" defaultValue={d.item?.treatment}><option value="deduction">Abatimento</option><option value="addition">Acréscimo</option></select></Field>
          <div className="fields-2">{dateField('Vigente desde','from',month)}{dateField('Fim da vigência','until','',false)}</div>{picker('Caixinha vinculada','reserve',boxes,d.item?.reserve_id??'',false)}</>}
        {d.kind==='generate'&&<><p>Gere os vencimentos das recorrências ativas com data definida.</p>{dateField('Gerar até','through',today())}</>}
        {d.kind==='company'&&<>{nameField(data.company.name)}<Field label="Ícone"><select name="spaceIcon" defaultValue={data.company.icon}>
          <option value="wallet">Carteira</option><option value="briefcase">Empresa</option><option value="home">Casa</option><option value="star">Estrela</option>
        </select></Field></>}
        {d.kind==='invite'&&<>{nameField()}<Field label="E-mail"><input name="email" type="email" required/></Field>
          <Field label="Permissão"><select name="role"><option value="operator">Operacional</option><option value="admin">Administrador</option></select></Field></>}
        {d.kind==='memberRole'&&<><p>{d.member.name}</p><Field label="Permissão"><select name="role" defaultValue={d.member.role}>
          <option value="operator">Editor</option><option value="viewer">Visualizador</option><option value="admin">Administrador</option></select></Field></>}
        {d.kind==='reminder'&&<>
          {nameField(d.item?.label,'Título')}
          <div className="fields-2"><Field label="Tipo"><select name="eventKind" defaultValue={d.item?.event_kind??'reminder'}>
            <option value="reminder">Lembrete</option><option value="payment">Pagamento</option><option value="receipt">Recebimento</option>
            <option value="personal">Compromisso pessoal</option></select></Field>
            <Field label="Valor (opcional)"><input name="eventAmount" type="number" min=".01" step=".01" defaultValue={d.item?.event_amount??undefined}/></Field></div>
          {d.occurrence&&d.item&&d.item.repeat_rule!=='none'&&<Field label="Aplicar a"><select value={reminderScope} onChange={e=>setReminderScope(e.target.value)}>
            <option value="all">Toda a série</option><option value="once">Somente esta ocorrência</option>
            <option value="future">Esta e as próximas</option></select></Field>}
          <div className="fields-2">{<input aria-label="Data" type="date" name="day" required key={reminderScope} defaultValue={reminderScope==='all'?d.item?.day??d.date:d.occurrence??d.date}/>}
            {!allDay&&<Field label="Horário"><input name="time" type="time" required defaultValue={d.item?.start_time?.slice(0,5)??'09:00'}/></Field>}</div>
          <label className="row-actions"><input type="checkbox" checked={allDay} onChange={e=>setAllDay(e.target.checked)}/> Dia inteiro</label>
          <Field label="Descrição"><textarea name="description" maxLength={2000} defaultValue={d.item?.description} rows={3}/></Field>
          <div className="fields-2"><ColorField initialColor={d.item?.color??'#5599dd'}/>
            <Field label="Repetição"><select name="repeat" defaultValue={d.item?.repeat_rule??'none'}>
              <option value="none">Não repetir</option><option value="daily">Diariamente</option><option value="weekly">Semanalmente</option><option value="monthly">Mensalmente</option><option value="yearly">Anualmente</option><option value="interval">A cada N dias</option>
            </select></Field></div>
          <div className="fields-2">
            <Field label="Repetir até (opcional)"><input name="repeatUntil" type="date" defaultValue={d.item?.repeat_until??''}/></Field>
            <Field label="Intervalo da repetição personalizada"><input name="repeatInterval" type="number" min="1" max="366" defaultValue={d.item?.repeat_interval??1}/></Field>
          </div>
          <Field label="Status"><select name="status" defaultValue={d.item?.done?'done':'open'}><option value="open">Em aberto</option><option value="done">Concluído</option></select></Field>
        </>}
        {d.kind==='closing'&&<><p>{d.operation==='closed'?'Confirme após revisar as pendências. Os registros que afetam este fechamento serão protegidos.':d.operation==='reopen'?'Descreva o motivo da reabertura. A justificativa ficará na auditoria.':'Salve uma versão da conferência.'}</p>{notes('',d.operation==='reopen')}</>}
        {d.kind==='password'&&<><Field label="Nova senha"><input required name="password" type="password" minLength={8} autoComplete="new-password"/></Field>
          <Field label="Confirme a nova senha"><input required name="repeat" type="password" minLength={8} autoComplete="new-password"/></Field></>}
        {error&&<p className="error" role="alert">{error}</p>}
        <footer><button type="button" className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={busy||(d.kind==='invite'&&!admin)}>{busy?'Salvando…':d.kind==='invite'?'Enviar convite':d.kind==='cash'&&d.operation==='reversal'?'Confirmar estorno':'Confirmar'}</button></footer>
      </form>}
  </Modal>;
}
