// Page side of the element picker (port of PickerScript.kt / PickerMessages.kt for a mouse). Runs in an isolated world: the
// page cannot reach its state, and messages carry a per-session nonce. Selectors are built and checked in the main process;
// the page never sends one back.
import { MAX_CHAIN, MAX_NTH, STABLE_ATTRS, type NodeInfo } from "./element-selector.js";

export const PICKER_MESSAGE_PREFIX = "MBPICK:";
const MAX_MESSAGE = 200_000;

export type PickerMessage =
  | { type: "sel"; chain: NodeInfo[]; rooted: boolean }
  | { type: "wider" | "narrower" | "remove" | "cancel" };

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const int = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) ? Math.min(MAX_NTH, Math.max(1, v)) : 1);
const short = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);

const parseNode = (value: unknown): NodeInfo | null => {
  const o = obj(value);
  const tag = o && short(o.tag, 32)?.toLowerCase();
  if (!o || !tag) return null;
  const attrs: Record<string, string> = {};
  const rawAttrs = obj(o.a) ?? {};
  for (const name of STABLE_ATTRS) {
    const v = short(rawAttrs[name], 120);
    if (v !== null) attrs[name] = v;
  }
  const classes = (Array.isArray(o.cl) ? o.cl : []).filter((c): c is string => short(c, 80) !== null).slice(0, 12);
  return { tag, id: short(o.id, 80), classes, attrs, nth: int(o.n), sameTag: int(o.s) };
};

export const parsePickerMessage = (message: unknown, nonce: string): PickerMessage | null => {
  if (typeof message !== "string" || !nonce || message.length > MAX_MESSAGE) return null;
  const head = `${PICKER_MESSAGE_PREFIX}${nonce}:`;
  if (!message.startsWith(head)) return null;
  let value: Record<string, unknown> | null;
  try { value = obj(JSON.parse(message.slice(head.length))); } catch { return null; }
  if (!value) return null;
  const type = value.t;
  if (type === "wider" || type === "narrower" || type === "remove" || type === "cancel") return { type };
  if (type !== "sel" || !Array.isArray(value.c) || !value.c.length || value.c.length > MAX_CHAIN) return null;
  const chain = value.c.map(parseNode);
  if (chain.some((n) => n === null)) return null;
  return { type: "sel", chain: chain as NodeInfo[], rooted: value.r !== 0 };
};

export type PickerLabels = { wider: string; narrower: string; preview: string; restore: string; remove: string; cancel: string; hint: string; failed: string };

const literal = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const SCRIPT = String.raw`(function(){
if(window.__monoPick)return;
var S=null;
var CSSTEXT=':host{all:initial}*{box-sizing:border-box;margin:0;padding:0}'+
'.catch{position:fixed;inset:0;cursor:crosshair}'+
'.box{position:fixed;display:none;border:2px solid #000;outline:2px solid #fff;background:rgba(128,128,128,.3);pointer-events:none}'+
'.panel{position:fixed;left:8px;right:8px;bottom:8px;max-width:560px;margin:0 auto;display:grid;gap:8px;padding:10px;border:2px solid #0a0a0a;background:#f0efe9;color:#0a0a0a;font:12px/1.4 ui-monospace,"Courier New",monospace;cursor:default}'+
'.panel.top{bottom:auto;top:8px}'+
'.sel{overflow-wrap:anywhere;max-height:4.2em;overflow:hidden;font-weight:700}'+
'.row{display:flex;flex-wrap:wrap;gap:6px}'+
'button{border:2px solid #0a0a0a;border-radius:0;background:#f0efe9;color:#0a0a0a;padding:6px 9px;font:700 11px ui-monospace,"Courier New",monospace;text-transform:uppercase;letter-spacing:.06em;cursor:pointer}'+
'button.main{background:#0a0a0a;color:#f0efe9}button:disabled{opacity:.4;cursor:default}';
function send(o){console.debug(S.prefix+JSON.stringify(o))}
function mk(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function ok(e){return !!e&&e.nodeType===1&&e!==document.documentElement&&e!==document.body}
function pointEl(x,y){var l=document.elementsFromPoint(x,y);for(var i=0;i<l.length;i++){if(l[i]!==S.host)return ok(l[i])?l[i]:null}return null}
function place(){
if(!S)return;var e=S.hov,b=S.box.style;
if(!e||!e.isConnected||S.prev){b.display='none';return}
var r=e.getBoundingClientRect();
if(r.width<1&&r.height<1){b.display='none';return}
b.display='block';b.left=r.left+'px';b.top=r.top+'px';b.width=r.width+'px';b.height=r.height+'px'}
function buttons(){
var has=S.level>=0;
S.b.wider.disabled=!has||S.level>=S.anc.length-1;S.b.narrower.disabled=!has||S.level<=0;
S.b.preview.disabled=!has;S.b.remove.disabled=!has;
S.b.preview.textContent=S.prev?S.labels.restore:S.labels.preview}
function unprev(){var p=S.prev;if(!p)return;S.prev=null;
p.e.style.cssText=p.had===null?'':p.had;if(p.had===null){p.e.getAttribute('style');p.e.removeAttribute('style')}}
function preview(){
var el=S.anc[S.level];
if(S.prev){unprev()}else if(el&&el.isConnected){S.prev={e:el,had:el.getAttribute('style')};el.style.setProperty('display','none','important')}
buttons();place()}
function desc(e){var p=e.parentElement,n=1,s=1,tag=e.localName;
if(p){s=0;var k=p.children;for(var i=0;i<k.length;i++){if(k[i].localName===tag){s++;if(k[i]===e)n=s}}}
var a={};for(var q=0;q<ATTRS.length;q++){var v=e.getAttribute(ATTRS[q]);if(v)a[ATTRS[q]]=v.slice(0,120)}
var id=e.getAttribute('id')||'';
return {tag:tag,id:id.length<=80?id:'',cl:(e.getAttribute('class')||'').split(/\s+/).filter(Boolean).slice(0,12),a:a,n:n,s:s}}
function select(e){
var anc=[],x=e,rooted=1;
while(x&&x!==document.body&&x!==document.documentElement){if(anc.length>=MAXC){rooted=0;break}anc.push(x);x=x.parentElement}
if(!anc.length)return;
unprev();S.anc=anc;S.level=-1;S.hov=e;S.text.textContent='';buttons();place();
send({t:'sel',r:rooted,c:anc.map(desc)})}
function act(name){
if(name==='preview')preview();
else if(name==='cancel'){send({t:'cancel'});stop()}
else{unprev();buttons();place();send({t:name})}}
function onEvent(ev){
if(!S||!ev.isTrusted)return;
ev.stopImmediatePropagation();
if(ev.cancelable&&ev.type!=='wheel')ev.preventDefault();
if(ev.type==='keydown'){if(ev.key==='Escape')act('cancel');return}
if(ev.type!=='mousemove'&&ev.type!=='click')return;
var inner=S.root.elementFromPoint(ev.clientX,ev.clientY);
var inPanel=!!inner&&S.panel.contains(inner);
if(ev.type==='mousemove'){if(S.level<0&&!inPanel){S.hov=pointEl(ev.clientX,ev.clientY);place()}
return}
if(ev.button!==0)return;
if(inPanel){var btn=inner.closest('button');if(btn&&!btn.disabled)act(btn.dataset.a);return}
var el=pointEl(ev.clientX,ev.clientY);if(el)select(el)}
var EVENTS=['mousemove','click','dblclick','auxclick','contextmenu','mousedown','mouseup','pointerdown','pointerup','keydown','keyup','keypress','submit','dragstart','selectstart'];
function onMove(){place()}
function stop(){
if(!S)return;unprev();
EVENTS.forEach(function(n){window.removeEventListener(n,onEvent,true)});
window.removeEventListener('scroll',onMove,true);window.removeEventListener('resize',onMove,true);
S.host.remove();S=null}
function start(prefix,labels){
stop();
var host=document.createElement('monobrowser-picker');
[['all','initial'],['display','block'],['position','fixed'],['left','0'],['top','0'],['width','100%'],['height','100%'],['z-index','2147483647'],['border','0'],['padding','0'],['margin','0'],['background','transparent']].forEach(function(d){host.style.setProperty(d[0],d[1],'important')});
var root=host.attachShadow({mode:'closed'}),style=mk('style'),panel=mk('div','panel'),text=mk('div','sel'),row=mk('div','row'),box=mk('div','box'),b={};
style.textContent=CSSTEXT;
['wider','narrower','preview','remove','cancel'].forEach(function(n){var btn=mk('button',n==='remove'?'main':'',labels[n]);btn.type='button';btn.dataset.a=n;b[n]=btn;row.append(btn)});
var hint=mk('div','',labels.hint);panel.append(hint,text,row);
var sheet=new CSSStyleSheet();
try{sheet.replaceSync(CSSTEXT);root.adoptedStyleSheets=[sheet]}catch(e){root.append(style)}
root.append(mk('div','catch'),box,panel);
document.documentElement.append(host);
try{host.setAttribute('popover','manual');host.showPopover()}catch(e){}
S={prefix:prefix,labels:labels,host:host,root:root,panel:panel,text:text,box:box,b:b,anc:[],level:-1,hov:null,prev:null};
EVENTS.forEach(function(n){window.addEventListener(n,onEvent,{capture:true,passive:false})});
window.addEventListener('scroll',onMove,true);window.addEventListener('resize',onMove,true);
buttons()}
function test(level,list){
if(!S)return -1;unprev();var el=S.anc[level];if(!el||!el.isConnected)return -1;
for(var i=0;i<list.length;i++){try{var m=document.querySelectorAll(list[i]);if(m.length===1&&m[0]===el){S.level=level;S.hov=el;S.text.textContent=list[i];
S.panel.classList.toggle('top',el.getBoundingClientRect().bottom>innerHeight-180);buttons();place();return i}}catch(e){}}
buttons();return -1}
function fail(){if(S){S.text.textContent=S.labels.failed;buttons()}}
window.__monoPick={start:start,stop:stop,test:test,fail:fail};
})()`;

const HEAD = `var ATTRS=${literal(STABLE_ATTRS)},MAXC=${MAX_CHAIN};`;

export const pickerStartCall = (nonce: string, labels: PickerLabels): string =>
  `(function(){${HEAD}${SCRIPT}})();window.__monoPick.start(${literal(`${PICKER_MESSAGE_PREFIX}${nonce}:`)},${literal(labels)})`;
export const pickerStopCall = "window.__monoPick&&window.__monoPick.stop()";
export const pickerFailCall = "window.__monoPick&&window.__monoPick.fail()";
export const pickerTestCall = (level: number, candidates: string[]): string =>
  `window.__monoPick?window.__monoPick.test(${Math.trunc(level)},${literal(candidates)}):-1`;
