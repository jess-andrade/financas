import {CircleAlert,Clock3,History,Pencil,Check} from 'lucide-react';
import {brl,monthLabel} from './data';
import {parseMoney} from './income-model';

const states = {
  inherited: {label:'Herdado', icon:History},
  edited: {label:'Editado', icon:Pencil},
  confirmed: {label:'Confirmado', icon:Check},
  pending: {label:'Pendente', icon:CircleAlert},
  missing: {label:'Falta preencher', icon:CircleAlert},
  calendar: {label:'Automático · calendário', icon:Clock3},
};

export function MonthStatus({kind,title}:{kind:keyof typeof states;title?:string}) {
  const {label,icon:Icon}=states[kind];
  return <span className="month-status" data-state={kind} title={title}><Icon size={13} aria-hidden="true"/>{label}</span>;
}

export function MonthlyRate({month,source,rate,rateMonth,edited,busy,save,configure}:{
  month:string;source?:string;rate:number|null;rateMonth?:string;edited?:boolean;busy:boolean;
  save?:(rate:number)=>void;configure:()=>void;
}) {
  const inherited=rateMonth&&rateMonth.slice(0,7)<month.slice(0,7);
  return <section className="monthly-rate" aria-label="Valor da hora por mês">
    <div className="rate-heading">
      <span className="rate-icon"><Clock3 size={20}/></span>
      <div><h2>Valor da hora</h2><small>{monthLabel(month)}{source&&' · '+source}</small></div>
    </div>
    <div className="rate-value">
      <strong>{rate===null?'—':brl(rate)}</strong>
      {edited?<MonthStatus kind="edited"/>:inherited?<MonthStatus kind="inherited" title={monthLabel(rateMonth)}/>:
        rate===null?<MonthStatus kind="pending"/>:null}
    </div>
    {save?<form key={month+source+rate} className="rate-form" onSubmit={event=>{
      event.preventDefault();
      const value=parseMoney(String(new FormData(event.currentTarget).get('hourly')??''));
      const field=event.currentTarget.elements.namedItem('hourly') as HTMLInputElement;
      if(value===null||!Number.isFinite(value)||value<0.01||value>99999999.99){
        field.setCustomValidity('Informe um valor por hora maior que zero.');
        field.reportValidity();
        return;
      }
      save(value);
    }}>
      <label className="rate-field"><span>R$</span><input name="hourly" aria-label="Novo valor da hora" inputMode="decimal"
        placeholder={rate===null?'0,00':new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}).format(rate)}
        onChange={event=>event.currentTarget.setCustomValidity('')} required disabled={busy}/></label>
      <button className="primary" disabled={busy}>Salvar valor</button>
    </form>:<button className="secondary" onClick={configure}>Configurar fonte de renda</button>}
  </section>;
}
