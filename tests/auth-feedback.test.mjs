import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authMessage,recoveryCallback} from '../src/auth-feedback.ts';

test('traduz erros de autenticação sem revelar detalhes internos',()=>{
  assert.equal(authMessage({code:'invalid_credentials'}),'E-mail ou senha incorretos');
  assert.equal(authMessage(new Error('Invalid login credentials')),'E-mail ou senha incorretos');
  assert.equal(authMessage({code:'weak_password'}),'Escolha uma senha mais forte.');
  assert.match(authMessage({code:'email_not_confirmed'}),/Confirme seu e-mail/);
  assert.match(authMessage({code:'over_email_send_rate_limit'}),/Aguarde/);
  assert.equal(authMessage({message:'Internal error'}),'Não foi possível continuar. Tente novamente.');
});

test('distingue links de recuperação, convite e callback expirado',()=>{
  assert.equal(recoveryCallback('?auth=reset','').awaitingSession,false);
  assert.equal(recoveryCallback('?auth=reset&code=fixture','').awaitingSession,true);
  assert.equal(recoveryCallback('','#type=invite&access_token=fixture').awaitingSession,true);
  assert.equal(recoveryCallback('','#dashboard').attempted,false);
  const invalid=recoveryCallback('?auth=reset','#error=access_denied&error_code=otp_expired');
  assert.equal(invalid.awaitingSession,false);
  assert.match(invalid.error,/O link expirou/);
});
