import {useState} from 'react';
import {Download} from 'lucide-react';
import {brl,db,fmtDate,monthLabel,nameOf,result,sum,today,type Data,type Title} from './data';
import {FinancialChart} from './financial-chart';
import {exportCsv,exportXlsx,type ExportCell} from './finance-export';
import {actualReceipts,expenseRecords,monthsIn,monthEnd,parseMoney,pastMonths,recordedSalaryRows,sourceForecast,type IncomeData} from './income-model';
import {savings} from './personal-finance-model';
import {ExpenseChart} from './personal-finance';
import {IncomeReceiptEditor,MoneyCell,RemunerationHistory,updateIncomeHistory} from './personal-income';
import {Empty,Modal,Panel,Table,type Range} from './ui';

const money=(value:number|null)=>value===null?'—':brl(value);
const tabs=['Visão geral','Receitas','Gastos','Economia'];
const header=['Mês','Renda bruta','Renda líquida','Extras','Receitas realizadas','Gastos','Aportes','Retiradas','Economia líquida','Resultado','Horas'];
const values=(rows:number[])=>rows.length?rows.reduce((a,b)=>a+b,0):null;

export function PersonalHistory({company,data,income,refresh,writable,navigate}:{company:string;data:Data;income:IncomeData;refresh:()=>Promise<unknown>;writable:boolean;
  navigate:(route:string,day?:string)=>void}){
  const [range,setRange]=useState(()=>pastMonths(today(),12)),[tab,setTab]=useState(0),[mode,setMode]=useState('12');
  const [source,setSource]=useState(''),[category,setCategory]=useState(''),[focus,setFocus]=useState<string>();
  const [edit,setEdit]=useState<Title>(),[feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false);
  const sourceLabel=(id:string|null|undefined)=>income.sources.find(s=>s.id===id)?.name??'—';
  const months=monthsIn(range);
  const selectedRange=focus?{start:focus>range.start?focus:range.start,end:monthEnd(focus)<range.end?monthEnd(focus):range.end}:range;
  const registered=actualReceipts(data,range,source).records;
  const now=today();
  const dueCurrent=sourceForecast(income,now.slice(0,7)+'-01',data.work)
    .filter(f=>(!source||f.source.id===source)&&f.term.mode!=='variable'&&f.day&&f.day<=now)
    .some(f=>!data.titles.some(t=>t.income_source_id===f.source.id&&t.competence===now.slice(0,7)+'-01'&&t.status!=='cancelled'&&Number(t.settled)>0));
  const expenses=expenseRecords(data.titles,range,category);
  const remuneration=income.history.filter(h=>h.competence.slice(0,7)>=range.start.slice(0,7)&&h.competence<=range.end&&(!source||h.source_id===source));
  const recorded=recordedSalaryRows(income,months,data.work).filter(item=>!source||item.source_id===source);
  const shared=(income.accounting??[]).filter(a=>months.includes(a.competence)&&(!source||a.source_id===source));
  const matching=(a:{source_id:string;competence:string},b:{source_id:string;competence:string})=>a.source_id===b.source_id&&a.competence===b.competence;
  const primarySalary=[...remuneration,...shared.filter(a=>a.closed&&!remuneration.some(h=>matching(h,a))),
    ...recorded.filter(r=>!remuneration.some(h=>matching(h,r))&&!shared.some(a=>a.closed&&matching(a,r)))];
  const periods=months.map(month=>{
    const limit=monthEnd(month),start=month>range.start?month:range.start,end=limit<range.end?limit:range.end;
    const legit=remuneration.filter(h=>h.competence===month),salary=primarySalary.filter(h=>h.competence===month),receipts=registered.filter(r=>r.day>=start&&r.day<=end);
    const outs=expenses.filter(t=>t.competence===month);
    const saved=savings(data.moves,start,end);
    const reserved=data.moves.filter(m=>m.day<=end);
    const shifts=data.work.filter(w=>w.day>=start&&w.day<=end&&(!source||w.income_source_id===source));
    const received=values(receipts.map(r=>r.amount)),spent=values(outs.map(t=>Number(t.amount)));
    return {month,legit,received,spent,gross:values(salary.flatMap(h=>h.gross===null?[]:[Number(h.gross)])),
      net:values(salary.flatMap(h=>h.net===null?[]:[Number(h.net)])),extra:values(receipts.filter(r=>r.title.origin==='personal_extra').map(r=>r.amount)),
      saved:saved.count?saved.net:null,deposits:saved.count?saved.deposits:null,withdrawals:saved.count?saved.withdrawals:null,
      result:received===null&&spent===null?null:(received??0)-(spent??0),hours:values(shifts.map(w=>Number(w.total_hours))),
      balance:reserved.length?sum(reserved,m=>Number(m.amount)*(Number(Boolean(m.destination_id))-Number(Boolean(m.source_id)))):null};
  });
  const totals=(key:'received'|'spent'|'saved'|'result')=>values(periods.flatMap(p=>p[key]===null?[]:[p[key]]));
  const average=(key:'received'|'spent'|'saved')=>{const count=periods.filter(p=>p[key]!==null).length;return count?totals(key)!/count:null;};
  const receiptsTotal=totals('received'),savedTotal=totals('saved');
  const metrics=[['Receitas realizadas',receiptsTotal],['Gastos',totals('spent')],['Economia líquida',savedTotal],['Resultado registrado',totals('result')],
    ['Média de receitas',average('received')],['Média de gastos',average('spent')],['Média de economia',average('saved')]];
  const summary:ExportCell[][]=[header,...periods.map(p=>[p.month,p.gross,p.net,p.extra,p.received,p.spent,p.deposits,p.withdrawals,p.saved,p.result,p.hours])];
  const movementRange=(r:Range)=>data.moves.filter(m=>(m.reference_month??m.day)>=r.start&&(m.reference_month??m.day)<=r.end);
  const name='Histórico financeiro '+range.start+' a '+range.end;
  async function download(format:'csv'|'xlsx'){
    setFeedback('');
    try{
      if(format==='csv'){exportCsv(name,summary);return;}
      await exportXlsx(name,[
        {name:'Resumo mensal',rows:summary,currencyColumns:[1,2,3,4,5,6,7,8,9]},
        {name:'Receitas',rows:[['Data','Descrição','Fonte','Valor'],...registered.map(r=>[r.day,r.title.title,sourceLabel(r.title.income_source_id),r.amount])],currencyColumns:[3]},
        {name:'Gastos',rows:[['Competência','Data','Descrição','Categoria','Valor'],...expenses.map(t=>[t.competence,t.purchased_on??null,t.title,nameOf(data.categories,t.category_id),Number(t.amount)])],currencyColumns:[4]},
        {name:'Economia',rows:[['Data','Tipo','Caixinha','Valor'],...movementRange(range).map(m=>[m.day,m.kind,nameOf(data.reserves,m.destination_id??m.source_id),Number(m.amount)])],currencyColumns:[3]},
        {name:'Histórico salarial',rows:[['Competência','Fonte','Bruto','Líquido','Valor hora','Origem','Observação'],
          ...remuneration.map(h=>[h.competence,sourceLabel(h.source_id),h.gross===null?null:Number(h.gross),h.net===null?null:Number(h.net),h.hourly===null?null:Number(h.hourly),h.origin,h.note]),
          ...recorded.map(h=>[h.competence,sourceLabel(h.source_id),h.gross,h.net,h.hourly===null?null:Number(h.hourly),'Calculado pelas horas',null]),
          ...shared.map(h=>[h.competence,sourceLabel(h.source_id),h.gross===null?null:Number(h.gross),h.net===null?null:Number(h.net),Number(h.hourly),
            h.closed?'Contabilidade fechada':'Contabilidade em conferência',null])],currencyColumns:[2,3,4]},
      ]);
    }catch(e){setFeedback(e instanceof Error?e.message:'Não foi possível exportar.');}
  }
  const switchTab=(value:number,month?:string)=>{setTab(value);setFocus(month);};
  const drill=(label:string,value:number|null,action:()=>void,unit='money')=><button className="text history-drill" onClick={action} title={label}>
    {value===null?'—':unit==='hours'?value.toLocaleString('pt-BR')+' h':brl(value)}
  </button>;
  const yearOptions=[...new Set([today().slice(0,4),...income.history.map(h=>h.competence.slice(0,4)),...data.titles.map(t=>t.competence.slice(0,4)),
    ...data.moves.map(m=>m.day.slice(0,4))])].sort().reverse();
  const focusedReceipts=actualReceipts(data,selectedRange,source).records;
  const activeEdit=edit?.income_source_id;
  return <div className="history-financial">
    <Panel title="Período e filtros" action={<div className="row-actions"><button className="secondary" onClick={()=>void download('csv')}><Download size={15}/> CSV</button>
      <button className="secondary" onClick={()=>void download('xlsx')}><Download size={15}/> XLSX</button></div>}>
      <div className="history-filters padded">
        <label className="field">Período<select value={mode} onChange={e=>{
          setMode(e.target.value);setFocus(undefined);
          if(/^\d{1,2}$/.test(e.target.value))setRange(pastMonths(today(),Number(e.target.value)));
          if(e.target.value.startsWith('ano-')){const y=e.target.value.slice(4);setRange({start:y+'-01-01',end:y+'-12-31'});}
        }}><option value="3">Últimos 3 meses</option><option value="6">Últimos 6 meses</option><option value="12">Últimos 12 meses</option>
          {yearOptions.map(year=><option key={year} value={'ano-'+year}>{year}</option>)}<option value="custom">Personalizado</option></select></label>
        {mode==='custom'&&<><label className="field">De<input type="date" value={range.start} max={range.end} onChange={e=>{
          if(e.target.value&&e.target.value<=range.end){setRange({...range,start:e.target.value});setFocus(undefined);}
        }}/></label><label className="field">Até<input type="date" value={range.end} min={range.start} onChange={e=>{
          if(e.target.value&&e.target.value>=range.start){setRange({...range,end:e.target.value});setFocus(undefined);}
        }}/></label></>}
        <label className="field">Fonte de renda<select value={source} onChange={e=>setSource(e.target.value)}><option value="">Todas</option>
          {income.sources.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="field">Categoria de gasto<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Todas</option>
          <option value="none">Sem categoria</option>{data.categories.filter(c=>c.direction==='out').map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      </div>
    </Panel>
    <nav className="desk-tabs history-tabs" aria-label="Áreas do histórico">{tabs.map((label,i)=><button className="secondary" aria-pressed={tab===i}
      key={label} onClick={()=>switchTab(i)}>{label}</button>)}{focus&&<button className="text" onClick={()=>setFocus(undefined)}>{monthLabel(focus)} ×</button>}</nav>
    {feedback&&!edit&&<p className="error" role="alert">{feedback}</p>}
    {tab===0&&<>
      <div className="summary-strip personal-kpis">{metrics.map(([label,amount])=><div className="soft-glow" key={label}><span>{label}</span><strong>{money(amount as number|null)}</strong></div>)}
        <div><span>Taxa de economia</span><strong>{!receiptsTotal||receiptsTotal<0||savedTotal===null?'—':(100*savedTotal/receiptsTotal).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%'}</strong></div>
      </div>
      <div className="history-charts">
        <div className="history-chart-feature"><Panel title="Evolução da remuneração"><FinancialChart rows={periods.map(p=>({month:p.month,values:[p.gross,p.net,p.extra]}))}
          labels={['Remuneração bruta','Remuneração líquida','Recebimentos extras']} palette={['gross','net','extra']} line onMonth={m=>switchTab(1,m)}/></Panel></div>
        <Panel title="Receitas e despesas"><FinancialChart rows={periods.map(p=>({month:p.month,values:[p.received,p.spent]}))}
          labels={['Receitas realizadas','Despesas realizadas']} palette={['income','expense']} onMonth={m=>switchTab(1,m)}/></Panel>
        <Panel title="Gastos por categoria"><ExpenseChart data={data} titles={expenses} onCategory={setCategory}/></Panel>
        <Panel title="Evolução dos gastos"><FinancialChart rows={periods.map(p=>({month:p.month,values:[p.spent]}))}
          labels={['Despesas realizadas']} palette={['expense']} line onMonth={m=>switchTab(2,m)}/></Panel>
        <Panel title="Economia mensal"><FinancialChart rows={periods.map(p=>({month:p.month,values:[p.saved]}))}
          labels={['Aportes menos retiradas']} palette={['savings']} onMonth={m=>switchTab(3,m)}/></Panel>
        <Panel title="Economia acumulada"><FinancialChart rows={periods.map(p=>({month:p.month,values:[p.balance]}))}
          labels={['Saldo reservado']} palette={['reserve']} line onMonth={m=>switchTab(3,m)}/></Panel>
      </div>
      <Panel title="Controle mensal" sub="Bruto e líquido informados no histórico. Os recebimentos refletem as confirmações.">
        <div className="history-monthly"><Table sticky headers={header} rows={periods.map(p=>[
          monthLabel(p.month),
          ...(['gross','net'] as const).map(field=>{
            const h=p.legit.length===1?p.legit[0]:undefined;
            return h&&writable?<MoneyCell key={field} value={h[field]} label={'remuneração '+(field==='gross'?'bruta':'líquida')} save={async next=>{
              await updateIncomeHistory(company,h,field,next);await refresh();
            }}/>:drill('Ver remunerações',p[field],()=>switchTab(1,p.month));
          }),
          drill('Ver extras',p.extra,()=>switchTab(1,p.month)),<div className="history-receipt">
            {drill('Ver receitas',p.received,()=>switchTab(1,p.month))}
            {dueCurrent&&p.month.slice(0,7)===now.slice(0,7)&&<small>Recebimento a confirmar</small>}
          </div>,
          drill('Ver gastos',p.spent,()=>switchTab(2,p.month)),drill('Ver aportes',p.deposits,()=>switchTab(3,p.month)),
          drill('Ver retiradas',p.withdrawals,()=>switchTab(3,p.month)),drill('Ver economia',p.saved,()=>switchTab(3,p.month)),
          money(p.result),drill('Ver horas trabalhadas',p.hours,()=>navigate('horas',p.month),'hours'),
        ])}/></div>
      </Panel>
    </>}
    {tab===1&&<>
      <Panel title="Receitas realizadas"><Table headers={['Data','Descrição','Fonte','Valor','']} rows={focusedReceipts.map(r=>[
        fmtDate(r.day),r.title.title,sourceLabel(r.title.income_source_id),brl(r.amount),r.editable&&writable?
          <button className="subtle" onClick={()=>{setFeedback('');setEdit(r.title);}}>Editar recebimento</button>:null])}/></Panel>
      <RemunerationHistory {...{company,income,refresh,writable,data}} period={selectedRange} sourceFilter={source}/>
      <SalaryReserves income={income} range={selectedRange} source={source}/>
    </>}
    {tab===2&&<Panel title="Gastos realizados"><Table headers={['Competência','Data','Descrição','Categoria','Valor','']} rows={expenseRecords(data.titles,selectedRange,category).map(t=>[
      monthLabel(t.competence),t.purchased_on?fmtDate(t.purchased_on):'—',t.title,nameOf(data.categories,t.category_id),brl(t.amount),
      <button className="subtle" onClick={()=>navigate('movimentacoes'+(category?'/'+category:''),t.competence)}>Abrir mês</button>])}/></Panel>}
    {tab===3&&<Panel title="Movimentações das caixinhas"><Table headers={['Data','Caixinha','Tipo','Valor','']} rows={movementRange(selectedRange).map(m=>[
      fmtDate(m.day),nameOf(data.reserves,m.destination_id??m.source_id),({deposit:'Aporte',withdrawal:'Retirada',transfer:'Transferência',adjustment:'Saldo inicial ou ajuste'} as Record<string,string>)[m.kind],
      brl(m.amount),<button className="subtle" onClick={()=>navigate('caixinhas',m.reference_month??m.day)}>Abrir mês</button>])}/></Panel>}
    {!months.length&&<Empty title="Selecione um período válido"/>}
    {edit&&activeEdit&&<IncomeReceiptEditor company={company} month={edit.competence} {...{income,data,refresh}} existing={edit} close={()=>setEdit(undefined)}/>}
    {edit&&!activeEdit&&<Modal title="Editar recebimento" onClose={()=>{if(!busy)setEdit(undefined);}}><form className="dialog-form" onSubmit={async e=>{
      e.preventDefault();if(busy)return;const f=new FormData(e.currentTarget),amount=parseMoney(String(f.get('amount'))),due=String(f.get('day'));
      if(amount===null||!Number.isFinite(amount)||amount<=0){setFeedback('Informe um valor positivo.');return;}
      setBusy(true);setFeedback('');try{
        await result(db.from('titles').update({title:f.get('title'),amount,due,...(edit.origin==='personal_extra'?{competence:due.slice(0,7)+'-01'}:{})})
          .eq('company_id',company).eq('id',edit.id).eq('origin',edit.origin??'').select('id').single());
        await refresh();setEdit(undefined);
      }catch(e){setFeedback(e instanceof Error?e.message:'Não foi possível salvar.');}finally{setBusy(false);}
    }}>
      <label className="field">Descrição<input name="title" required defaultValue={edit.title}/></label>
      <label className="field">Valor<input name="amount" required inputMode="decimal" defaultValue={Number(edit.amount).toLocaleString('pt-BR',{minimumFractionDigits:2})}/></label>
      <label className="field">Data do recebimento<input name="day" type="date" required defaultValue={edit.due} max={today()}/></label>
      {feedback&&<p className="error">{feedback}</p>}<footer><button className="primary" disabled={busy}>{busy?'Salvando…':'Salvar'}</button></footer>
    </form></Modal>}
  </div>;
}

function SalaryReserves({income,range,source}:{income:IncomeData;range:Range;source:string}){
  const months=monthsIn(range);
  const allowed=(id:string)=>!source||source===id;
  const historical=income.history.filter(h=>months.includes(h.competence)&&allowed(h.source_id)&&
    (h.deductions.Caixinha!=null||h.origin.endsWith('.csv')))
    .map(h=>[monthLabel(h.competence),h.deductions.Caixinha==null?'—':brl(h.deductions.Caixinha),
      <span className="salary-origin" title={[h.origin,h.note].filter(Boolean).join(' · ')}>CSV importado</span>]);
  const shared=(income.accounting??[]).filter(h=>months.includes(h.competence)&&allowed(h.source_id))
    .map(h=>[monthLabel(h.competence),brl(h.bonus),h.closed?'Contabilidade fechada':'Previsto na contabilidade']);
  const positions=(income.bonuses??[]).filter(b=>allowed(b.source_id));
  const movements=(income.bonusMovements??[]).filter(m=>m.day>=range.start&&m.day<=range.end&&allowed(m.source_id));
  if(!historical.length&&!shared.length&&!positions.length)return null;
  return <Panel title="Reservas vinculadas à remuneração" sub="Décimo terceiro · descontos informados e movimentações da reserva">
    <div className="padded">{positions.map(b=><div key={b.source_id}>
      <p><strong>Posição na contabilidade:</strong> {b.last_day?brl(b.balance)+' · último movimento '+fmtDate(b.last_day):'sem movimentações confirmadas'}</p>
      {income.sources.find(s=>s.id===b.source_id)?.accounting_note&&<small>{income.sources.find(s=>s.id===b.source_id)?.accounting_note}</small>}
    </div>)}</div>
    <Table headers={['Competência','Desconto de décimo terceiro','Origem']} rows={[...historical,...shared]}/>
    {!!movements.length&&<Table headers={['Data','Movimentação da reserva','Valor']} rows={movements.map(m=>[
      fmtDate(m.day),m.kind==='withdrawal'?'Retirada':m.kind==='deposit'?'Depósito':m.kind==='adjustment'?'Ajuste':'Transferência',brl(m.amount),
    ])}/>}
  </Panel>;
}
