import type {Amount,Cash,Data,ReserveMove,Title,Work} from './data';
import type {Reminder} from './workspace-data';

export const kinds={
  in:'Entrada',out:'Saída',payable:'Conta a pagar',receivable:'Conta a receber',
  payroll:'Remuneração',deduction:'Abatimento',reserve:'Caixinha',adjustment:'Ajuste',work:'Horas trabalhadas',reminder:'Lembrete',
} as const;
export const states:Record<string,string>={open:'Pendente',late:'Vencido',partial:'Parcial',settled:'Liquidado',
  cancelled:'Cancelado',posted:'Registrado',reversed:'Estornado',calculated:'Calculado'};
export type Operation={
  id:string;day:string;kind:keyof typeof kinds;description:string;category:string;amount:Amount|null;status:string;
  responsible:string;notes:string;title?:Title;cash?:Cash;move?:ReserveMove;work?:Work;reminder?:Reminder;
};

export function operationRows(data:Data):Operation[]{
  const titles=new Map(data.titles.map(t=>[t.id,t]));
  const people=new Map(data.professionals.map(p=>[p.id,p.name]));
  const boxes=new Map(data.reserves.map(r=>[r.id,r.name]));
  const categories=new Map(data.categories.map(c=>[c.id,c.name]));
  const member=(id:string)=>data.members.find(m=>m.user_id===id)?.name??data.professionals.find(p=>p.user_id===id)?.name??'';
  const category=(id:string|null|undefined)=>id?categories.get(id)??'':'';
  const reversed=new Set(data.cash.flatMap(c=>c.reverses?[c.reverses]:[]));
  const cashNames:Record<string,string>={receipt:'Recebimento',payment:'Pagamento',transfer:'Transferência',opening:'Saldo inicial',reversal:'Estorno'};
  const reserveNames:Record<string,string>={deposit:'Depósito',withdrawal:'Retirada',transfer:'Transferência',adjustment:'Ajuste'};
  return [
    ...data.titles.map((t):Operation=>({id:'title-'+t.id,day:t.due,kind:t.direction==='in'?'receivable':'payable',description:t.title,
      category:category(t.category_id),amount:t.amount,status:t.payment_status,responsible:member(t.responsible),notes:t.notes,title:t})),
    ...data.cash.map((c):Operation=>{
      const t=c.title_id?titles.get(c.title_id):undefined;
      return {id:'cash-'+c.id,day:c.day,kind:c.kind==='receipt'?'in':c.kind==='payment'?'out':'adjustment',
        description:t?t.title:cashNames[c.kind]??c.kind,category:category(t?.category_id),amount:c.amount,
        status:reversed.has(c.id)?'reversed':'posted',responsible:member(c.created_by),notes:c.notes||t?.notes||'',title:t,cash:c};
    }),
    ...data.moves.map((m):Operation=>({id:'move-'+m.id,day:m.day,kind:m.kind==='adjustment'?'adjustment':'reserve',
      description:[reserveNames[m.kind], m.source_id?boxes.get(m.source_id):null,m.destination_id?boxes.get(m.destination_id):null].filter(Boolean).join(' · '),
      category:'Reservas',amount:m.amount,status:'posted',responsible:member(m.created_by),notes:m.notes,move:m})),
    ...data.payroll.map((p):Operation=>({id:'payroll-'+p.professional_id+p.month,day:p.month,kind:'payroll',
      description:'Remuneração de '+(people.get(p.professional_id)??'Profissional'),category:'Remunerações',
      amount:p.net,status:'calculated',responsible:people.get(p.professional_id)??'',notes:''})),
    ...data.deductions.map((d):Operation=>({id:'deduction-'+d.id+d.month,day:d.month,kind:'deduction',
      description:d.name,category:'Abatimentos',amount:d.amount,status:'calculated',responsible:people.get(d.professional_id)??'',
      notes:d.treatment==='addition'?'Acréscimo à remuneração':''})),
    ...data.work.map((w):Operation=>({id:'work-'+w.id,day:w.day,kind:'work',description:Number(w.total_hours).toLocaleString('pt-BR')+' h trabalhadas',
      category:'Horas',amount:null,status:'posted',responsible:people.get(w.professional_id)??'',notes:w.notes,work:w})),
  ];
}

export const searchable=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR');
