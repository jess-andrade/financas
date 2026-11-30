const messages: Record<string,string> = {
  invalid_credentials:'E-mail ou senha incorretos',
  email_not_confirmed:'Confirme seu e-mail antes de entrar.',
  user_banned:'A conta está bloqueada. Fale com o administrador.',
  user_not_found:'E-mail ou senha incorretos',
  weak_password:'Escolha uma senha mais forte.',
  same_password:'Escolha uma senha diferente da atual.',
  email_address_invalid:'Informe um e-mail válido.',
  validation_failed:'Confira os dados informados e tente novamente.',
  otp_expired:'O link expirou. Solicite um novo link de recuperação.',
  access_denied:'O link não pôde ser usado. Solicite um novo link de recuperação.',
  session_not_found:'Sua sessão expirou. Entre novamente.',
  over_request_rate_limit:'Muitas tentativas. Aguarde e tente novamente.',
  over_email_send_rate_limit:'Aguarde antes de solicitar outro e-mail.',
  AuthRetryableFetchError:'Não foi possível conectar. Confira sua conexão e tente novamente.',
};

export function authMessage(error:unknown,fallback='Não foi possível continuar. Tente novamente.'){
  if(!error||typeof error!=='object')return fallback;
  const {code,name,message}=error as {code?:string;name?:string;message?:string};
  if(code&&Object.hasOwn(messages,code))return messages[code];
  if(name&&Object.hasOwn(messages,name))return messages[name];
  if(message==='Invalid login credentials')return messages.invalid_credentials;
  return fallback;
}

export function recoveryCallback(search:string,hash:string){
  const params=new URLSearchParams(search);
  const fragment=new URLSearchParams(hash.slice(1));
  const type=fragment.get('type')??params.get('type');
  const error=fragment.get('error_code')??params.get('error_code')??fragment.get('error')??params.get('error');
  const recovery=params.get('auth')==='reset'||type==='recovery'||type==='invite'||error==='otp_expired';
  return {
    attempted:recovery,
    awaitingSession:recovery&&!error&&(Boolean(params.get('code'))||Boolean(fragment.get('access_token'))),
    error:recovery&&error?authMessage({code:error},'Não foi possível usar o link. Solicite um novo link de recuperação.'):'',
  };
}
