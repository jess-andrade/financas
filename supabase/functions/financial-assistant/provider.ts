import {nativeAnswer,type Snapshot} from './native.ts';
export type ProviderInput={message:string;data:Snapshot};
export interface AssistantProvider{answer(input:ProviderInput):Promise<ReturnType<typeof nativeAnswer>>}
export class NativeProvider implements AssistantProvider{async answer(input:ProviderInput){return nativeAnswer(input.message,input.data)}}
export function getProvider():AssistantProvider{
  // Gemini permanece deliberadamente desabilitado: a modalidade gratuita não é compatível
  // com o envio de dados financeiros privados. A interface permite substituição futura.
  return new NativeProvider();
}
