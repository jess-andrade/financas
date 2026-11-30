import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';

const normalize=value=>value.trim().normalize('NFC').replace(/\s+/g,' ');
const key=value=>normalize(value).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
export function parseCsv(content,delimiter){
  const lines=[]; let fields=[],field='',quoted=false,start=1,line=1;
  content=content.replace(/^\uFEFF/,'').replaceAll('\r\n','\n').replaceAll('\r','\n')+'\n';
  for(let i=0;i<content.length;i++){
    const ch=content[i];
    if(ch==='"'){
      if(quoted&&content[i+1]==='"'){field+='"';i++;}
      else if(quoted||field==='')quoted=!quoted;
      else field+=ch;
    }else if(ch===delimiter&&!quoted){fields.push(field);field='';}
    else if(ch==='\n'){
      if(quoted)field+='\n';
      else {fields.push(field);if(fields.some(v=>v.trim()))lines.push({line:start,cells:fields});fields=[];field='';start=line+1;}
      line++;
    }else field+=ch;
  }
  if(quoted)throw new Error('Aspas abertas no CSV.');
  return lines;
}
const number=s=>{
  const clean=normalize(s).replace(/R?\$|%|\s/g,'');
  if(!clean)return null;
  if(clean==='-')return 0;
  if(!/^-?\d+(?:\.\d{3})*(?:,\d+)?$/.test(clean))return null;
  return Number(clean.replaceAll('.','').replace(',','.'));
};
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
const hours=s=>/^\d+:\d{2}(?::\d{2})?$/.test(s)?s.split(':').reduce((sum,v,i)=>sum+Number(v)/60**i,0):null;
const names=['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const weekdays=['domingo','segunda-feira','terca-feira','quarta-feira','quinta-feira','sexta-feira','sabado'];
function competenceOf(filename){
  const month=filename.match(/- (\d{1,2})_(\d{4})(?: \(\d+\))?\.csv$/i);
  if(month)return month[2]+'-'+month[1].padStart(2,'0')+'-01';
  const timeSheet=key(filename).match(/^horas - (\w+) (\d{4})/);
  if(timeSheet&&names.includes(timeSheet[1]))return timeSheet[2]+'-'+String(names.indexOf(timeSheet[1])+1).padStart(2,'0')+'-01';
  return null;
}
function interpret(filename,raw,competence){
  const records=[];let block='',previous='',balance='',calculation=false;
  const add=(line,kind,label,amount,details={},issue=null,person=null,day=null)=>{
    records.push({source_line:line,source_key:`${line}:${kind}:${person??''}:${label}`,kind,label,amount,details,issue,person,confirmed_day:day,competence});
  };
  const conflict=(a,b)=>a!==null&&b!==null&&round(a)!==round(b);
  if(/^Horas -/i.test(filename)){
    for(const {line,cells} of raw){
      const [label='',entry='',interval='',exit='',total='',extra='',notes='']=cells.map(normalize);
      if(line===1)continue;
      const match=label.match(/^(.*?)\s*\((\d{2})\/(\d{2})\)$/);
      if(!match){
        add(line,'control',label||'Referência de horas',number(notes),{original:cells});
        continue;
      }
      const candidate=competence.slice(0,4)+'-'+match[3]+'-'+match[2];
      const parsed=new Date(candidate+'T12:00:00Z');
      const valid=!Number.isNaN(+parsed)&&parsed.toISOString().slice(0,10)===candidate;
      const day=valid&&candidate.startsWith(competence.slice(0,7))?candidate:null;
      const reported=hours(total);
      const calculated=hours(exit)-hours(entry)-hours(interval);
      const warnings=[];
      if(!day)warnings.push('Data original '+match[2]+'/'+match[3]+' fora da competência do arquivo; data diária não atribuída.');
      else if(key(match[1])!==weekdays[parsed.getUTCDay()])warnings.push('Dia da semana informado diverge do calendário.');
      if(conflict(reported,calculated))warnings.push('Total informado diverge da jornada por horários.');
      add(line,'hours',label,null,{entry,interval,exit,hours:reported,extra:hours(extra),notes,original:cells},warnings.join(' ')||null,'Luiz',day);
    }
    return records;
  }
  const snapshots=new Map(), planned=new Map();
  const balanceRow=(line,label,value,heading,position)=>{
    const sourceMonth=heading.match(/\(([^)]+)\)/)?.[1];
    const possible=sourceMonth?names.indexOf(key(sourceMonth))+1:0;
    const current=competence?Number(competence.slice(5,7)):0;
    const issue=position==='final'&&possible&&possible!==current?'Cabeçalho do saldo final indica outro mês; competência do saldo não confirmada.'
      :position==='anterior'&&possible&&possible!==current-1?'Cabeçalho do saldo anterior não indica o mês imediatamente anterior; conferir.'
      :'Saldo informado sem movimentações suficientes para conciliação.';
    add(line,'balance',label,number(value),{heading,position,source_month:sourceMonth??null},issue);
  };
  for(const {line,cells} of raw){
    const [a='',b='',c='',d='',e='',f='']=cells.map(normalize);
    const x=key(a), y=key(d), z=key(e);
    if(x.startsWith('contabilidade da empresa'))continue;
    if(x==='contas p/ pagar'){block='expense';previous=e;continue;}
    if(x==='salarios'){block='payroll';if(key(b)==='h/h')continue;else continue;}
    if(x==='abatimentos'){block='planned';continue;}
    if(x==='caixinhas - deposito'){block='reserve';calculation=y==='calculos';continue;}
    if(x==='caixinhas - controle'||x.startsWith('saldo - conta')){block='balance';balance=a;continue;}
    if(x==='giovanni'&&y==='luiz'){block='statement';continue;}
    if(block==='expense'){
      if(previous&&e)balanceRow(line,e,f,previous,'anterior');
      if(x==='total'||x.startsWith('mensal')||(!a&&c))add(line,'control',a||'Total de contas informado',number(c),{block:'expense'});
      else if(a)add(line,competence?'expense':'annual',a,number(c),{status:competence?b:d,timing:competence?null:b},
        !c?'Obrigação listada sem valor.':!competence?'Referência sem ano ou data diária; histórico de pagamento não atribuído.':null);
    }else if(block==='payroll'){
      if(['giovanni','luiz'].includes(x)){
        const gross=number(d),rate=number(e),tax=number(f), hourly=number(b);
        snapshots.set(a,{gross,tax,hourly});
        add(line,'payroll',a,gross,{hourly,days:number(c),tax_rate:rate,tax,
          hours:competence==='2026-04-01'&&x==='luiz'?160:null},conflict(tax,gross===null||rate===null?null:gross*rate/100)?'Imposto difere da alíquota aplicada ao bruto.':null,a);
      }else if(a)add(line,'control',a,number(d),{block:'payroll',tax:number(f)});
    }else if(block==='planned'){
      if(['giovanni','luiz'].includes(x)){
        const values={inss:number(b),help:number(c),tax:number(d),bonus:number(e)};
        const total=round(Object.values(values).reduce((sum,n)=>sum+(n??0),0));
        planned.set(a,values);
        add(line,'planned_deduction',a,total,values,null,a);
      }else if(a)add(line,'control',a,number(e),{block:'planned_deduction'});
    }else if(block==='reserve'){
      if(a)add(line,'reserve_plan',a,number(b),{},null);
      if(calculation&&d)add(line,'calculation',d,number(e),{},null);
    }else if(block==='balance'){
      if(a)balanceRow(line,a,b,balance,'final');
    }else if(block==='statement'){
      for(const [person,label,value] of [['Giovanni',a,b],['Luiz',d,e]]){
        if(!label)continue;
        const normalized=key(label), amount=number(value);
        const slot=normalized.includes('empresa')?'help':normalized.includes('caixinha')?'bonus':normalized.includes('imposto')?'tax':normalized.includes('inss')?'inss':null;
        const expected=slot?planned.get(person)?.[slot]:null;
        const issue=expected!=null&&(amount===null||conflict(expected,amount))?'Demonstrativo individual diverge dos abatimentos previstos.':null;
        add(line,'statement',label,amount,{planned:expected??null},issue,person);
      }
    }else if(a||z)add(line,'control',a||e,null,{original:cells},'Linha fora dos blocos reconhecidos.');
  }
  for(const row of records.filter(r=>r.kind==='statement'&&key(r.label)==='total')){
    const components=records.filter(r=>r.kind==='statement'&&r.person===row.person&&key(r.label).startsWith('abatimento'));
    const gross=snapshots.get(row.person)?.gross;
    const calculated=gross==null?null:round(gross-components.reduce((sum,r)=>sum+(r.amount??0),0));
    row.details.calculated_net=calculated;
    const expected=planned.get(row.person);
    if(expected&&conflict(round(components.reduce((n,r)=>n+(r.amount??0),0)),round(Object.values(expected).reduce((n,v)=>n+(v??0),0))))
      row.issue='Total de abatimentos do demonstrativo difere do planejamento.';
    if(conflict(row.amount,calculated))row.issue='Total líquido informado diverge do cálculo dos componentes preservados.';
  }
  return records;
}

export function prepareHistory(directory='.'){
  const files=readdirSync(directory).filter(f=>/\.csv$/i.test(f)).sort((a,b)=>
    Number(/ \(\d+\)\.csv$/.test(a))-Number(/ \(\d+\)\.csv$/.test(b))||a.localeCompare(b,'pt-BR',{numeric:true}));
  const distinct=new Map(), duplicates=[];
  for(const filename of files){
    const content=readFileSync(directory+'/'+filename,'utf8');
    const raw_rows=parseCsv(content,(content.split(/\r?\n/,1)[0].match(/;/g)?.length??0)>2?';':',');
    const normalized=raw_rows.map(({cells})=>{const row=cells.map(normalize);while(row.at(-1)==='')row.pop();return row;});
    const fingerprint=createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    if(distinct.has(fingerprint)){duplicates.push({filename,of:distinct.get(fingerprint).filename});continue;}
    const competence=competenceOf(filename);
    if(!competence&&!/Geral/i.test(filename))throw new Error('Competência ou formato não reconhecido: '+filename);
    distinct.set(fingerprint,{filename,competence,fingerprint,raw_rows,entries:interpret(filename,raw_rows,competence)});
  }
  return {files:[...distinct.values()],duplicates};
}

export function historySql({files}){
  const input=JSON.stringify(files).replaceAll("'","''");
  return `with candidates as (
    select c.id,m.user_id,m.password_pending from financas.companies c
    join financas.members m on m.company_id=c.id join auth.users u on u.id=m.user_id
    where c.kind='shared' and c.name in('Minha empresa','Luiz & Giovanni') and lower(u.email)='luiz.sntn@outlook.com'
  ), target as (
    select * from candidates where (select count(*) from candidates)=1
  ), renamed as (
    update financas.companies c set name='Luiz & Giovanni',icon='briefcase' from target t where c.id=t.id and c.name='Minha empresa' returning c.id
  ), ownership as (
    update financas.members m set role='owner' from target t where m.company_id=t.id and m.user_id=t.user_id
      and m.role='admin' and not exists(select 1 from financas.members o where o.company_id=t.id and o.role='owner') returning m.user_id
  ), imported as (
    select * from jsonb_to_recordset('${input}'::jsonb) as j(filename text,competence date,fingerprint text,raw_rows jsonb,entries jsonb)
  ), destinations as (
    select i.*, case when i.filename~*'^Horas - ' then personal.id else t.id end company_id
    from target t cross join imported i left join financas.companies personal
      on personal.kind='personal' and personal.personal_owner=t.user_id
  ), saved_sources as (
    insert into financas.history_sources(company_id,fingerprint,filename,competence,raw_rows)
    select i.company_id,i.fingerprint,i.filename,i.competence,i.raw_rows from destinations i where i.company_id is not null
    on conflict(company_id,fingerprint) do nothing returning company_id,fingerprint
  ), saved_entries as (
    insert into financas.history_entries(company_id,fingerprint,source_line,source_key,competence,confirmed_day,kind,label,person,amount,details,issue)
    select i.company_id,i.fingerprint,e.source_line,e.source_key,e.competence,e.confirmed_day,e.kind,e.label,e.person,e.amount,e.details,e.issue
      from destinations i
      cross join lateral jsonb_to_recordset(i.entries) as e(source_line integer,source_key text,competence date,confirmed_day date,kind text,label text,person text,amount numeric,details jsonb,issue text)
      where (exists(select 1 from saved_sources s where s.company_id=i.company_id and s.fingerprint=i.fingerprint)
        or exists(select 1 from financas.history_sources s where s.company_id=i.company_id and s.fingerprint=i.fingerprint))
    on conflict(company_id,fingerprint,source_key) do nothing returning fingerprint
  )
  select (select count(*) from target) workspace_count,(select count(*) from renamed) renamed_workspace,
    (select count(*) from ownership) owners_added, jsonb_agg(jsonb_build_object('filename',i.filename,'competence',i.competence,
      'inserted',(select count(*) from saved_entries e where e.fingerprint=i.fingerprint),
      'existing',coalesce((select count(*) from financas.history_entries e join destinations d on d.company_id=e.company_id
        and d.fingerprint=e.fingerprint where e.fingerprint=i.fingerprint),0),
      'requires_personal_workspace',not exists(select 1 from destinations d where d.fingerprint=i.fingerprint and d.company_id is not null))) files
  from imported i;`;
}
export function importReport(bundle){
  return {files:bundle.files.map(f=>({filename:f.filename,competence:f.competence,
    counts:Object.fromEntries([...new Set(f.entries.map(e=>e.kind))].map(kind=>[kind,f.entries.filter(e=>e.kind===kind).length])),
    total:f.entries.length,issues:f.entries.filter(e=>e.issue).map(e=>({line:e.source_line,label:e.label,issue:e.issue}))})),duplicates:bundle.duplicates};
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/historical-import.mjs'))console.log(JSON.stringify(importReport(prepareHistory()),null,2));
