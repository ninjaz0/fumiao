import { ApiError } from "../../workspace-api";
import { chatRequest } from "./api";
import {createPortal} from "react-dom";
import {canvasActions} from "@fumiao/web-compat/canvas-assistant.js";
import {CanvasVideoAction} from "./CanvasVideoAction";
import type {Job} from "../types";
import {useEffect,useImperativeHandle,useLayoutEffect,useRef,useState,useMemo,type RefObject,type ClipboardEvent,type MouseEvent} from 'react';
import {ArrowUp,Square,Plus,Copy,Check,RotateCcw,Trash2,Pencil,PanelLeft,X,FileText,MessageSquare,ArrowDown,LoaderCircle,ExternalLink} from 'lucide-react';
import {marked} from 'marked';
import DOMPurify from 'dompurify';
import {useChatQuote,quoteFunded,type ChatQuote} from './useChatQuote';
import {ChatBill,type TurnBill} from './ChatBill';
import {ModelSelect,canEditCanvas} from './ModelSelect';
import {CanvasMentionInput, type CanvasReferences, type ChatTextField} from './CanvasMentionInput';
import {editChatDraft, readChatDraft, storeChatDraft, type ChatDraft, type ChatReference} from './mentions';
import {ConversationList,type Conversation} from './ConversationList';
import {chatFreshness} from './freshness';
import {noticeDuration,scrollMotion} from '../../app/motion';
import {usePresence} from '../../app/presence';
import {chatSettingsHref,hasAvailableChatModels} from './guidance';
import {readDirectorPlan,type ApplyDirectorPlan} from '../workbench/director-plan';

export type Message={id:number;role:'user'|'assistant';content:string;state:string;model:string;author_name:string;error?:string;turn?:string|null;context:string;reply_to:number|null};
type Snapshot={conversation:Conversation;messages:Message[];accepted_turn?:string};
type ConversationCreation = {
 draft: ChatDraft;
 snapshot?: Snapshot;
 notify?: (finished: boolean, error?: string) => void;
};
// Moving the assistant into the director remounts the editor while its first send can still be in flight.
const pendingCreations = new Map<string, ConversationCreation>();
type ChatAction = 'send' | 'stop' | 'rename' | 'addCanvas' | 'other';
type PendingSend={cid:string;draftVersion?:string|null;body:{uid:string;model:string;text:string;expected_revision:number;price_revision:string|number;retry:number|null;context?:ChatContext;max_charge?:string}};
type Config={default_model?:string;models:Record<string,{label:string;provider:string;billing?:"token";canvas_tools?:boolean}>;pricing:{revision:number;items:{key:string;amount:number|null}[]};credits:{available:number;exact?:{available:string}}};
export type ChatContext={project:string;node:string;expected_revision:number;canvas_assistant?:boolean;director_node?:string;selected_node_ids?:string[];writeback?:boolean;script_ids?:string[];node_ids?:string[]};
export type ApplyOptions={automatic?:boolean;expectedRevision?:number;expectedText?:string;targetNode?:string;targetProject?:string;uid?:string};
type Props={
 dismissLayerRef?:RefObject<(() => boolean) | null>;
 onPose?:(reply:string)=>Promise<void>;allowedModels?:string[];draftSuggestion?:{id:string;text:string};workspace:number;userId:number;isAdmin?:boolean;configureLabel?:string;configureHref?:string;onConfigureModels?:(event:MouseEvent<HTMLButtonElement|HTMLAnchorElement>)=>void;compact?:boolean;director?:{revision:number;apply:ApplyDirectorPlan};headerActionsHost?:HTMLElement|null;references?:CanvasReferences;onConversationTitle?:(title:string)=>void;inline?:boolean;onActivityChange?:(active:boolean)=>void;onCanvasSend?:(revision:number)=>void;onCanvasRevision?:(firstRevision:number,lastRevision:number)=>Promise<void>;canvasRuns?:ReadonlyMap<number,Job>;project?:string;node?:string;nodeTitle?:string;getContext?:(mentions:readonly ChatReference[])=>Promise<ChatContext>;onApply?:(cid:string,message:Message,mode:'new'|'replace',options?:ApplyOptions)=>Promise<void>;onClose?:()=>void;openCanvas?:(event:MouseEvent<HTMLAnchorElement>)=>void;onRecharge?:()=>void};
function Markdown({text}:{text:string}){
 const html=useMemo(()=>DOMPurify.sanitize(marked.parse(text,{async:false,gfm:true,breaks:true}) as string,{ALLOWED_TAGS:['p','br','strong','em','del','ul','ol','li','blockquote','pre','code','h1','h2','h3','h4','hr','a','table','thead','tbody','tr','th','td'],ALLOWED_ATTR:['href','title'],ALLOW_DATA_ATTR:false,ALLOWED_URI_REGEXP:/^(?:https?:|mailto:)/i}),[text]);
 return <div className="fm-chat-prose" dangerouslySetInnerHTML={{__html:html}} onClick={e=>{const a=(e.target as HTMLElement).closest('a');if(a){e.preventDefault();if(/^https?:|^mailto:/i.test(a.href))window.open(a.href,'_blank','noopener,noreferrer')}}}/>;
}
const DRAFT_LIMIT=12000,DRAFT_WARN=10800;
const Credit=()=> <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1c1.7 7 4 9.3 11 11-7 1.7-9.3 4-11 11C10.3 16 8 13.7 1 12 8 10.3 10.3 8 12 1Z"/></svg>;

// A new conversation remounts the mention editor to isolate its native undo history.
function useConversationControl<T extends HTMLElement>() {
 const element = useRef<T | null>(null);
 const attach = useMemo(() => {
  let transferFocus = false;
  return (next: T | null) => {
   const previous = element.current;
   element.current = next;
   if (!next) {
    transferFocus = previous !== null && previous.ownerDocument.activeElement === previous;
    // Only restore a replacement mounted in this commit.
    if (transferFocus) queueMicrotask(() => { transferFocus = false; });
   } else {
    if (transferFocus && next.ownerDocument.activeElement === next.ownerDocument.body) next.focus({ preventScroll: true });
    transferFocus = false;
   }
  };
 }, []);
 return [element, attach] as const;
}

export function ChatWorkspace(props:Props){
 const {workspace,userId,compact,inline,project,node,director}=props;
 const stage=Boolean(director);
 const [narrow,setNarrow]=useState(false);
 const historyToggle=useRef<HTMLButtonElement>(null),historyClose=useRef<HTMLButtonElement>(null);
 const wasOverlayOpen=useRef(false);
 const historyOverlay=!!compact||narrow;
 useEffect(()=>{
  const query=matchMedia('(max-width: 760px)');
  const sync=()=>setNarrow(query.matches);
  sync();
  query.addEventListener('change',sync);
  return ()=>query.removeEventListener('change',sync);
 },[]);

 const scope=`fm-chat-${userId}-${workspace}-${project||'main'}-${node||''}`;
 const acceptConversation=useMemo(()=>chatFreshness(),[scope]);
 const [list,setList]=useState<Conversation[]>([]),[data,setData]=useState<Snapshot|null>(null),[cid,setCid]=useState(()=>sessionStorage.getItem(scope+'-active')||''),[config,setConfig]=useState<Config|null>(null),[selectedModel,setModel]=useState('deepseek-flash');
 const model=config?.models[selectedModel]?selectedModel:'';
 const draftKey=(id:string)=>scope+'-draft-'+id;
 const [chatDraft,setDraft]=useState(()=>readChatDraft(draftKey(cid)));
 const {text:draft,mentions}=chatDraft;
 const [pendingDraft,setPendingDraft]=useState<string|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[history,setHistory]=useState(false),[rename,setRename]=useState<string|null>(null),[notice,setNoticeState]=useState<{text:string;id:number}|null>(null),[deleted,setDeleted]=useState(''),[copied,setCopied]=useState<number|null>(null),[network,setNetwork]=useState(false),[newBelow,setNewBelow]=useState(false),[clipped,setClipped]=useState(0);
 const [action,setAction]=useState<ChatAction|null>(null);
 const busy=action!==null;
 const applyAttempt=useRef<{project:string;uid:string}|null>(null);
 const renameTrigger=useRef<HTMLButtonElement>(null), pickerTrigger=useRef<HTMLButtonElement|null>(null);
 const [picker,setPicker]=useState<Message|null>(null),[projects,setProjects]=useState<{id:string;title:string}[]>([]),[target,setTarget]=useState(''),[canvasName,setCanvasName]=useState('新画布');
 const [applied,setApplied]=useState<{id:string;message:number}|null>(null);
 // Each notice gets its own id, so repeating an action restarts its timer and entrance.
 const setNotice=(text:string)=>setNoticeState(current=>({text,id:(current?.id??0)+1}));
 const [listLoading,setListLoading]=useState(true),[listError,setListError]=useState('');
 const [writes,setWrites]=useState<Record<string,{cid:string;uid:string;expectedRevision?:number}>>(()=>{try{return JSON.parse(sessionStorage.getItem(scope+'-writes')||'{}')}catch{return {}}}),[applying,setApplying]=useState(false),[updatedMessage,setUpdatedMessage]=useState<number|null>(null);
 const writing=useRef<number|null>(null);
 const saveWrites=(fn:(current:Record<string,{cid:string;uid:string;expectedRevision?:number}>)=>Record<string,{cid:string;uid:string;expectedRevision?:number}>)=>setWrites(current=>{const next=fn(current);sessionStorage.setItem(scope+'-writes',JSON.stringify(next));return next});
 const forgetWrite=(id:number)=>saveWrites(current=>{const next={...current};delete next[id];return next});
 const deletedWasCurrent=useRef(false);
 const operationPending=useRef(false);
 const creatingConversation=useRef<ConversationCreation|null>(null);
 const [inheritedCreation,setInheritedCreation]=useState<ConversationCreation|null>(null);
 const initialHistory=useRef(true), cfgRef=useRef<Config|null>(null);
 const scroll=useRef<HTMLDivElement>(null),follow=useRef(true),alive=useRef(true),current=useRef(cid),pending=useRef<{signature:string;uid:string}|null>(null);
 const [input, attachPrompt] = useConversationControl<HTMLTextAreaElement>();
 const [, attachMentionButton] = useConversationControl<HTMLButtonElement>();
 const [pendingVersion,refreshPending]=useState(0);
 const pendingKey=(id:string)=>scope+'-pending-send-'+id;
 const readPending=(id:string)=>{
  try{const value=JSON.parse(sessionStorage.getItem(pendingKey(id))||'null') as PendingSend|null;return value?.cid===id&&value.body?.uid?value:null}catch{return null}
 };
 const waiting=useMemo(()=>cid?readPending(cid):null,[scope,cid,pendingVersion]);
 const savePending=(p:PendingSend,done=false)=>{
  if(done){
   if(readPending(p.cid)?.body.uid===p.body.uid)sessionStorage.removeItem(pendingKey(p.cid));
  }else sessionStorage.setItem(pendingKey(p.cid),JSON.stringify(p));
  refreshPending(v=>v+1);
 };
 const req=<T=any,>(path:string,body?:unknown,method?:string)=>chatRequest<T>(workspace,path,body,method);
 const loadList=async()=>{
  const started = acceptConversation.startList();
  try {
   const {conversations} = await req<{conversations:Conversation[]}>('/api/chats'+(project?'?project='+encodeURIComponent(project)+'&node='+encodeURIComponent(node||''):''));
   if (!alive.current) return;
   setList(items=>acceptConversation.reconcile(conversations,items,started));
   setListError('');
   if (initialHistory.current && compact && conversations.length && !pendingCreations.has(scope) &&
       sessionStorage.getItem(scope+'-active') === null && sessionStorage.getItem(draftKey('')) === null) {
    const id = conversations[0].id;
    current.current = id;
    setCid(id);
    setDraft(readChatDraft(draftKey(id)));
    sessionStorage.setItem(scope+'-active',id);
   }
   initialHistory.current = false;
  } catch(e) { if(alive.current)setListError((e as Error).message); throw e; }
  finally { if(alive.current)setListLoading(false); }
 };
 const loadConfig=async()=>{const c=await req<Config>('/api/chat/config');if(alive.current){
  if (props.allowedModels) c.models=Object.fromEntries(Object.entries(c.models).filter(([id])=>props.allowedModels!.includes(id)));
  const preferred=c.default_model && c.default_model in c.models ? c.default_model : Object.keys(c.models)[0] || "";
  cfgRef.current=c;setConfig(c);setModel(m=>m in c.models?m:preferred);
 }};
 const update=(s:Snapshot)=>{if(!alive.current||!acceptConversation(s.conversation))return;if(s.conversation.id===current.current)setData(s);setList(items=>[s.conversation,...items.filter(c=>c.id!==s.conversation.id)].sort((a,b)=>b.updated-a.updated));};
 useLayoutEffect(()=>{
  const creation = pendingCreations.get(scope);
  if (!creation || current.current !== (creation.snapshot?.conversation.id ?? '')) return;
  setInheritedCreation(creation);
  const notify = (finished: boolean, error?: string) => {
   if (creation.snapshot && sessionStorage.getItem(scope+'-active') === creation.snapshot.conversation.id) {
    const id = creation.snapshot.conversation.id;
    current.current = id;
    setCid(id);
    update(creation.snapshot);
    const saved = readChatDraft(draftKey(id));
    setDraft(previous => previous.version && previous.version === saved.version && previous.text === saved.text ? previous : saved);
    refreshPending(v => v + 1);
   }
   if (finished) {
    setInheritedCreation(null);
    if (error) setError(error);
   }
  };
  creation.notify = notify;
  if (creation.snapshot) notify(false);
  return () => { if (creation.notify === notify) delete creation.notify; };
 },[scope]);
 const detachInheritedCreation=()=>{
  if (!inheritedCreation) return;
  delete inheritedCreation.notify;
  setInheritedCreation(null);
 };
 const saveDraft=(next:ChatDraft,pasted=false)=>{
  if(creatingConversation.current)creatingConversation.current.draft=next;
  else if(!current.current&&next!==chatDraft){
   pendingCreations.delete(scope);
   detachInheritedCreation();
  }
  setDraft(next);storeChatDraft(draftKey(current.current),next);setPendingDraft(null);
  if(!pasted&&next.text.length<DRAFT_LIMIT)setClipped(0);
 };
 const updateDraft=(value:string,pasted=false,caret=value.length)=>saveDraft(editChatDraft(chatDraft,value,caret),pasted);
 const measurePaste=(e:ClipboardEvent<HTMLTextAreaElement>)=>{const field=e.currentTarget,text=e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');let room=DRAFT_LIMIT-field.value.length+field.selectionEnd-field.selectionStart;if(/[\uD800-\uDBFF]/.test(text[room-1]??''))room--;setClipped(room<text.length?[...text.slice(room)].length:0)};
 const applyPresetDraft=(value:string)=>{if(!draft.trim()||draft===value){updateDraft(value);input.current?.focus();return}setPendingDraft(value)};
 const confirmPendingDraft=()=>{if(pendingDraft===null)return;updateDraft(pendingDraft);input.current?.focus()};
 const lastSuggestion=useRef("");
 useEffect(()=>{const next=props.draftSuggestion;if(!next||lastSuggestion.current===next.id||listLoading)return;lastSuggestion.current=next.id;applyPresetDraft(next.text)},[props.draftSuggestion,listLoading]);
 const cancelPendingDraft=()=>{setPendingDraft(null);input.current?.focus()};
 const choose=(id:string)=>{setDraft(readChatDraft(draftKey(id)));setPendingDraft(null);setClipped(0);const found=list.find(c=>c.id===id);if(found&&config?.models[found.model])setModel(found.model);current.current=id;setCid(id);setData(null);setError('');setRename(null);setPicker(null);setHistory(false);pending.current=null;setLoading(!!id);follow.current=true;setNewBelow(false);sessionStorage.setItem(scope+'-active',id)};
 const switchConversation=(id:string)=>{
  if(creatingConversation.current)return;
  const creation = pendingCreations.get(scope);
  if(!id&&creation&&!creation.snapshot){
   pendingCreations.delete(scope);
   storeChatDraft(draftKey(''),{text:'',mentions:[]});
  } else if(id===current.current){
   setHistory(false);
   return;
  }
  detachInheritedCreation();
  choose(id);
 };
 useEffect(()=>{alive.current=true;setListLoading(true);setListError('');void Promise.all([loadConfig(),inline?loadList():loadList().catch(()=>{})]).catch(e=>setError(e.message)).finally(()=>setLoading(false));const timer=setInterval(()=>{void loadConfig().catch(()=>{});void loadList().catch(()=>{})},10000);return()=>{alive.current=false;clearInterval(timer)}},[workspace,project,node]);
 useEffect(()=>{if(input.current&&!inline){input.current.style.height='0px';input.current.style.height=Math.min(input.current.scrollHeight,180)+'px'}},[draft,cid,inline]);
 useEffect(()=>{
  if(!cid)return;let closed=false;const url='/api/chats/'+cid;
  void req<Snapshot>(url).then(s=>{if(!closed){update(s);setModel(m=>s.conversation.model in (cfgRef.current?.models||{})?s.conversation.model:m);setLoading(false)}}).catch(e=>{if(!closed){if(e.status===404)choose('');setError(e.message);setLoading(false)}});
  const events=new EventSource(url+'/events?workspace='+workspace);
  events.onmessage=e=>{if(closed)return;setNetwork(false);const next=JSON.parse(e.data) as Snapshot;update(next);setLoading(false)};
  events.onerror=()=>{if(!closed)setNetwork(true)};
  events.addEventListener('unavailable',()=>{events.close();if(!closed){setError('这段对话已删除或你已无权访问');setData(null);setLoading(false)}});
  return()=>{closed=true;events.close()};
 },[cid,workspace]);
 useEffect(()=>{if(follow.current&&scroll.current){scroll.current.scrollTop=scroll.current.scrollHeight;setNewBelow(false)}else if(data?.conversation.active_turn)setNewBelow(true)},[data?.messages]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNoticeState(null),noticeDuration);return()=>clearTimeout(t)},[notice]);
 useEffect(()=>{
  if(!data||!props.onApply||writing.current!==null)return;
  const message=data.messages.find(m=>m.role==='assistant'&&m.state!=='running'&&writes[m.id]?.cid===data.conversation.id);
  if(!message)return;
  if(message.state!=='complete'){forgetWrite(message.id);return}
  const source=data.messages.find(m=>m.id===message.reply_to);let context:any={};try{context=JSON.parse(source?.context||'{}')}catch{}
  if(!context.writeback||context.project!==project||context.node!==node||typeof context.text!=='string'){forgetWrite(message.id);return}
  writing.current=message.id;setApplying(true);
  void props.onApply(data.conversation.id,message,'replace',{automatic:true,expectedRevision:writes[message.id].expectedRevision,expectedText:context.text,targetNode:context.node,targetProject:context.project,uid:writes[message.id].uid})
   .then(()=>{if(alive.current){setUpdatedMessage(message.id);setNotice('已更新节点文字，可撤销')}})
   .catch(e=>{if(alive.current)setError((e as Error).message)})
   .finally(()=>{forgetWrite(message.id);writing.current=null;if(alive.current)setApplying(false)});
 },[data,writes,project,node]);
 const canvasUpdates = useMemo(() => new Map(data?.messages.filter(m => m.role === 'assistant').map(m => [
   m.id, canvasActions(m.context).filter(a => a.project === project),
 ]) || []), [data?.messages, project]);
 const [firstEditedRevision, editedRevision] = useMemo(() => {
  let first = 0, latest = 0;
  // Use consecutive receipts from a single reply. Separate replies may have other edits between them.
  for (const actions of canvasUpdates.values()) {
   let start = 0, end = 0;
   for (const action of actions) {
    if (!action.nodes) continue;
    if (!start || action.revision !== end + 1) start = action.revision;
    end = action.revision;
   }
   if (end > latest) {
    first = start;
    latest = end;
   }
  }
  return [first, latest];
 }, [canvasUpdates]);
 const receiveRevision = useRef(props.onCanvasRevision);
 receiveRevision.current = props.onCanvasRevision;
 useEffect(() => {
  if (editedRevision) void receiveRevision.current?.(firstEditedRevision, editedRevision).catch(e => { if(alive.current) setError(e.message); });
 }, [firstEditedRevision, editedRevision, project]);
 const directorReplies = useMemo(() => {
  const replies = new Map<number, { basis: string; response: NonNullable<ReturnType<typeof readDirectorPlan>> }>();
  if (!stage || !data) return replies;
  const sources = new Map(data.messages.filter(m => m.role === 'user').map(m => [m.id, m]));
  for (const message of data.messages) {
   if (message.role !== 'assistant' || message.state !== 'complete' || message.reply_to === null) continue;
   const source = JSON.parse(sources.get(message.reply_to)?.context || '{}');
   const basis = source.director_stage?.basis;
   if (source.project !== project || source.director_stage?.node !== node || typeof basis !== 'string') continue;
   const response = readDirectorPlan(message.content);
   if (response) replies.set(message.id, { basis, response });
  }
  return replies;
 }, [data?.messages, project, node, stage]);
 const running=!!data?.conversation.active_turn;
 const activeWork=busy||!!inheritedCreation||running||applying||Object.keys(writes).length>0;
 useEffect(()=>{props.onConversationTitle?.(data?.conversation.title || "")},[data?.conversation.title,props.onConversationTitle]);
 const activityCallback=useRef(props.onActivityChange);activityCallback.current=props.onActivityChange;
 useEffect(()=>{activityCallback.current?.(activeWork)},[activeWork]);
 const native=config?.models[model]?.billing==="token";
 const balance=config?.credits.exact?.available;
 const revision=data?.conversation.revision;
 const latest=data?.messages.at(-1);
 const retryId=latest && ['failed','stopped','interrupted'].includes(latest.state)?latest.id:undefined;
 const refs=props.references;
 const nodeIds=useMemo(()=>new Set(refs?.nodes.map(n=>n.id)),[refs?.nodes]);
 const missingNode=(m:ChatReference)=>!!refs&&m.kind==='node'&&!nodeIds.has(m.id);
 const missingLabels=[...new Set(mentions.filter(missingNode).map(m=>m.label))];
 const contextMentions=mentions.filter(m=>!missingNode(m));
 const quoteKey=JSON.stringify([workspace,model,cid,revision,project,node,config?.pricing.revision,balance,director?.revision,
  refs?.script?.id,refs?.selected.map(n=>n.id),contextMentions.map(m=>[m.kind,m.id])]);
 const quoteFor=async(text:string,retry?:number)=>req<ChatQuote>('/api/chat/quote',{cid:cid||null,model,text,retry,context:await props.getContext?.(retry?[]:contextMentions)});
 const offered=useChatQuote(native&&!waiting&&!running&&draft.trim()?JSON.stringify([quoteKey,draft]):null,()=>quoteFor(draft));
 const retryOffer=useChatQuote(native&&!waiting&&!running&&retryId?JSON.stringify([quoteKey,retryId]):null,()=>quoteFor('',retryId));
 const fixedPrice=config?.pricing.items.find(p=>p.key===model+'|reply')?.amount;
 const price=native?offered.quote?.max_charge:fixedPrice;
 const funds=(p:string|number|null|undefined)=>!!config&&quoteFunded(balance,config.credits.available,p);
 const creditNotice=model&&config&&!running&&(native
  ? (offered.error||retryOffer.error)&&<p className="fm-chat-balance" role="status">{offered.error||retryOffer.error}<button type="button" onClick={()=>{offered.refresh();retryOffer.refresh()}}>重新报价</button>{props.onRecharge&&<button type="button" onClick={props.onRecharge}>去充值</button>}</p>
  : price==null?<p className="fm-chat-balance" role="status">当前对话模型尚未定价</p>
  : !funds(price)&&<p className="fm-chat-balance" role="status">当前空间积分不足{props.onRecharge&&<button type="button" onClick={props.onRecharge}>去充值</button>}</p>);
 const ready=!!model&&!waiting&&!busy&&!inheritedCreation&&!applying&&!running&&!loading&&(!cid||!!data);
 const canSend=ready&&funds(price);
 const canRetry=ready&&funds(native?retryOffer.quote?.max_charge:fixedPrice);
 const showBills=!refs;
 const [billing,setBilling]=useState<{cid:string;bills:TurnBill[];error?:string}>();
 const [billVersion,refreshBills]=useState(0);
 useEffect(()=>{
  if(!showBills||!cid||!revision)return;
  let current=true;
  void req<{bills:TurnBill[]}>('/api/chats/'+cid+'/bills').then(r=>{if(current)setBilling({cid,bills:r.bills})},
   ()=>{if(current)setBilling({cid,bills:[],error:'账单载入失败'})});
  return ()=>{current=false};
 },[cid,workspace,revision,billVersion,showBills]);
 const activeBilling=showBills&&billing?.cid===cid?billing:undefined;
 const bills=activeBilling?.bills??[];
 const billError=activeBilling?.error&&<button type="button" onClick={()=>refreshBills(v=>v+1)}>账单载入失败，重试</button>;
 const priceLabel=native?'本次最高扣费':'每条完整回复';
 const priceHint=price==null?(native?(offered.error?'报价不可用':draft.trim()?'报价中':'按 Token 计费'):'未定价'):undefined;
 const cost=<span className="fm-chat-cost fm-number" title={price!=null?`${priceLabel} ${price} 积分，可用 ${config?.credits.available}`:priceHint} aria-label={price!=null?`${priceLabel} ${price} 积分`:priceHint}>{priceHint??<><Credit/>{native?'最高 ':''}{price}</>}</span>;
 const noModels=hasAvailableChatModels(config)===false;
 const canConfigure=props.isAdmin??Boolean(props.onConfigureModels||props.configureHref);
 const configureLabel=props.configureLabel||'前往配置对话模型';
 const resolvedConfigureHref=props.configureHref||(props.onConfigureModels?undefined:chatSettingsHref(workspace));
 const renderConfigureAction=(primary:boolean)=>resolvedConfigureHref?(
  <a className={primary?'fm-chat-primary':'fm-chat-no-model-link'} href={resolvedConfigureHref} onClick={props.onConfigureModels}>{configureLabel}</a>
 ):(
  <button type="button" className={primary?'fm-chat-primary':undefined} onClick={props.onConfigureModels}>{configureLabel}</button>
 );
 const noModelBanner=noModels&&(
  <div className="fm-chat-notice fm-chat-no-model" role="status">
   <span>{canConfigure?'当前空间暂无可用对话模型':'当前空间暂无可用对话模型，请联系管理员开通'}</span>
   {canConfigure&&renderConfigureAction(false)}
  </div>
 );
 const safely=async(fn:()=>Promise<unknown>, action:ChatAction="other")=>{
  if(operationPending.current)return;
  operationPending.current=true;setError('');setAction(action);
  try{await fn()}catch(e){if(alive.current)setError((e as Error).message)}
  finally{operationPending.current=false;if(alive.current)setAction(null)}
 };
 const transmit=async(p:PendingSend,replay=false)=>{
  const {cid:sentId,body}=p;
  if (body.context?.canvas_assistant && body.context.project === project) {
    props.onCanvasSend?.(body.context.expected_revision);
  }
  let result:Snapshot;
  try{result=await req<Snapshot>('/api/chats/'+sentId+'/messages',body)}
  catch(e){
   if(e instanceof ApiError&&e.status>=400&&e.status<500){
    savePending(p,true);
    if(e.status===409){
     offered.refresh();retryOffer.refresh();update(await req('/api/chats/'+sentId));await loadConfig();
    }
   }
   throw e;
  }
  savePending(p,true);
  if(body.context?.writeback&&props.onApply){
   const reply=result.accepted_turn && result.messages.find(m=>m.role==='assistant' && m.turn===result.accepted_turn);
   if(reply)saveWrites(current=>({...current,[reply.id]:{cid:result.conversation.id,uid:current[reply.id]?.uid||crypto.randomUUID(),expectedRevision:replay?body.context?.expected_revision:undefined}}));
  }
  update(result);
  if(!body.retry){
    const key=draftKey(sentId);
    const saved=readChatDraft(key);
    // Old receipts have no draft identity. Only reconcile an unedited,
    // plain-text draft when the old request has no ambiguous references.
    const matches=p.draftVersion===undefined
      ? !saved.version&&!saved.mentions.length&&!body.context?.node_ids?.length&&!body.context?.script_ids?.length
      : p.draftVersion===(saved.version??null);
    if(matches&&saved.text===body.text){
      const empty={text:'',mentions:[]};
      storeChatDraft(key,empty);
      if(alive.current&&current.current===sentId)setDraft(empty);
    }
  }
  pending.current=null;follow.current=true;await loadConfig();
  return result;
 };
 const confirmSend=waiting&&!busy&&!inheritedCreation&&<button className="fm-chat-primary" type="button" onClick={()=>void safely(()=>transmit(waiting,true))}>确认上次发送</button>;
 const send=async(retry?:number)=>safely(async()=>{
  const quote=retry?retryOffer.quote:offered.quote;
  if(waiting||!model||(!retry&&!draft.trim())||(native&&!quote))return;
  setPendingDraft(null);
  const draftVersion=chatDraft.version??null;
  const getContext = () => props.getContext?.(retry ? [] : contextMentions);
  const sendMessage = (active: Snapshot, context: ChatContext | undefined) => {
   const signature=JSON.stringify([active.conversation.id,model,draft,draftVersion,retry]);
   if(pending.current?.signature!==signature)pending.current={signature,uid:crypto.randomUUID()};
   const request={cid:active.conversation.id,draftVersion,body:{uid:pending.current.uid,model,text:retry?'':draft,expected_revision:active.conversation.revision,price_revision:config!.pricing.revision,...quote,retry:retry||null,context}};
   savePending(request);
   return transmit(request);
  };
  if (data) return sendMessage(data, await getContext());
  const creation: ConversationCreation = { draft: chatDraft };
  creatingConversation.current = creation;
  pendingCreations.set(scope, creation);
  let error: string | undefined;
  try {
   const context = await getContext();
   const active = await req<Snapshot>('/api/chats', {model, context});
   creation.snapshot = active;
   const id = active.conversation.id;
   // History can expose the new ID before this editor receives the create response.
   if (sessionStorage.getItem(draftKey(id)) === null) storeChatDraft(draftKey(id), creation.draft);
   const ownsDraft = pendingCreations.get(scope) === creation;
   if (ownsDraft) storeChatDraft(draftKey(''), {text:'', mentions:[]});
   if (ownsDraft && !sessionStorage.getItem(scope+'-active')) {
    sessionStorage.setItem(scope+'-active', id);
    if (alive.current) {
     current.current = id;
     setCid(id);
     setData(active);
    }
    creation.notify?.(false);
   }
   creatingConversation.current = null;
   creation.snapshot = await sendMessage(active, context);
  } catch (e) {
   error = (e as Error).message;
   throw e;
  } finally {
   creatingConversation.current = null;
   if (pendingCreations.get(scope) === creation) pendingCreations.delete(scope);
   creation.notify?.(true, error);
  }
 },'send');
 const stop=()=>safely(async()=>{update(await req('/api/chats/'+cid+'/stop',{}));await loadConfig()},'stop');
 const removeConversation=async(item:Conversation)=>{const r=await req<{conversation:Pick<Conversation,'id'|'revision'>}>('/api/chats/'+item.id,undefined,'DELETE');acceptConversation.remove(r.conversation);deletedWasCurrent.current=item.id===current.current;setDeleted(item.id);setList(items=>items.filter(c=>c.id!==item.id));if(deletedWasCurrent.current)choose('');setHistory(false)};
 const remove=()=>safely(async()=>{if(data)await removeConversation(data.conversation)});
 const restore=()=>safely(async()=>{const r=await req<Snapshot>('/api/chats/'+deleted+'/restore',{});if(deletedWasCurrent.current&&!current.current)choose(deleted);update(r);setDeleted('');await loadList()});
 const copy=async(m:Message)=>{try{await navigator.clipboard.writeText(m.content);setCopied(m.id);setTimeout(()=>setCopied(null),2000)}catch{setError('复制失败，请选择文字手动复制')}};
 const closeRename=()=>{
  setRename(null);
  requestAnimationFrame(()=>renameTrigger.current?.focus({preventScroll:true}));
 };
 const closePicker=()=>{
  setPicker(null);
  requestAnimationFrame(()=>pickerTrigger.current?.focus({preventScroll:true}));
 };
 useEffect(()=>{
  if(!picker)return;
  let live=true;
  setProjects([]);
  void req<{projects:{id:string;title:string}[]}>('/api/canvases').then(({projects})=>{
   if(live)setProjects(current=>[...current.filter(p=>!projects.some(row=>row.id===p.id)),...projects]);
  }).catch(e=>{if(live)setError(e.message)});
  return ()=>{live=false};
 },[picker,workspace]);
 const adopt=(m:Message,mode:'new'|'replace',button:HTMLButtonElement)=>{
  if(!props.onApply){
   applyAttempt.current=null;
   pickerTrigger.current=button;
   setTarget('');setPicker(m);setError('');
   return;
  }
  const apply=props.onApply;
  return safely(async()=>{
   const source=data?.messages.find(item=>item.id===m.reply_to);
   let context:any={};try{context=JSON.parse(source?.context||'{}')}catch{}
   await apply(cid,m,mode,{expectedText:typeof context.text==='string'?context.text:undefined,targetNode:typeof context.node==='string'&&context.node?context.node:undefined,targetProject:typeof context.project==='string'&&context.project?context.project:undefined});
   setNotice(mode==='new'?'已新建文本节点':'已替换节点文字');
  });
 };
 const confirmCanvas=()=>safely(async()=>{
  if(!picker)return;
  const p=target?await req('/api/canvases/'+target):await req('/api/canvases',{title:canvasName.trim()||'新画布'});
  if(!target&&current.current===cid){
   setProjects(list=>[p,...list.filter(existing=>existing.id!==p.id)]);
   setTarget(p.id);
  }
  const previous=applyAttempt.current;
  const uid=previous&&previous.project===p.id?previous.uid:crypto.randomUUID();
  applyAttempt.current={project:p.id,uid};
  const result=await req('/api/chats/'+cid+'/apply',{uid,message:picker.id,project:p.id,expected_revision:p.revision,mode:'new'});
  if(current.current!==cid)return;
  setApplied({id:result.id,message:picker.id});closePicker();setNotice('已放入画布');
 },'addCanvas');
 const inlineFailure=latest&&['failed','stopped','interrupted'].includes(latest.state)?latest.error||(latest.state==='stopped'?'已停止，积分已退回':'生成中断，积分已退回'):'';
 // Cues stay mounted while they fade out (app/presence.ts) and arrive again when they come back, even with the same text.
 // Their keys are prefixed because they share one parent. A dismissed cue hands keyboard focus back to the composer.
 const latestCue=usePresence(newBelow),noticeCue=usePresence(notice),deletedCue=usePresence(deleted),networkCue=usePresence(network),errorCue=usePresence(inline?error||inlineFailure:error);
 const refocus=(e:MouseEvent<HTMLElement>)=>{if(e.currentTarget.matches(':focus-visible'))input.current?.focus({preventScroll:true})};
 const sending = action==='send'||!!inheritedCreation;
 const stopping = action==='stop';
 const sendIcon = sending ? <LoaderCircle className="fm-spin" size={18}/> : <ArrowUp className="fm-state-change" size={21}/>;
 const stopIcon = stopping ? <LoaderCircle className="fm-spin" size={18}/> : <Square className="fm-state-change" size={15} fill="currentColor"/>;
 const draftLimit=draft.length>=DRAFT_WARN&&<p className="fm-chat-balance fm-chat-limit fm-number">{draft.length}/{DRAFT_LIMIT} 字{clipped>0&&<span role="alert">，已达上限，粘贴内容末尾 {clipped} 字未保留</span>}</p>;
 const draftConfirmBanner=pendingDraft!==null&&(
  <div
   className="fm-chat-notice fm-chat-draft-confirm"
   role="status"
   onKeyDown={e=>{if(e.key==='Escape'){cancelPendingDraft();e.stopPropagation()}}}
   style={{flexWrap:'wrap',gap:'8px 12px',padding:'8px 12px',borderRadius:10,background:'var(--chat-surface)',border:'1px solid var(--chat-line)',color:'var(--chat-text)',margin:inline?'0 6px 8px':'0 0 10px'}}
  >
   <span style={{flex:'1 1 200px',minWidth:0,overflowWrap:'anywhere'}}>当前输入框已有草稿，是否替换为「{pendingDraft}」？</span>
   <span style={{display:'inline-flex',alignItems:'center',gap:8,flexShrink:0}}>
    <button type="button" className="fm-chat-primary" disabled={inline&&(busy||running)} style={{textDecoration:'none',padding:'4px 10px',borderRadius:6}} onClick={confirmPendingDraft}>替换当前草稿</button>
    <button type="button" style={{textDecoration:'none',padding:'4px 8px',color:'var(--chat-muted)'}} onClick={cancelPendingDraft}>取消</button>
   </span>
  </div>
 );
 useLayoutEffect(()=>{
  const open=historyOverlay&&history;
  if(open) historyClose.current?.focus({preventScroll:true});
  else if(wasOverlayOpen.current&&historyOverlay) historyToggle.current?.focus({preventScroll:true});
  wasOverlayOpen.current=open;
 },[history,historyOverlay]);
 function dismissLayer() {
  if(history&&historyOverlay)setHistory(false);
  else if(picker){if(action!=='addCanvas')closePicker()}
  else if(rename!==null){if(action!=='rename')closeRename()}
  else if(pendingDraft!==null)cancelPendingDraft();
  else if(history)setHistory(false);
  else return false;
  return true;
 }
 useImperativeHandle(props.dismissLayerRef,()=>dismissLayer);
 if(inline)return <div className="fm-chat fm-chat-node" onKeyDown={e=>{if(e.key==='Escape'&&pendingDraft!==null){cancelPendingDraft();e.stopPropagation()}}}>
  <form className="fm-text-form" onSubmit={e=>{e.preventDefault();if(canSend)void send()}}>
   {noModelBanner||(model&&<div className="fm-text-presets">{[['补充镜头','保留原意，补充画面主体、动作、镜头运动和环境细节，只输出可直接使用的镜头提示词。'],['改写图生视频','基于当前文字改写为图生视频提示词，重点描述动作、镜头和画面变化，不虚构参考图片中未提供的事实。只输出提示词。']].map(([label,text])=><button type="button" key={label} disabled={busy||running} onClick={()=>applyPresetDraft(text)}>{label}</button>)}</div>)}
   {draftConfirmBanner}
   <textarea ref={input} className="composer-prompt" aria-label="文本生成要求" placeholder={model?'描述你想生成的文字，或说明修改要求':'暂无可用模型'} value={draft} maxLength={DRAFT_LIMIT} rows={3} onChange={e=>updateDraft(e.target.value,(e.nativeEvent as InputEvent).inputType==='insertFromPaste')} onPaste={measurePaste} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(canSend&&draft.trim())void send()}}}/>
   {errorCue.shown&&<div key={"error"+errorCue.version+errorCue.shown} className="fm-chat-error" role="alert" data-leaving={errorCue.leaving||undefined}><span>{errorCue.shown}</span>{error&&<button type="button" className="fm-chat-icon" aria-label="关闭错误提示" onClick={e=>{refocus(e);setError('')}}><X size={14}/></button>}</div>}
   {network&&<p className="fm-text-state" role="status">正在重新连接</p>}
   <div className="composer-bottom fm-text-bottom">
    {model&&config&&<><ModelSelect models={config.models} value={model} disabled={busy||applying||running} onChange={setModel}/>
    {cost}</>}
    {(running||applying)&&<span className="fm-text-state" role="status">{applying?'正在写入':'生成中'}</span>}
    {running?<button type="button" className="fm-chat-send" aria-label="停止生成" aria-busy={stopping} onClick={()=>void stop()} disabled={busy}>{stopIcon}</button>:model&&<button type="submit" className="fm-chat-send" aria-label="生成文本" aria-busy={sending} disabled={!canSend||!draft.trim()}>{sendIcon}</button>}
   </div>
   {draftLimit}
   {confirmSend}{!waiting&&creditNotice}
   {billError}{bills.filter(b=>b.user_message===latest?.reply_to).map(b=><ChatBill key={b.turn} bill={b}/>)}
  </form>
 </div>;
 const field:ChatTextField={
  ref:attachPrompt,
  'aria-label':'发送消息',value:draft,maxLength:DRAFT_LIMIT,rows:2,onPaste:measurePaste,
  placeholder:noModels?'暂无可用模型':refs?(stage?'描述场景、走位和运镜，@ 引用剧本或节点…':'输入消息，@ 引用剧本或节点…'):compact?'说说你的修改想法…':'发送消息…',
  onChange:e=>updateDraft(e.currentTarget.value,(e.nativeEvent as InputEvent).inputType==='insertFromPaste',e.currentTarget.selectionStart),
  onKeyDown:e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(canSend&&draft.trim())void send()}},
 };
 const headerTitle=compact?props.nodeTitle||'AI 写作':data?.conversation.title||'新对话';
 const historyButton=<button type="button" className="fm-chat-icon fm-chat-history-toggle" ref={historyToggle} aria-expanded={history} aria-label="对话历史" title="对话历史" onClick={()=>setHistory(!history)}><PanelLeft size={18}/></button>;
 const newChatButton=compact&&<button type="button" className="fm-chat-icon" aria-label="新对话" title="新对话" disabled={!!creatingConversation.current} onClick={()=>switchConversation('')}><Plus size={18}/></button>;
 const chatHeader=(<header className="fm-chat-header">{historyButton}
    {rename!==null?<form className="fm-chat-rename" onSubmit={e=>{
      e.preventDefault();
      if(!data||!rename.trim())return;
      void safely(async()=>{
       update(await req('/api/chats/'+cid,{title:rename,expected_revision:data.conversation.revision},'PATCH'));
       if(current.current===cid)closeRename();
      },'rename');
    }}>
      <input autoFocus maxLength={80} aria-label="对话名称" value={rename} readOnly={action==='rename'} onChange={e=>setRename(e.target.value)}/>
      <button className="fm-chat-icon" type="submit" disabled={busy||!rename.trim()} aria-busy={action==='rename'} aria-label="保存名称">{action==='rename'?<LoaderCircle className="fm-spin" size={16}/>:<Check size={16}/>}</button>
      <button className="fm-chat-icon" type="button" disabled={action==='rename'} onClick={closeRename} aria-label="取消改名"><X size={16}/></button>
    </form>:<h1 title={headerTitle}>{headerTitle}</h1>}
    <div className="fm-chat-header-actions">{data&&!compact&&rename===null&&<button type="button" className="fm-chat-icon" ref={renameTrigger} aria-label="重命名对话" disabled={busy} onClick={()=>setRename(data.conversation.title)}><Pencil size={16}/></button>}{data?.conversation.can_delete&&<button type="button" className="fm-chat-icon" aria-label="删除对话" disabled={running||busy} onClick={()=>void remove()}><Trash2 size={16}/></button>}{newChatButton}{props.onClose&&<button type="button" className="fm-chat-icon" aria-label="关闭 AI 写作" onClick={props.onClose}><X size={18}/></button>}</div>
   </header>);
 return <div onKeyDown={e=>{
  if(e.key!=='Escape'||e.nativeEvent.isComposing||e.defaultPrevented)return;
  if(!dismissLayer())return;
  e.preventDefault();e.stopPropagation();
 }} data-history-overlay={historyOverlay||undefined} className={'fm-chat '+(compact?'fm-chat-compact ':'')+(history?'fm-chat-history-open':'')}>
  <aside className="fm-chat-history" aria-label="对话历史" inert={historyOverlay&&!history}>
   <div className="fm-chat-history-top"><h2>对话</h2><button type="button" className="fm-chat-icon" aria-label="关闭对话历史" ref={historyClose} onClick={()=>setHistory(false)}><X size={18}/></button></div>
   <button type="button" className="fm-chat-new" disabled={!!creatingConversation.current} onClick={()=>switchConversation('')}><Plus size={18}/>新对话</button>
   <ConversationList items={list} loading={listLoading} loadError={listError} selected={cid} busy={!!creatingConversation.current} onChoose={switchConversation} onRefresh={loadList} onDelete={removeConversation} onRename={async(item,title)=>{update(await req<Snapshot>('/api/chats/'+item.id,{title,expected_revision:item.revision},'PATCH'))}}/>
  </aside>
  {historyOverlay&&<button type="button" className="fm-chat-history-backdrop" aria-hidden="true" tabIndex={-1} onClick={()=>setHistory(false)}/>}
  <section className="fm-chat-main" aria-label="AI 对话" inert={historyOverlay&&history}>
   {props.headerActionsHost===undefined?chatHeader:props.headerActionsHost&&createPortal(<>{historyButton}{newChatButton}</>,props.headerActionsHost)}
   <div className="fm-chat-scroll" ref={scroll} onScroll={()=>{const e=scroll.current!;follow.current=e.scrollHeight-e.scrollTop-e.clientHeight<80;if(follow.current)setNewBelow(false)}}>
    <div className="fm-chat-messages">
     {(loading||(!config&&!error))&&!data?<p className="fm-chat-empty-note" role="status">正在载入对话…</p>:!data?.messages.length?(noModels?<div className="fm-chat-empty fm-chat-empty-unavailable" role="status"><MessageSquare size={28} strokeWidth={1.5}/><h2>暂无可用对话模型</h2><p>{canConfigure?'当前空间暂无可用对话模型，请前往设置完成配置或开通模型权限。':'当前空间暂无可用对话模型，请联系管理员开通。'}</p>{canConfigure&&<div className="fm-chat-empty-actions">{renderConfigureAction(true)}</div>}</div>:<div className="fm-chat-empty"><MessageSquare size={28} strokeWidth={1.5}/><h2>{stage?'设计走位与运镜':props.onCanvasRevision?'想在画布上做些什么？':compact?'想怎样修改这段文字？':'从一个想法开始'}</h2><p>{stage?'描述场景或路线，采用方案后会打开动态预演。':props.onCanvasRevision?'可以调整节点和连线、修改镜头，或生成视频。':compact?'回复完成后更新节点文字，可撤销。':'构思故事、打磨文案，或整理下一支视频的提示词。'}</p><div className="fm-chat-starters">{(stage?['让主角沿折线路线走到画面右侧','设计一个 4 秒的环绕镜头']:props.onCanvasRevision?['帮我整理画布布局','用当前镜头生成视频']:compact?['润色这段文字','改写成视频提示词']:['帮我构思一段视频脚本','把灵感整理成拍摄提纲']).map(s=><button type="button" key={s} onClick={()=>applyPresetDraft(s)}>{s}<ArrowUp size={14}/></button>)}</div></div>):data.messages.map((m,index)=>{
     const route=directorReplies.get(m.id);
     const body=route?.response.summary ?? m.content;
     return <article key={m.id} className={'fm-chat-message '+m.role}>
      {m.role==='user'?<><div className="fm-chat-author">{m.author_name||'你'}</div><div className="fm-chat-bubble">{m.content}</div>{stage?<small className="fm-chat-context-tag"><FileText size={13}/>含预演场景</small>:JSON.parse(m.context||'{}').node&&<small className="fm-chat-context-tag"><FileText size={13}/>含节点文字</small>}</>:<><div className="fm-chat-author">{config?.models[m.model]?.label||({'deepseek-flash':'DeepSeek Flash','gpt-4.1':'GPT-4.1'}[m.model]||m.model)}</div>{body?<Markdown text={body}/>:route?.response.plan?<p>已生成动态预演方案</p>:m.state==='running'?<p className="fm-chat-wait fm-state-change" role="status"><LoaderCircle size={15} className="fm-chat-spinner"/>正在回复</p>:null}{m.state!=='running'&&m.state!=='complete'&&<p className="fm-chat-incomplete fm-state-change">{m.error||(m.state==='stopped'?'已停止，积分已退回':'回复中断，积分已退回')}</p>}
       {props.onCanvasRevision && canvasUpdates.get(m.id)?.map(a => a.video
         ? <CanvasVideoAction key={a.video.node} action={a} workspace={workspace} userId={userId} runs={props.canvasRuns}
             onRetry={async uid => {
               const result = await req<Snapshot & { canvas_revision: number }>(
                 '/api/chats/' + data.conversation.id + '/video-retry', { uid, message: m.id, call: a.call, node: a.video!.node },
               );
               update(result);
               return result.canvas_revision;
             }} />
         : <small className="fm-chat-written" key={a.call}><Check size={14}/>已更新画布</small>)}
       <div className="fm-chat-message-actions">{m.content&&<button type="button" aria-label="复制回答" title={copied===m.id?'已复制':'复制回答'} onClick={()=>void copy(m)}>{copied===m.id?<Check className="fm-state-change" size={16}/>:<Copy className="fm-state-change" size={16}/>}</button>}{m.state==='complete'&&<>{director && route && (route.response.plan
         ? <button type="button" disabled={busy||running} onClick={()=>void safely(()=>director.apply(route.response.plan!,route.basis))}>应用到动态预演</button>
         : <small>方案格式无效，可以请助手重新生成</small>)}{props.onPose && m.content && <button type="button" disabled={busy} onClick={()=>void safely(()=>props.onPose!(m.content))}>将动作应用到导演台</button>}{updatedMessage===m.id&&<span className="fm-chat-written fm-state-change"><Check size={14}/>已更新文字</span>}{props.onApply&&(()=>{const src=data.messages.find(item=>item.id===m.reply_to);let ctx:any={};try{ctx=JSON.parse(src?.context||'{}')}catch{}return Boolean(ctx.node&&typeof ctx.text==='string'&&(!project||!ctx.project||ctx.project===project))?<button type="button" disabled={busy||applying} onClick={e=>void adopt(m,'replace',e.currentTarget)}>替换文字</button>:null})()}{!stage&&<button type="button" disabled={busy} onClick={e=>void adopt(m,'new',e.currentTarget)}><Plus size={14}/>{compact?'新建文本节点':'放入画布'}</button>}{applied?.message===m.id&&<a href={'/canvas/'+applied.id+'?workspace='+workspace} onClick={props.openCanvas}>打开画布<ExternalLink size={13}/></a>}</>}{index===data.messages.length-1&&['failed','stopped','interrupted'].includes(m.state)&&<button type="button" disabled={!canRetry} onClick={()=>void send(m.id)}><RotateCcw size={14}/>重试{native&&retryOffer.quote&&` · 最高 ${retryOffer.quote.max_charge} 积分`}</button>}</div>{bills.filter(b=>b.message===m.id||(b.superseded&&b.user_message===m.reply_to)).map(b=><ChatBill key={b.turn} bill={b}/>)}</>}
     </article>})}{billError}
    </div>
   </div>
   {latestCue.shown&&<button key={"latest"+latestCue.version} type="button" className="fm-chat-latest fm-chat-icon" aria-label="查看最新回复" data-leaving={latestCue.leaving||undefined} aria-hidden={latestCue.leaving||undefined} tabIndex={latestCue.leaving?-1:undefined} onClick={e=>{follow.current=true;scroll.current?.scrollTo({top:scroll.current.scrollHeight,behavior:scrollMotion()});setNewBelow(false);refocus(e)}}><ArrowDown size={18}/></button>}
   <div className="fm-chat-compose-area">
    {picker&&<section className="fm-chat-canvas-picker fm-reveal" aria-label="放入画布">
     <header><strong>放入画布</strong><button type="button" className="fm-chat-icon" aria-label="取消放入画布" disabled={action==='addCanvas'} onClick={closePicker}><X size={16}/></button></header>
     <select autoFocus disabled={action==='addCanvas'} aria-label="选择画布" value={target} onChange={e=>setTarget(e.target.value)}>
      <option value="">新建画布</option>{projects.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
     </select>
     {!target&&<input readOnly={action==='addCanvas'} aria-label="画布名称" value={canvasName} maxLength={80} onChange={e=>setCanvasName(e.target.value)}/>}
     <button type="button" className="fm-chat-primary" disabled={busy} aria-busy={action==='addCanvas'} onClick={()=>void confirmCanvas()}>{action==='addCanvas'?'正在添加…':'添加文本节点'}</button>
    </section>}
    {deletedCue.shown&&<div key={"deleted"+deletedCue.version} className="fm-chat-notice" role="status" data-leaving={deletedCue.leaving||undefined}>对话已删除<button type="button" disabled={busy||deletedCue.leaving} onClick={e=>{refocus(e);void restore()}}>撤销</button><button type="button" className="fm-chat-icon" aria-label="关闭删除提示" disabled={deletedCue.leaving} onClick={e=>{refocus(e);setDeleted('')}}><X size={14}/></button></div>}
    {noticeCue.shown&&<div key={"notice"+noticeCue.shown.id} className="fm-chat-notice" role="status" data-leaving={noticeCue.leaving||undefined}>{noticeCue.shown.text}</div>}
    {!!data?.messages.length&&noModelBanner}
    {networkCue.shown&&<div key={"network"+networkCue.version} className="fm-chat-notice" role="status" data-leaving={networkCue.leaving||undefined}>正在重新连接，回复会在后台继续</div>}
    {errorCue.shown&&<div key={"error"+errorCue.version+errorCue.shown} className="fm-chat-error" role="alert" data-leaving={errorCue.leaving||undefined}><span>{errorCue.shown}</span><button type="button" className="fm-chat-icon" aria-label="关闭错误提示" disabled={errorCue.leaving} onClick={e=>{refocus(e);setError('')}}><X size={16}/></button></div>}
    {draftConfirmBanner}
    <form className="fm-chat-composer" onSubmit={e=>{e.preventDefault();if(canSend)void send()}}>
     {missingLabels.length>0&&<p className="fm-chat-balance" role="status">节点「{missingLabels.join('」、「')}」已从当前画布移除，发送时会忽略。</p>}
     {props.onCanvasRevision && model && !canEditCanvas(config?.models[model]) && <p className="fm-chat-balance">此模型仅支持对话。编辑画布或生成视频时，请选择支持工具调用的模型。</p>}
     {refs&&!noModels?<CanvasMentionInput key={draftKey(cid)} references={refs} draft={chatDraft} inputRef={input} mentionButtonRef={attachMentionButton} field={field} onDraft={saveDraft}/>:<textarea {...field}/>}
     {(model||running)&&<div className="fm-chat-composer-bottom">{model&&config&&<><ModelSelect models={config.models} value={model} disabled={busy||applying||running} onChange={setModel} canvas={Boolean(props.onCanvasRevision)}/>{cost}</>}{running?<button type="button" className="fm-chat-send" aria-label="停止回复" aria-busy={stopping} onClick={()=>void stop()} disabled={busy}>{stopIcon}</button>:<button type="submit" className="fm-chat-send" aria-label="发送" aria-busy={sending} disabled={!canSend||!draft.trim()}>{sendIcon}</button>}</div>}
    </form>
    {draftLimit}
    {confirmSend}{!waiting&&creditNotice}
   </div>
  </section>
 </div>;
}
