const pending=new Set<symbol>();
let installed=false;

export function pendingEdit(key:symbol,dirty:boolean){
  if(dirty)pending.add(key);
  else pending.delete(key);
  if(!installed&&dirty){
    installed=true;
    window.addEventListener('beforeunload',event=>{
      if(pending.size){event.preventDefault();event.returnValue='';}
    });
  }
}

export function canLeaveEdits(){
  return !pending.size||window.confirm('Há alterações sem salvar. Deseja sair e descartar essas alterações?');
}
