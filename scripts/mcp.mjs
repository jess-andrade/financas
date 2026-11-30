import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import {prepareHistory,historySql} from './historical-import.mjs';

const child = spawn('codex', ['app-server', '-c', 'mcp_servers.business-data.enabled=false', '-c', 'mcp_servers.n8n.enabled=false'], { stdio: ['pipe', 'pipe', 'ignore'] });
const pending = new Map();
let id = 0;
forAwaitResponses();
async function forAwaitResponses() {
  for await (const line of createInterface({ input: child.stdout })) {
    const message = JSON.parse(line);
    const request = pending.get(message.id);
    if (!request) continue;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  }
}
function send(message) { child.stdin.write(JSON.stringify(message) + '\n'); }
function call(method, params) {
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    send({ method, params, id });
  });
}
const timer = setTimeout(() => { child.kill(); process.exit(1); }, 55000);
try {
  await call('initialize', {clientInfo:{name:'financas-maintenance',version:'1.0.0'},capabilities:{experimentalApi:true}});
  send({method:'initialized'});
  const {thread} = await call('thread/start', {cwd:process.cwd(),ephemeral:true});
  const invoke = (tool, args) => call('mcpServer/tool/call',{threadId:thread.id,server:'supabase',tool,arguments:args});
  const project = await invoke('get_project_url', {});
  if (project.isError || !JSON.stringify(project).includes('https://lewnbkdrbwndvwuoejyz.supabase.co')) throw new Error('Projeto Supabase não confirmado.');
  const [mode, input] = process.argv.slice(2);
  const actions = {
    inspect: () => invoke('execute_sql', {query:"select current_database(), array(select unnest(setconfig) from pg_db_role_setting where setrole=(select oid from pg_roles where rolname='authenticator')) as api_settings, array(select tablename from pg_tables where schemaname='financas') as tables, (select count(*) from auth.users) as project_users"}),
    migration: () => invoke('apply_migration',{name:input.split(/[\\/]/).at(-1).replace(/^\d+_|\.sql$/g,''),query:readFileSync(input,'utf8')}),
    query: () => invoke('execute_sql',{query:readFileSync(input,'utf8')}),
    list: () => call('mcpServerStatus/list',{threadId:thread.id,serverName:'supabase'}),
    key: () => invoke('get_publishable_keys',{}),
    history: () => invoke('list_migrations',{}),
    'import-history': () => invoke('execute_sql',{query:historySql(prepareHistory())}),
  };
  console.log('Projeto confirmado:', 'lewnbkdrbwndvwuoejyz');
  const result = await actions[mode ?? 'inspect']();
  console.log(JSON.stringify(result));
  if (result.isError||mode==='migration'&&!result.content?.some(item=>item.type==='text'&&item.text.includes('"success":true'))) process.exitCode = 1;
} finally { clearTimeout(timer); child.kill(); }
