import {useState} from 'react';
import {createPortal} from 'react-dom';
import {Bike,BriefcaseBusiness,Car,Check,ChevronDown,CircleDollarSign,Dumbbell,Gamepad2,Gift,GraduationCap,HeartPulse,House,Laptop,PawPrint,PiggyBank,Plane,ShoppingCart,Tag,Target,TrendingUp,Utensils,Vault,Wallet} from 'lucide-react';
import {Modal} from './ui';

export const visualIcons={
  tag:[Tag,'Etiqueta'],food:[Utensils,'Alimentação'],home:[House,'Casa'],transport:[Bike,'Transporte'],
  car:[Car,'Carro'],travel:[Plane,'Viagem'],health:[HeartPulse,'Saúde'],education:[GraduationCap,'Educação'],
  cart:[ShoppingCart,'Compras'],pet:[PawPrint,'Pets'],fitness:[Dumbbell,'Academia'],technology:[Laptop,'Tecnologia'],
  wallet:[Wallet,'Dinheiro'],investment:[TrendingUp,'Investimentos'],gift:[Gift,'Presentes'],leisure:[Gamepad2,'Lazer'],
  briefcase:[BriefcaseBusiness,'Trabalho'],target:[Target,'Metas'],vault:[Vault,'Reservas'],tax:[CircleDollarSign,'Impostos'],savings:[PiggyBank,'Economia'],
} as const;
const palette=[
  ['Dourado','#ebc65d'],['Laranja','#e88849'],['Vermelho','#d94a4f'],['Rosa','#dd78ac'],
  ['Vinho','#913a58'],['Roxo','#987be0'],['Azul','#5599dd'],['Turquesa','#49b8bc'],
  ['Verde','#48b88a'],['Oliva','#909c58'],['Marrom','#a6785f'],['Cinza','#8994a8'],
];
const validHex=/^#[a-f0-9]{6}$/i;
type Channels=[number,number,number];
function hexToHsl(hex:string):Channels{
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
  const max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min,l=(max+min)/2;
  const hue=delta===0?0:max===r?(g-b)/delta:max===g?(b-r)/delta+2:(r-g)/delta+4;
  return [Math.round((hue*60+360)%360),delta?Math.round(100*delta/(1-Math.abs(2*l-1))):0,Math.round(l*100)];
}
function hslToHex([h,s,l]:Channels){
  const light=l/100, amplitude=(s/100)*Math.min(light,1-light);
  const channel=(position:number)=>{
    const angle=(position+h/30)%12;
    const value=light-amplitude*Math.max(-1,Math.min(angle-3,9-angle,1));
    return Math.round(255*value).toString(16).padStart(2,'0');
  };
  return '#'+channel(0)+channel(8)+channel(4);
}

export function VisualIcon({id,color,size=18}:{id?:string;color?:string;size?:number}){
  const [Icon]=visualIcons[id as keyof typeof visualIcons]??visualIcons.tag;
  return <Icon size={size} style={{color}} aria-hidden="true"/>;
}

export function ColorPicker({name,label='Cor',value,onApply}:{name?:string;label?:string;value:string;onApply?:(value:string)=>void}){
  const [draft,setDraft]=useState<string>();
  const [channels,setChannels]=useState<Channels>(()=>hexToHsl(value));
  const preview=draft&&validHex.test(draft)?draft:value;
  function pick(hex:string){setDraft(hex);if(validHex.test(hex))setChannels(hexToHsl(hex));}
  return <div className="field visual-field"><span>{label}</span>{name&&<input type="hidden" name={name} value={value}/>}
    <button type="button" className="secondary visual-trigger" aria-label={label+' '+value} onClick={()=>pick(value)}>
      <i style={{background:value}}/>{value.toUpperCase()}<ChevronDown size={14}/>
    </button>
    {draft!==undefined&&createPortal(<Modal title="Escolher cor" onClose={()=>setDraft(undefined)}>
      <div className="dialog-form">
        <div className="visual-grid">{palette.map(([title,color])=><button type="button" key={title} title={title} aria-label={title}
          className="color-swatch" style={{background:color}} aria-pressed={draft.toLowerCase()===color} onClick={()=>pick(color)}>
          {draft.toLowerCase()===color&&<Check size={17}/>}
        </button>)}</div>
        <fieldset className="color-channels"><legend>Cor personalizada</legend>
          {['Matiz','Saturação','Luminosidade'].map((label,index)=><label className="color-channel" key={label}>{label}
            <input type="range" min={0} max={index===0?359:100} value={channels[index]} style={{accentColor:preview}} onChange={e=>{
              const next=[...channels] as Channels;next[index]=Number(e.target.value);setChannels(next);setDraft(hslToHex(next));
            }}/></label>)}
        </fieldset>
        <label className="field">Hexadecimal<input value={draft} onChange={e=>pick(e.target.value)} maxLength={7} spellCheck={false}/></label>
        <div className="visual-preview"><i style={{background:preview}}/> Prévia</div>
        <footer><button type="button" className="secondary" onClick={()=>setDraft(undefined)}>Cancelar</button>
          <button type="button" className="primary" disabled={!validHex.test(draft)} onClick={()=>{onApply?.(draft.toLowerCase());setDraft(undefined);}}>Aplicar cor</button></footer>
      </div>
    </Modal>,document.body)}
  </div>;
}

export function IconPicker({name='icon',value,color,options,onChange}:{name?:string;value:string;color:string;options?:readonly string[];onChange:(value:string)=>void}){
  const [open,setOpen]=useState(false);
  return <div className="field visual-field"><span>Ícone</span><input type="hidden" name={name} value={value}/>
    <button type="button" className="secondary visual-trigger" aria-label="Escolher ícone" onClick={()=>setOpen(true)}>
      <VisualIcon id={value} color={color}/>{visualIcons[value as keyof typeof visualIcons]?.[1]??'Ícone'}<ChevronDown size={14}/>
    </button>
    {open&&createPortal(<Modal title="Escolher ícone" onClose={()=>setOpen(false)}>
      <div className="visual-grid dialog-form">{Object.entries(visualIcons).filter(([id])=>!options||options.includes(id)).map(([id,[,label]])=><button
        type="button" key={id} className="secondary icon-swatch" title={label} aria-label={label} aria-pressed={id===value}
        onClick={()=>{onChange(id);setOpen(false);}}><VisualIcon id={id} color={color} size={21}/></button>)}</div>
    </Modal>,document.body)}
  </div>;
}

export function VisualFields({initialColor,initialIcon,options}:{initialColor:string;initialIcon:string;options?:readonly string[]}){
  const [color,setColor]=useState(initialColor),[icon,setIcon]=useState(initialIcon);
  return <><ColorPicker name="color" value={color} onApply={setColor}/><IconPicker value={icon} color={color} options={options} onChange={setIcon}/></>;
}

export function ColorField({initialColor}:{initialColor:string}){
  const [value,setValue]=useState(initialColor);
  return <ColorPicker name="color" value={value} onApply={setValue}/>;
}
