import {Plus} from 'lucide-react';
import {brl,fmtDate,isAdmin,nameOf,roleName,sum,type Data,type Member} from './data';
import type {Dialog} from './forms';
import {Empty,Panel,Table} from './ui';

type Props={page:string;data:Data;member:Member;open:(dialog:Dialog)=>void};
const add=(label:string,onClick:()=>void)=><button className="primary" onClick={onClick}><Plus size={16}/>{label}</button>;

export default function Pages({page,data,member,open}:Props){
  const admin=isAdmin(member);
  if(page==='recurring'){
    const annual=data.recurring.filter(x=>x.active&&x.direction==='out'&&x.every_months===12);
    return <Panel title="Recorrências" sub={brl(sum(annual,x=>x.amount)/12)+' de provisão mensal para despesas anuais'}
      action={<div className="row-actions"><button className="secondary" onClick={()=>open({kind:'generate'})}>Gerar vencimentos</button>{add('Nova regra',()=>open({kind:'recurring'}))}</div>}>
      <Table headers={['Descrição','Tipo','Valor','Intervalo','Primeiro vencimento','Situação','']} rows={data.recurring.map(r=>[
        r.title,r.direction==='in'?'Receita':'Despesa',brl(r.amount),r.every_months===12?'Anual':r.every_months===1?'Mensal':r.every_months+' meses',
        r.first_due?fmtDate(r.first_due):'A definir',r.active?'Ativa':'Desativada',<button className="subtle" onClick={()=>open({kind:'recurring',item:r})}>Editar</button>])}/>
    </Panel>;
  }
  if(page==='categories')return <Panel title="Categorias" action={admin&&add('Nova categoria',()=>open({kind:'category'}))}>
    <Table headers={['Nome','Tipo']} rows={data.categories.map(x=>[x.name,x.direction==='in'?'Receita':'Despesa'])}/></Panel>;
  if(page==='accounts')return <Panel title="Contas financeiras" sub="Saldos derivados das movimentações registradas"
    action={<div className="row-actions"><button className="secondary" onClick={()=>open({kind:'cash',operation:'transfer'})}>Transferir</button>
      {admin&&<><button className="secondary" onClick={()=>open({kind:'cash',operation:'opening'})}>Registrar saldo inicial</button>{add('Nova conta',()=>open({kind:'account'}))}</>}</div>}>
    <Table headers={['Conta','Tipo','Saldo','Situação']} rows={data.accounts.map(a=>[a.name,{bank:'Bancária',cash:'Espécie',other:'Outra'}[a.kind],brl(a.balance),a.active?'Ativa':'Arquivada'])}/>
  </Panel>;
  if(page==='settings')return <><Panel title="Dados da empresa" sub="Configuração do espaço de trabalho" action={admin&&<button className="secondary" onClick={()=>open({kind:'company'})}>Editar</button>}>
    <div className="padded"><strong>{data.company.name}</strong><p>Real brasileiro · America/Bahia</p></div></Panel>
    <Panel title="Usuários e permissões" action={admin&&add('Convidar usuário',()=>open({kind:'invite'}))}><Table headers={['Nome','Permissão','Acesso','']} rows={data.members.map(m=>[
      m.name,roleName[m.role],m.password_pending?'Senha inicial pendente':'Ativo',
      admin&&m.user_id!==member.user_id&&<button className="subtle" onClick={()=>open({kind:'memberRole',member:m})}>Alterar permissão</button>])}/></Panel>
    <Panel title="Profissionais e parâmetros" action={admin&&<div className="row-actions"><button className="secondary" onClick={()=>open({kind:'rate'})}>Nova vigência</button>{add('Novo profissional',()=>open({kind:'professional'}))}</div>}>
      <Table headers={['Profissional','Valor hora','Jornada','Impostos','Vigente desde']} rows={data.rates.map(r=>[
        nameOf(data.professionals,r.professional_id),brl(r.hourly),r.daily_hours+' h',r.tax_rate+'%',fmtDate(r.valid_from)])}/></Panel></>;
  return <Empty/>;
}
