import {Check,Clock3,Landmark,Link2,RefreshCw,ShieldAlert,Unplug,WifiOff} from 'lucide-react';
import type {ReactNode} from 'react';

const states={
  none:{label:'Nenhuma conta conectada',icon:Unplug,tone:'neutral'},
  disconnected:{label:'Desconectada',icon:Unplug,tone:'neutral'},
  configured:{label:'Conexão configurada',icon:Link2,tone:'info'},
  connected:{label:'Conta conectada',icon:Link2,tone:'success'},
  syncing:{label:'Sincronizando',icon:RefreshCw,tone:'info'},
  updated:{label:'Dados atualizados',icon:Check,tone:'success'},
  stale:{label:'Dados desatualizados',icon:Clock3,tone:'warning'},
  expired:{label:'Autorização expirada',icon:ShieldAlert,tone:'warning'},
  error:{label:'Erro de conexão',icon:WifiOff,tone:'danger'},
  unknown:{label:'Status indisponível',icon:Clock3,tone:'neutral'},
} as const;

export type ConnectionState=keyof typeof states;
export function ConnectionStatus({state}:{state:ConnectionState}){
  const {icon:Icon,label,tone}=states[state];
  return <span className="connection-status" data-tone={tone} role="status"><Icon size={14} aria-hidden="true"/>{label}</span>;
}

export function BankConnectionPrompt({action}:{action?:ReactNode}){
  return <div className="bank-prompt"><span className="bank-symbol"><Landmark size={22}/></span>
    <div><ConnectionStatus state="none"/><p>Uma conexão bancária permite acompanhar suas transações automaticamente.</p>
      <small>Você também pode importar um extrato ou registrar movimentações manualmente.</small></div>{action}</div>;
}
