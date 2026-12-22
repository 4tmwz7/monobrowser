// Page side of highlights (port of HighlightScript.kt / HighlightMessages.kt). Runs in an isolated world, so the page can
// neither see nor replace it. Drawing uses the CSS Custom Highlight API: the DOM is never changed. The ::highlight styles
// are added by the runtime with insertCSS (a page CSP cannot block that).
import { collapse, isHighlightId, MAX_CONTEXT, MAX_QUOTE, type Highlight } from "./highlight-model.js";

const CONTEXT = 48;

export const HIGHLIGHT_CSS =
  "::highlight(mono-hl){background-color:rgba(128,128,128,.4)}" +
  "::highlight(mono-hl-note){background-color:rgba(128,128,128,.4);text-decoration:underline dotted;text-decoration-thickness:2px}";

export const HIGHLIGHT_SCRIPT: string = String.raw`(function(){
if(window.__monoHl)return;
var MAXQ=${MAX_QUOTE},CTX=${CONTEXT},MAXFLAT=3000000,MAXTRIES=12;
var ok=typeof Highlight==='function'&&!!window.CSS&&!!CSS.highlights;
var store=new Map(),hl=null,hln=null,obs=null,timer=0,lastScan=0,cssAsked=false;
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,TEXTAREA:1,SELECT:1,OPTION:1,TITLE:1,HEAD:1,IFRAME:1,OBJECT:1,CANVAS:1,SVG:1,MATH:1};
var BLOCK={ADDRESS:1,ARTICLE:1,ASIDE:1,BLOCKQUOTE:1,BODY:1,DD:1,DIV:1,DL:1,DT:1,FIELDSET:1,FIGCAPTION:1,FIGURE:1,FOOTER:1,FORM:1,H1:1,H2:1,H3:1,H4:1,H5:1,H6:1,HEADER:1,HR:1,LI:1,MAIN:1,NAV:1,OL:1,P:1,PRE:1,SECTION:1,SUMMARY:1,DETAILS:1,TABLE:1,TBODY:1,TD:1,TFOOT:1,TH:1,THEAD:1,TR:1,UL:1};
function nz(s){return s.replace(/\s+/g,' ')}
function ensure(){if(!ok)return false;if(!hl){hl=new Highlight();hln=new Highlight();hln.priority=1;CSS.highlights.set('mono-hl',hl);CSS.highlights.set('mono-hl-note',hln)}return true}
function blockOf(n){var e=n;while(e&&e.nodeType===1){if(BLOCK[e.tagName])return e;e=e.parentNode}return e}
function flatten(){
var root=document.body||document.documentElement;if(!root)return null;
var parts=[],ents=[],len=0,sep=false,prev=null,lastCh='',n;
var tw=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{acceptNode:function(x){
if(x.nodeType===3)return NodeFilter.FILTER_ACCEPT;
var t=(x.tagName||'').toUpperCase();
if(SKIP[t])return NodeFilter.FILTER_REJECT;
return t==='BR'?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP}});
while((n=tw.nextNode())){
if(n.nodeType===1){sep=true;continue}
var d=n.data;if(!d)continue;
var b=blockOf(n.parentNode);
if((sep||b!==prev)&&len>0&&!/\s/.test(lastCh)){parts.push('\n');len++;lastCh='\n'}
sep=false;prev=b;
ents.push({n:n,s:len,e:len+d.length});parts.push(d);len+=d.length;lastCh=d.charAt(d.length-1);
if(len>MAXFLAT)break}
return {t:parts.join(''),e:ents}}
function rx(q){var ps=q.split(' '),o=[];for(var i=0;i<ps.length;i++){if(ps[i])o.push(ps[i].replace(/[^\w\s]/g,function(c){return '\\'+c}))}return o.length?new RegExp(o.join('\\s+'),'g'):null}
function findAll(t,q,max){var re=rx(q);if(!re)return[];var c=[],m;while((m=re.exec(t))&&c.length<max){c.push([m.index,m.index+m[0].length]);re.lastIndex=m.index+1}return c}
function ctx(t,i,j){return nz(t.slice(Math.max(0,i),Math.max(0,j)))}
function csuf(a,b){var i=0;while(i<a.length&&i<b.length&&a.charAt(a.length-1-i)===b.charAt(b.length-1-i))i++;return i&&/\S/.test(a.slice(a.length-i))?i:0}
function cpre(a,b){var i=0;while(i<a.length&&i<b.length&&a.charAt(i)===b.charAt(i))i++;return i&&/\S/.test(a.slice(0,i))?i:0}
function score(f,h,c){return csuf(h.p,ctx(f.t,c[0]-CTX*2,c[0]))+cpre(h.s,ctx(f.t,c[1],c[1]+CTX*2))}
function fuzzy(f,h){
var q=h.q;if(q.length<60)return null;
var head=q.slice(0,24),tail=q.slice(q.length-24);
var hs=findAll(f.t,head,50),ts=findAll(f.t,tail,50);
if(!hs.length||!ts.length)return null;
var best=null,bs=-1;
for(var i=0;i<hs.length;i++){var hc=hs[i],sc=csuf(h.p,ctx(f.t,hc[0]-CTX*2,hc[0]));
for(var j=0;j<ts.length;j++){var tc=ts[j],span=tc[1]-hc[0];
if(tc[1]>hc[1]&&span<=q.length*1.5+40&&span>=q.length*0.5){var tot=sc+cpre(h.s,ctx(f.t,tc[1],tc[1]+CTX*2));if(tot>bs){bs=tot;best=[hc[0],tc[1]]}break}}}
return best&&(bs>0||(hs.length===1&&ts.length===1))?best:null}
function locate(f,h){
var c=findAll(f.t,h.q,200);
if(!c.length)return fuzzy(f,h);
if(c.length===1)return c[0];
var best=null,bs=0;
for(var i=0;i<c.length;i++){var s=score(f,h,c[i]);if(s>bs){bs=s;best=c[i]}}
return best}
function firstEnd(f,i){var lo=0,hi=f.e.length;while(lo<hi){var m=(lo+hi)>>1;if(f.e[m].e>i)hi=m;else lo=m+1}return lo}
function makeRange(f,a,b){
if(b<=a||!f.e.length)return null;
var i=firstEnd(f,a);if(i>=f.e.length)return null;
var s=f.e[i],so=Math.max(0,a-s.s);
var j=firstEnd(f,b-1),eo,en;
if(j>=f.e.length){en=f.e[f.e.length-1];eo=en.n.data.length}
else if(f.e[j].s<=b-1){en=f.e[j];eo=Math.min(en.n.data.length,b-en.s)}
else if(j>0){en=f.e[j-1];eo=en.n.data.length}else return null;
var r=document.createRange();
try{r.setStart(s.n,so);r.setEnd(en.n,eo)}catch(e){return null}
return r.collapsed?null:r}
function valid(h){var r=h.range;return !!r&&!r.collapsed&&r.startContainer.isConnected&&r.endContainer.isConnected}
function paint(){hl.clear();hln.clear();store.forEach(function(h){if(h.range)(h.n?hln:hl).add(h.range)})}
function scan(){
if(!ensure())return;
var f=null;
store.forEach(function(h){
if(valid(h))return;
h.range=null;
if(h.tries>=MAXTRIES)return;
h.tries++;
if(!f)f=flatten();
if(!f)return;
var loc=locate(f,h),r=loc&&makeRange(f,loc[0],loc[1]);
if(r)h.range=r});
paint()}
function pending(){var need=false;store.forEach(function(h){if(!valid(h)&&h.tries<MAXTRIES)need=true});return need}
function stopWatch(){if(obs){obs.disconnect();obs=null}if(timer){clearTimeout(timer);timer=0}}
function watch(){
if(!ok||!pending()){stopWatch();return}
if(obs)return;
obs=new MutationObserver(function(){
if(timer)return;
if(!pending()){stopWatch();return}
timer=setTimeout(function(){timer=0;lastScan=Date.now();scan();if(!pending())stopWatch()},Math.max(800,3000-(Date.now()-lastScan)))});
obs.observe(document.documentElement,{childList:true,subtree:true,characterData:true})}
window.__monoHl={
css:function(){var first=!cssAsked;cssAsked=true;return first},
apply:function(list){
store.clear();if(hl){hl.clear();hln.clear()}
for(var i=0;i<list.length;i++){var o=list[i];store.set(o.i,{id:o.i,q:o.q,p:o.p,s:o.s,n:!!o.n,range:null,tries:0})}
if(!store.size){stopWatch();return 0}
scan();watch();return store.size},
fromSelection:function(id){
var fail=function(e){return {ok:false,e:e}};
if(!ensure())return fail('unsupported');
var s0=getSelection();if(!s0||!s0.rangeCount||s0.isCollapsed)return fail('empty');
var r=s0.getRangeAt(0);
var an=r.commonAncestorContainer,el=an.nodeType===1?an:an.parentElement;
if(el&&(el.isContentEditable||(el.closest&&el.closest('textarea,input'))))return fail('editable');
var f=flatten();if(!f)return fail('empty');
var a=-1,b=-1;
for(var i=0;i<f.e.length;i++){var en=f.e[i];
if(!r.intersectsNode(en.n))continue;
var s=en.n===r.startContainer?r.startOffset:0,e=en.n===r.endContainer?r.endOffset:en.n.data.length;
if(e<=s)continue;
if(a<0)a=en.s+s;b=en.s+e}
if(a<0)return fail('empty');
while(a<b&&/\s/.test(f.t.charAt(a)))a++;
while(b>a&&/\s/.test(f.t.charAt(b-1)))b--;
if(b<=a)return fail('empty');
var q=nz(f.t.slice(a,b));
if(q.length>MAXQ)return fail('long');
var h={id:id,q:q,p:ctx(f.t,a-CTX*2,a).slice(-CTX),s:ctx(f.t,b,b+CTX*2).slice(0,CTX),n:false,range:makeRange(f,a,b),tries:0};
if(!h.range)return fail('empty');
store.set(id,h);paint();watch();
getSelection().removeAllRanges();
return {ok:true,q:h.q,p:h.p,s:h.s}},
remove:function(id){store.delete(id);if(hl)paint();if(!pending())stopWatch();return true},
at:function(x,y){var hit='';store.forEach(function(h){if(!valid(h))return;var rs=h.range.getClientRects();for(var i=0;i<rs.length;i++){var r=rs[i];if(x>=r.left-1&&x<=r.right+1&&y>=r.top-1&&y<=r.bottom+1){hit=h.id;return}}});return hit}
};
})()`;

export type CaptureFailure = "empty" | "unsupported" | "long" | "editable" | "unknown";
export type Capture = { ok: true; quote: string; prefix: string; suffix: string } | { ok: false; reason: CaptureFailure };

/** Validates what fromSelection returned: page text, so every field is checked. */
export const parseCapture = (raw: unknown): Capture => {
  const fail = (reason: CaptureFailure): Capture => ({ ok: false, reason });
  if (!raw || typeof raw !== "object") return fail("unknown");
  const value = raw as Record<string, unknown>;
  if (value.ok !== true) {
    const e = value.e;
    return fail(e === "empty" || e === "unsupported" || e === "long" || e === "editable" ? e : "unknown");
  }
  const text = (v: unknown): string => (typeof v === "string" ? v.slice(0, MAX_QUOTE * 4).replace(/\s+/g, " ") : "");
  const quote = collapse(text(value.q));
  if (!quote) return fail("empty");
  if (quote.length > MAX_QUOTE) return fail("long");
  return { ok: true, quote, prefix: text(value.p).slice(-MAX_CONTEXT), suffix: text(value.s).slice(0, MAX_CONTEXT) };
};

/** A JSON value safe to splice into script source. */
const literal = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Installs the script and makes the page show exactly these highlights; evaluates to true when the CSS is still needed. */
export const applyCall = (highlights: readonly Highlight[]): string => {
  const list = highlights.map((h) => ({ i: h.id, q: h.quote, p: h.prefix, s: h.suffix, n: h.note.trim() !== "" }));
  return `${HIGHLIGHT_SCRIPT};window.__monoHl.apply(${literal(list)});window.__monoHl.css()`;
};
export const clearCall = "window.__monoHl&&window.__monoHl.apply([])";
export const captureCall = (id: string): string => {
  if (!isHighlightId(id)) throw new Error("bad highlight id");
  return `${HIGHLIGHT_SCRIPT};window.__monoHl.fromSelection(${literal(id)})`;
};
export const removeCall = (id: string): string => {
  if (!isHighlightId(id)) throw new Error("bad highlight id");
  return `window.__monoHl&&window.__monoHl.remove(${literal(id)})`;
};
export const hitCall = (x: number, y: number): string => `window.__monoHl?window.__monoHl.at(${Number(x) || 0},${Number(y) || 0}):""`;
export const cssAskCall = "window.__monoHl?window.__monoHl.css():false";
