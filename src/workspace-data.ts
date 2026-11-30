import {db,list,result,type Amount,type Base,type Member} from './data';

export type Space={id:string;name:string;kind:'personal'|'shared';icon:string};
export type Preferences={user_id:string;full_name:string;display_name:string;phone:string;birthday:string|null;bio:string;
  theme:'dark'|'light'|'system';accent:string;avatar_path:string|null;last_workspace:string|null;
  sidebar_style:'neutral'|'tinted';workweek:number;city?:string;state_code?:string;job_title?:string};
export type History=Base&{fingerprint:string;source_line:number;competence:string|null;confirmed_day:string|null;kind:string;
  label:string;person:string|null;amount:Amount|null;details:Record<string,unknown>;issue:string|null;reviewed:boolean;review_note:string;updated_at:string};
export type Source={filename:string;competence:string|null;fingerprint:string};
export type Reminder=Base&{day:string;label:string;done:boolean;start_time:string|null;all_day:boolean;description:string;color:string;
  event_kind?:'reminder'|'payment'|'receipt'|'personal';event_amount?:Amount|null;
  repeat_rule:'none'|'daily'|'weekly'|'monthly'|'yearly'|'interval';revision:number;repeat_until?:string|null;repeat_interval?:number;excluded_days?:string[]};
export type ColumnKind='text'|'number'|'currency'|'percent'|'date'|'time'|'boolean'|'select'|'status'|'note';
export type Column={id:string;name:string;type:ColumnKind;hidden?:boolean;width?:number;options?:{label:string;color:string}[]};
export type Cell=string|number|boolean|null;
export type Sheet=Base&{name:string;description:string;icon:string;color:string;columns:Column[];revision:number;archived:boolean;deleted_at:string|null;
  workbook:Record<string,unknown>|null;folder_id?:string|null;original_ext?:'csv'|'xlsx'|null;original_name?:string|null};
export type SheetFolder=Base&{name:string;parent_id:string|null};
export type SheetRow=Base&{sheet_id:string;cells:Record<string,Cell>;revision:number;updated_at:string;updated_by:string;archived:boolean};
export type Invite={id:string;email:string;role:Member['role'];expires_at:string;accepted_at:string|null;revoked_at:string|null};
export const loadSpaces=()=>result<Space[]>(db.from('companies').select('id,name,kind,icon').order('name'));
export const loadHistory=(c:string)=>list<History>('history_entries',c,'id');
export const loadSources=(c:string)=>result<Source[]>(db.from('history_sources').select('filename,competence,fingerprint').eq('company_id',c));
export const loadReminders=(c:string)=>list<Reminder>('reminders',c,'day');
export const loadSheets=(c:string)=>list<Sheet>('custom_sheets',c,'name');
export const loadFavorites=(c:string)=>result<{sheet_id:string}[]>(db.from('sheet_favorites').select('sheet_id').eq('company_id',c));
export const loadPreferences=(user:string)=>result<Preferences|null>(db.from('user_preferences').select('*').eq('user_id',user).maybeSingle());
export async function savePreferences(user:string,values:Partial<Omit<Preferences,'user_id'>>){
  const saved=await result<Preferences>(db.rpc('save_my_preferences',{patch:values}).single());
  if(!saved||saved.user_id!==user)throw new Error('Não foi possível confirmar a gravação do perfil.');
  return saved;
}
export async function loadSheetRows(company:string,sheet:string){
  const data:SheetRow[]=[];
  for(let start=0;;start+=300){
    const rows=await result<SheetRow[]>(db.from('custom_rows').select('*').eq('company_id',company).eq('sheet_id',sheet)
      .eq('archived',false).order('created_at').order('id').range(start,start+299));
    data.push(...rows);
    if(rows.length<300)return data;
  }
}
