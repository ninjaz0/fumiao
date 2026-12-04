import { canvasNodeTextLimit } from "@fumiao/plugin-sdk/canvas-limits.js";
import {useEffect,useMemo,useRef,useState,type KeyboardEventHandler} from 'react';
import type {Asset} from './types';
import {pictureMentions, PictureMentionMenu, type PictureMention} from './ReferencePromptInput';
import {h3MediaType,h3TokenKey} from './h3References';
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function H3Prompt({value,ids,assets,frames,onChange,onFocus,onBlur,onKeyDown}:{value:string;ids:string[];assets:Asset[];frames:boolean;onChange:(s:string)=>void;onFocus:()=>void;onBlur:()=>void;onKeyDown:KeyboardEventHandler<HTMLDivElement>}) {
 const editor=useRef<HTMLDivElement>(null),signature=useRef('');
 const [mentionQuery,setMentionQuery]=useState<string|null>(null);
 const [activeIdx,setActiveIdx]=useState(0);
 const read=()=>{
  function text(n:Node):string {
   if(n.nodeType===Node.TEXT_NODE)return n.textContent||'';
   if(!(n instanceof HTMLElement))return '';
   if(n.dataset.ref){const type=h3MediaType(n.dataset.ref,assets),i=ids.filter(k=>h3MediaType(k,assets)===type).indexOf(n.dataset.ref);return i<0?'':`<${type} ${i+1}>`;}
   if(n.tagName==='BR')return '\n';
   const v=[...n.childNodes].map(text).join('');return ['DIV','P'].includes(n.tagName)?v+'\n':v;
  }
  return [...editor.current?.childNodes||[]].map(text).join('').replace(/\n+$/,'');
 };
 const candidates = useMemo(
  () => pictureMentions(ids.filter(id => h3MediaType(id, assets) === 'Picture'), frames ? null : mentionQuery),
  [ids, assets, frames, mentionQuery],
 );
 const detectMention=(raw:string)=>{
  const match=raw.match(/(?:^|[\s，。；、])@([^\s@]{0,24})$/);
  if(!match){setMentionQuery(null);return;}
  setMentionQuery(match[1]);
  setActiveIdx(0);
 };
 const applyCandidate=(cand:PictureMention)=>{
  const current=read();
  const atIndex=current.lastIndexOf('@');
  if(atIndex<0){setMentionQuery(null);return;}
  const insertion=`${cand.token} `;
  const next=(current.slice(0,atIndex)+insertion).slice(0,canvasNodeTextLimit);
  setMentionQuery(null);
  onChange(next);
 };
 useEffect(()=>{
  const el=editor.current;if(!el)return;const key=JSON.stringify([ids,frames]);if(read()===value&&signature.current===key)return;
  let cursor=0,html='';for(const match of value.matchAll(/<(Picture|Video|Audio) (\d+)>/g)){
   html+=escape(value.slice(cursor,match.index)).replace(/\n/g,'<br>');const id=h3TokenKey(match[1],Number(match[2]),ids,assets);
   html+=id&&!frames?`<span class="cv-reference-token" contenteditable="false" data-ref="${escape(id)}">${match[1]==='Picture'?`<img src="/media/${escape(id)}?variant=thumb" alt="">`:''}<span>${({Picture:'图片',Video:'视频',Audio:'音频'} as Record<string,string>)[match[1]]}${match[2]}</span></span>`:escape(match[0]);cursor=match.index!+match[0].length;
  }
  el.innerHTML=html+escape(value.slice(cursor)).replace(/\n/g,'<br>');signature.current=key;
 },[value,ids.join(','),frames,assets]);
 return <div className="fm-ref-prompt-wrap">
  <div ref={editor} className="composer-prompt cv-h3-prompt" contentEditable suppressContentEditableWarning role="textbox" aria-label="生成提示词" aria-multiline="true" data-placeholder={frames?'描述画面的运动与首尾帧之间的过渡':'描述想生成的视频，键入 @ 引用参考图'} onFocus={onFocus} onBlur={()=>{setTimeout(()=>setMentionQuery(null),150);onBlur()}} onInput={()=>{const next=read().slice(0,canvasNodeTextLimit);onChange(next);detectMention(next)}} onKeyDown={e=>{
   if(e.nativeEvent.isComposing)return;
   onKeyDown(e);
   if(e.defaultPrevented||mentionQuery===null||!candidates.length)return;
   if(e.key==='ArrowDown'){e.preventDefault();setActiveIdx(i=>(i+1)%candidates.length)}
   else if(e.key==='ArrowUp'){e.preventDefault();setActiveIdx(i=>(i-1+candidates.length)%candidates.length)}
   else if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();applyCandidate(candidates[activeIdx]??candidates[0])}
   else if(e.key==='Escape'){e.preventDefault();setMentionQuery(null)}
  }} onPaste={e=>{
   e.preventDefault();const text=e.clipboardData.getData('text/plain'),selection=getSelection();if(!selection?.rangeCount)return;const range=selection.getRangeAt(0);range.deleteContents();const node=document.createTextNode(text);range.insertNode(node);range.setStartAfter(node);range.collapse(true);selection.removeAllRanges();selection.addRange(range);const next=read().slice(0,canvasNodeTextLimit);onChange(next);detectMention(next);
  }}/>
  <PictureMentionMenu candidates={candidates} active={activeIdx} choose={applyCandidate} />
 </div>;
}
