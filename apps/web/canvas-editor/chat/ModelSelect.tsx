import {useEffect,useId,useRef,useState} from 'react';
import {usePresence} from '../../app/presence';
import {Box,Check,ChevronDown} from 'lucide-react';

type Model={label:string;canvas_tools?:boolean};
/** Models without tool calling can only talk; the canvas assistant needs tools to edit. */
export const canEditCanvas=(model?:{canvas_tools?:boolean})=>model?.canvas_tools!==false;

export function ModelSelect({models,value,onChange,disabled,canvas=false}:{models:Record<string,Model>;value:string;onChange:(value:string)=>void;disabled:boolean;canvas?:boolean}){
 const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),id=useId();
 const {shown}=usePresence(open);
 const keyboardOpen=useRef(false);
 const keys=Object.keys(models),unavailable=disabled||!keys.length;
 // Mark what each model can do only when the list mixes both kinds.
 const capability=canvas&&keys.some(key=>!canEditCanvas(models[key]));
 const close=(restore=false)=>{setOpen(false);if(restore)trigger.current?.focus()};
 useEffect(()=>{if(unavailable)setOpen(false)},[unavailable]);
 useEffect(()=>{
  if(!open)return;
  const menu=root.current?.querySelector<HTMLDivElement>('[role="listbox"]');
  if(keyboardOpen.current){
   const options=menu?.querySelectorAll<HTMLButtonElement>('[role="option"]');
   options?.[Math.max(0,keys.indexOf(value))]?.focus();
  }else menu?.focus({preventScroll:true});
  const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false)};
  document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);
 },[open]);
 return <div ref={root} className="fm-chat-model" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setOpen(false)}}>
  <button ref={trigger} type="button" className="fm-chat-model-trigger" aria-label={'对话模型：'+(models[value]?.label||'无模型')} aria-haspopup="listbox" aria-expanded={open} tabIndex={open?-1:undefined} aria-controls={open?id:undefined} disabled={unavailable} onClick={e=>{keyboardOpen.current=e.detail===0;setOpen(!open)}} onKeyDown={e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();keyboardOpen.current=true;setOpen(true)}}}><Box size={15}/><span>{models[value]?.label||'无模型'}</span><ChevronDown size={14}/></button>
  {(open||shown)&&<div id={id} className="fm-chat-model-menu fm-canvas-menu-motion" inert={!open} aria-hidden={!open||undefined} data-leaving={!open||undefined} data-choice-direction="up" role="listbox" aria-label="对话模型" tabIndex={-1} onKeyDown={e=>{
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);return}
   const options=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')),index=options.indexOf(document.activeElement as HTMLButtonElement);
   const next=e.key==='ArrowDown'?(index+1)%options.length:e.key==='ArrowUp'?((index<0?0:index)-1+options.length)%options.length:e.key==='Home'?0:e.key==='End'?options.length-1:-1;
   if(next>=0){e.preventDefault();options[next]?.focus()}
  }}>{keys.map(key=>{
   const ability=capability?(canEditCanvas(models[key])?'可编辑画布':'仅对话'):'';
   return <button key={key} type="button" role="option" aria-selected={key===value} aria-label={ability?models[key].label+'，'+ability:undefined} tabIndex={-1} onClick={()=>{onChange(key);close(true)}}>{ability?<span className="fm-chat-model-option"><span>{models[key].label}</span><small className="fm-chat-model-capability" data-chat-only={!canEditCanvas(models[key])||undefined}>{ability}</small></span>:<span>{models[key].label}</span>}{key===value&&<Check size={17} aria-hidden="true"/>}</button>;
  })}</div>}
 </div>;
}
