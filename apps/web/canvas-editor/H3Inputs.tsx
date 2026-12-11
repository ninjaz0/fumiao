import {useLayoutEffect,useRef,useState} from 'react';
import {Plus,X,ArrowLeftRight,Mic,AtSign} from 'lucide-react';
import {useDialogExit} from '../app/dialog-motion';
import {DirectAudio,DirectVideo} from '../app/media-playback';
import {frameAspectMatches,assetReferenceType} from './h3References';
import {uploadH3} from './api';
import type {Asset,H3Options} from './types';
export const mediaType=assetReferenceType;
export function H3Inputs({options,ids,assets,onChange,onAsset,onMention,onBusy}:{options:H3Options;ids:string[];assets:Asset[];onChange:(options:H3Options,ids:string[])=>void;onAsset:(a:Asset)=>void;onMention:(token:string)=>void;onBusy:(busy:boolean)=>void}) {
 const picker=useRef<HTMLInputElement>(null),target=useRef<'first_frame'|'last_frame'|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState<string|null>(null);
 const previewDialog=useRef<HTMLDialogElement>(null);
 const {dismiss:closePreview}=useDialogExit(previewDialog,()=>setPreview(null),{
   onDismiss:()=>previewDialog.current?.querySelector<HTMLMediaElement>('video,audio')?.pause(),
 });
 useLayoutEffect(()=>{if(preview)previewDialog.current?.showModal()},[preview]);
 const dragged=useRef<string|null>(null);
 function reorder(id:string,to:number) {
   const from=ids.indexOf(id);
   if(busy || from<0 || to<0 || to>=ids.length || from===to)return;
   const next=[...ids];next.splice(from,1);next.splice(to,0,id);onChange(options,next);
 }
 const asset=(id?:string|null)=>assets.find(a=>a.id===id);
 const frames=options.mode==='frames';
 const label=(id:string)=>({Picture:'图片',Video:'视频',Audio:'音频'})[mediaType(asset(id))]+(ids.filter(k=>mediaType(asset(k))===mediaType(asset(id))).indexOf(id)+1);
 const media=(id:string,controls=false)=>mediaType(asset(id))==='Picture'?<img src={'/media/'+id} alt=""/>:mediaType(asset(id))==='Video'?<DirectVideo source={'/media/'+id} fragment="#t=0.1" muted={!controls} controls={controls} preload="metadata" playsInline/>:controls?<DirectAudio source={'/media/'+id} preload="metadata" controls/>:<Mic size={24}/>;
 const choose=(slot:'first_frame'|'last_frame'|null)=>{target.current=slot;picker.current?.click();};
 const upload=async(files:File[])=>{
  if(busy)return;setBusy(true);onBusy(true);setError('');let nextIds=[...ids],next={...options};const batchAssets=new Map(assets.map(a=>[a.id,a]));
  try {for(const file of files){
   if(frames&&(file.type.startsWith('video/')||file.type.startsWith('audio/')))throw new Error('首尾帧只接收图片');
   const slot=frames?(target.current||(!next.first_frame?'first_frame':!next.last_frame?'last_frame':null)):null;
   if(frames&&!slot)throw new Error('两个帧位置已填满，请先移除图片');
   if(!frames){
    if(nextIds.length>=12)throw new Error('最多选择 12 个参考素材');
    const incomingType=file.type.startsWith('video/')?'Video':file.type.startsWith('audio/')?'Audio':'Picture';
    const currentOfType=nextIds.filter(k=>mediaType(batchAssets.get(k))===incomingType).length;
    const cap=incomingType==='Picture'?9:3;
    if(currentOfType>=cap)throw new Error(incomingType==='Picture'?'最多选择 9 张图片':incomingType==='Video'?'最多选择 3 段视频':'最多选择 3 段音频');
   }
   const a=await uploadH3(file);onAsset(a);batchAssets.set(a.id,a);
   if(frames&&slot){
    const other=batchAssets.get(next[slot==='first_frame'?'last_frame':'first_frame']||'');if(!frameAspectMatches(other,a))throw new Error('已保留首张图片；请更换为比例相同的另一帧');next={...next,[slot]:a.id};target.current=null;
   }else nextIds.push(a.id);
   onChange(next,nextIds);
  }}catch(e){setError((e as Error).message);}finally{setBusy(false);onBusy(false);}
 };
 return <div className="cv-h3-inputs" aria-busy={busy} onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();}} onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();e.stopPropagation();void upload([...e.dataTransfer.files]);}}} onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();void upload([...e.clipboardData.files]);}}}>
 <input ref={picker} hidden type="file" aria-label="上传 H3 参考素材" accept={frames?'image/*':'image/*,video/mp4,video/webm,video/quicktime,audio/*'} multiple={!frames} onChange={e=>{void upload([...e.target.files||[]]);e.target.value='';}}/>
 {frames?<div className="cv-h3-frames">{(['first_frame','last_frame'] as const).map((slot,i)=><div className="cv-h3-slot-wrap" key={slot}>{i===1&&<button className="cv-h3-swap" disabled={busy||(!options.first_frame&&!options.last_frame)} aria-label="交换首尾帧" onClick={()=>onChange({...options,first_frame:options.last_frame,last_frame:options.first_frame},ids)}><ArrowLeftRight size={18}/></button>}<div className="cv-h3-card"><button disabled={busy} data-empty={options[slot]?undefined:true} aria-label={(options[slot]?'预览':'上传')+(i?'尾帧':'首帧')} onClick={()=>options[slot]?setPreview(options[slot]!):choose(slot)}>{options[slot]?media(options[slot]!):<Plus size={22}/>}<span>{i?'尾帧':'首帧'}</span></button>{options[slot]&&<button className="cv-h3-remove" disabled={busy} aria-label={'移除'+(i?'尾帧':'首帧')} onClick={()=>onChange({...options,[slot]:null},ids)}><X size={12}/></button>}</div></div>)}</div>:<div className="cv-h3-strip">{ids.map(id=><div className="cv-h3-item" key={id} draggable={!busy}
 onDragStart={e=>{dragged.current=id;e.dataTransfer.setData('application/x-canvas-reference',id);e.dataTransfer.effectAllowed='move'}}
 onDragEnd={()=>{dragged.current=null}}
 onDragOver={e=>{if(dragged.current)e.preventDefault()}}
 onDrop={e=>{if(dragged.current){e.preventDefault();e.stopPropagation();reorder(dragged.current,ids.indexOf(id));dragged.current=null}}}
 onKeyDown={e=>{if(e.shiftKey && (e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();e.stopPropagation();reorder(id,ids.indexOf(id)+(e.key==='ArrowRight'?1:-1))}}}
 title="拖动调整顺序，或使用 Shift 和左右方向键"><div className="cv-h3-card"><button aria-label={'预览'+label(id)} onClick={()=>setPreview(id)}>{media(id)}<span>{label(id)}</span></button><button className="cv-h3-remove" disabled={busy} aria-label={'移除'+label(id)} onClick={()=>onChange({...options,video_audio:options.video_audio?.filter(k=>k!==id)},ids.filter(k=>k!==id))}><X size={12}/></button></div><button className="cv-h3-mention" aria-label={'引用'+label(id)} onClick={()=>onMention(`<${mediaType(asset(id))} ${ids.filter(k=>mediaType(asset(k))===mediaType(asset(id))).indexOf(id)+1}>`)}><AtSign size={12}/>引用</button>{(asset(id)?.kind==='ref_video'||asset(id)?.kind==='video')&&asset(id)?.has_audio!==false&&<label className="cv-h3-sound"><input type="checkbox" checked={options.video_audio?.includes(id)||false} onChange={e=>onChange({...options,video_audio:e.target.checked?[...(options.video_audio||[]),id]:options.video_audio?.filter(k=>k!==id)},ids)}/>声音</label>}</div>)}<button className="cv-h3-add" disabled={busy} onClick={()=>choose(null)}><Plus size={20}/><span>参考内容</span></button></div>}
 {busy&&<p role="status">正在上传素材…</p>}{error&&<p className="error" role="alert">{error}</p>}
 {preview&&<dialog ref={previewDialog} data-motion-exit="" closedby="any" className="cv-h3-preview" aria-label="参考素材预览" onCancel={e=>{e.preventDefault();closePreview();}} onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}>{media(preview,true)}<button type="button" className="secondary" autoFocus onClick={closePreview}>关闭预览</button></dialog>}
 </div>;
}
