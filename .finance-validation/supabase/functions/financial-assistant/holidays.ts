// Federal laws 10.607/2002, 6.802/1980 and 14.759/2023.
const holidays:Record<string,string>={
  '01-01':'Confraternização Universal','04-21':'Tiradentes','05-01':'Dia do Trabalho',
  '09-07':'Independência do Brasil','10-12':'Nossa Senhora Aparecida','11-02':'Finados',
  '11-15':'Proclamação da República','11-20':'Dia Nacional de Zumbi e da Consciência Negra','12-25':'Natal',
};
export type PersonalHoliday={day:string;name:string|null;works:boolean};
export function holidayName(day:string,personal:PersonalHoliday[]=[]){
  const custom=personal.find(item=>item.day===day);
  if(custom?.name)return custom.name;
  const key=day.slice(5);
  if(key==='11-20'&&day<'2023-12-22')return undefined;
  return holidays[key];
}
export const worksOnHoliday=(day:string,personal:PersonalHoliday[])=>personal.some(item=>item.day===day&&item.works);
