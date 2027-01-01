import preactUmdRaw from "../../../node_modules/preact/dist/preact.min.umd.js?raw";
import preactHooksUmdRaw from "../../../node_modules/preact/hooks/dist/hooks.umd.js?raw";
import type { CodeLanguage, CodeModuleDef } from "../dsl/types";
import type { CodeHostStatePayload } from "./types";
import { formatTokenCssBlock } from "./tokens-bridge";
import { extractUrlImports } from "./props-extract";

const PREACT_BUNDLE =
  `${preactUmdRaw}\n${preactHooksUmdRaw}`.replace(/<\/script/gi, "<\\/script");

const RUNTIME_SCRIPT = `(function(){
if(window.__FISH_RT__)return;window.__FISH_RT__=1;
var P=window.preact,H=window.preactHooks;
var STATE={props:{},tokens:{},assets:{},theme:"dark",numberMode:"default",size:{width:0,height:0}};
var SUBS=[],MOUNT_COMP=null,CUR_ROOT=null,EID="",CID="",SNAP_TIMER=0;
function resolveAssetUri(val,allowRaw){
  if(typeof val!=="string")return val;
  var m=/^(?:fish-asset:\\/\\/|fish-asset:|asset:)([A-Za-z0-9_:-]+)$/.exec(val.trim());
  if(m&&STATE.assets&&STATE.assets[m[1]])return STATE.assets[m[1]];
  if(allowRaw&&STATE.assets&&STATE.assets[val])return STATE.assets[val];
  return val;
}
function rewriteAssetUrlsInCss(val){
  if(typeof val!=="string"||(val.indexOf("asset:")===-1&&val.indexOf("fish-asset:")===-1))return val;
  return val.replace(/url\\((["']?)(?:fish-asset:\\/\\/|fish-asset:|asset:)([A-Za-z0-9_:-]+)\\1\\)/g,function(full,q,id){
    var u=STATE.assets&&STATE.assets[id];
    return u?"url("+q+u+q+")":full;
  });
}
function rewriteDomAssets(root){
  if(!root||!STATE.assets||!root.querySelectorAll)return;
  var els=root.querySelectorAll("[src],[href],[poster]");
  for(var i=0;i<els.length;i++){
    var el=els[i],attrs=["src","href","poster"];
    for(var j=0;j<attrs.length;j++){
      var a=attrs[j],v=el.getAttribute(a);
      if(!v||(v.indexOf("asset:")!==0&&v.indexOf("fish-asset:")!==0))continue;
      var next=resolveAssetUri(v,false);
      if(next!==v)el.setAttribute(a,next);
    }
  }
}
function post(msg){try{window.parent.postMessage(msg,"*");}catch(_){}}
function reportError(phase,err,line,col){
  var m=err&&err.message?err.message:String(err);
  var s=err&&err.stack?String(err.stack):undefined;
  post({type:"fish:code-error",id:EID,codeId:CID,phase:phase||"runtime",message:m,line:line,column:col,stack:s});
}
window.addEventListener("error",function(e){reportError("runtime",e.error||e.message,e.lineno,e.colno);});
window.addEventListener("unhandledrejection",function(e){reportError("runtime",e.reason||"Unhandled rejection");});
window.addEventListener("wheel",function(e){
  if(!e.ctrlKey&&!e.metaKey)return;
  e.preventDefault();
  post({type:"fish:embed-wheel",id:EID,deltaX:e.deltaX,deltaY:e.deltaY,deltaMode:e.deltaMode,ctrlKey:e.ctrlKey,metaKey:e.metaKey,clientX:e.clientX,clientY:e.clientY});
},{passive:false,capture:true});
window.addEventListener("contextmenu",function(e){
  var t=e.target;
  if(t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.isContentEditable))return;
  e.preventDefault();
  post({type:"fish:embed-contextmenu",id:EID,clientX:e.clientX,clientY:e.clientY});
},{capture:true});
function applyTokens(tokens,theme){
  var r=document.documentElement;
  r.setAttribute("data-theme",theme==="dark"?"dark":"light");
  if(tokens&&typeof tokens==="object"){
    for(var k in tokens){r.style.setProperty("--fish-token-"+k,String(tokens[k]));}
  }
}
function grabSnapshot(requestId){
  try{
    var cs=document.querySelectorAll("canvas"),best=null,max=0;
    for(var i=0;i<cs.length;i++){var a=(cs[i].width||0)*(cs[i].height||0);if(a>max){max=a;best=cs[i];}}
    if(best){var d=best.toDataURL("image/webp",0.8)||best.toDataURL("image/png");if(d)post({type:"fish:snapshot-ready",id:EID,dataUrl:d});}
  }catch(_){}
  try{
    var root=document.documentElement;
    if(root&&EID){
      var clone=root.cloneNode(true);
      var scripts=clone.querySelectorAll("script");
      for(var j=scripts.length-1;j>=0;j--){scripts[j].parentNode&&scripts[j].parentNode.removeChild(scripts[j]);}
      var origCanvases=document.querySelectorAll("canvas");
      var cloneCanvases=clone.querySelectorAll("canvas");
      for(var k=0;k<origCanvases.length&&k<cloneCanvases.length;k++){
        try{
          var oc=origCanvases[k];
          if((oc.width||0)>0&&(oc.height||0)>0){
            var img=document.createElement("img");
            img.src=oc.toDataURL("image/png");
            var cc=cloneCanvases[k];
            for(var a=0;a<cc.attributes.length;a++){
              var attr=cc.attributes[a];
              if(attr.name!=="width"&&attr.name!=="height")img.setAttribute(attr.name,attr.value);
            }
            if(cc.parentNode)cc.parentNode.replaceChild(img,cc);
          }
        }catch(_){}
      }
      var msg={type:"fish:code-dom-snapshot",id:EID,html:"<!doctype html>"+clone.outerHTML};
      if(requestId!==undefined)msg.requestId=requestId;
      post(msg);
    }
  }catch(_){}
}
function scheduleSnapshot(delay){
  clearTimeout(SNAP_TIMER);
  SNAP_TIMER=setTimeout(grabSnapshot,typeof delay==="number"?delay:220);
}
function normalizeProps(type,props){
  if(!props||typeof props!=="object"||typeof type!=="string")return props;
  var out=null;
  var copy=function(){if(!out)out=Object.assign({},props);return out;};
  if(props.style&&typeof props.style==="object"){
    var st=props.style,nextSt=null;
    for(var s in st){
      var sv=st[s];
      if(typeof sv==="string"&&(sv.indexOf("asset:")!==-1||sv.indexOf("fish-asset:")!==-1)){
        if(!nextSt)nextSt=Object.assign({},st);
        nextSt[s]=rewriteAssetUrlsInCss(sv);
      }
    }
    if(nextSt)copy().style=nextSt;
  }
  var attrs=["src","href","xlinkHref","poster"];
  for(var i=0;i<attrs.length;i++){
    var k=attrs[i],v=props[k];
    if(typeof v==="string"&&(v.indexOf("asset:")===0||v.indexOf("fish-asset:")===0)){
      copy()[k]=resolveAssetUri(v,false);
    }
  }
  if((type==="input"||type==="textarea")&&typeof props.onChange==="function"&&!props.onInput){
    var c=copy();
    c.onInput=props.onChange;
  }
  return out||props;
}
function fishH(type,props){
  var args=[type,normalizeProps(type,props)];
  for(var i=2;i<arguments.length;i++)args.push(arguments[i]);
  return P.h.apply(null,args);
}
function fishJsx(type,props,key){
  var p=props||{};
  var rest={};
  for(var k in p){if(k!=="children")rest[k]=p[k];}
  if(key!==undefined)rest.key=key;
  var np=normalizeProps(type,rest);
  return "children" in p?P.h(type,np,p.children):P.h(type,np);
}
function ErrorBoundary(props){P.Component.call(this,props);this.state={err:null};}
ErrorBoundary.prototype=Object.create(P.Component.prototype);
ErrorBoundary.prototype.constructor=ErrorBoundary;
ErrorBoundary.getDerivedStateFromError=function(err){return{err:err};};
ErrorBoundary.prototype.componentDidCatch=function(err){reportError("runtime",err);};
ErrorBoundary.prototype.render=function(){
  if(this.state&&this.state.err){
    var msg=String(this.state.err&&this.state.err.message||this.state.err);
    return P.h("div",{style:{padding:"12px",font:"12px ui-monospace,monospace",color:"#f87171",background:"#18181b",height:"100%",overflow:"auto",whiteSpace:"pre-wrap"}},msg);
  }
  return this.props.children;
};
function FishRoot(props){
  var st=H.useState(STATE);
  var cur=st[0],setCur=st[1];
  H.useEffect(function(){
    var unsub=window.FISH.onUpdate(function(next){setCur(Object.assign({},next));});
    return unsub;
  },[]);
  H.useEffect(function(){
    rewriteDomAssets(CUR_ROOT);
    post({type:"fish:embed-ready",id:EID});
    scheduleSnapshot(140);
  });
  var Comp=props.Comp;
  return P.h(ErrorBoundary,null,P.h(Comp,cur.props||{}));
}
var React={
  createElement:fishH,cloneElement:P.cloneElement,isValidElement:P.isValidElement,
  Fragment:P.Fragment,Component:P.Component,PureComponent:P.Component,
  createContext:P.createContext,createRef:P.createRef,
  useState:H.useState,useReducer:H.useReducer,useRef:H.useRef,
  useMemo:H.useMemo,useCallback:H.useCallback,useEffect:H.useEffect,
  useLayoutEffect:H.useLayoutEffect,useId:H.useId,useContext:H.useContext,
  useErrorBoundary:H.useErrorBoundary,
  memo:function(c){return c;},
  forwardRef:function(fn){return function(p){return fn(p,p&&p.ref);};},
  Children:{
    toArray:function(c){return P.toChildArray(c);},
    map:function(c,fn){return P.toChildArray(c).map(fn);},
    forEach:function(c,fn){P.toChildArray(c).forEach(fn);},
    count:function(c){return P.toChildArray(c).length;}
  }
};
React.default=React;
var FishReact={
  defineProperties:function(){},
  useFishState:function(){
    var st=H.useState(STATE);
    var cur=st[0],setCur=st[1];
    H.useEffect(function(){return window.FISH.onUpdate(function(n){setCur(Object.assign({},n));});},[]);
    return cur;
  }
};
window.__FISH_H__=fishH;
window.__FISH_FRAG__=P.Fragment;
window.__FISH_MODULES__={
  "react":React,
  "react-dom":{render:function(el,root){CUR_ROOT=root;if(root){P.render(P.h(ErrorBoundary,null,el),root);scheduleSnapshot(140);}}},
  "react-dom/client":{createRoot:function(root){return{render:function(el){CUR_ROOT=root;if(root){P.render(P.h(ErrorBoundary,null,el),root);scheduleSnapshot(140);}},unmount:function(){if(root)P.render(null,root);}};},hydrateRoot:function(){}},
  "react/jsx-runtime":{jsx:fishJsx,jsxs:fishJsx,Fragment:P.Fragment},
  "react/jsx-dev-runtime":{jsxDEV:fishJsx,Fragment:P.Fragment},
  "fish:react":FishReact,
  "figma:react":FishReact
};
window.__FISH_MOUNT__=function(Comp){
  MOUNT_COMP=Comp;
  CUR_ROOT=document.getElementById("root");
  if(!CUR_ROOT){CUR_ROOT=document.createElement("div");CUR_ROOT.id="root";document.body.appendChild(CUR_ROOT);}
  if(typeof Comp==="function"){
    P.render(P.h(FishRoot,{Comp:Comp}),CUR_ROOT);
  }
};
window.FISH={
  getState:function(){return STATE;},
  getAsset:function(id){return resolveAssetUri(id,true)||"";},
  onUpdate:function(cb){if(typeof cb==="function")SUBS.push(cb);return function(){var i=SUBS.indexOf(cb);if(i>=0)SUBS.splice(i,1);};},
  reportError:function(err){reportError("runtime",err);}
};
window.__FISH_INIT__=function(eid,cid,st){
  EID=eid||"";CID=cid||"";
  if(st&&typeof st==="object"){STATE=Object.assign({},STATE,st);STATE.assets=st.assets||{};applyTokens(STATE.tokens,STATE.theme);}
};
window.addEventListener("message",function(ev){
  var d=ev.data;if(!d||typeof d!=="object")return;
  if(d.type==="fish:code-capture-dom"){
    if(d.id&&EID&&d.id!==EID)return;
    grabSnapshot(d.requestId);
    return;
  }
  if(d.type!=="fish:code-init"&&d.type!=="fish:code-update")return;
  if(d.id&&EID&&d.id!==EID)return;
  STATE={props:d.props||{},tokens:d.tokens||{},assets:d.assets||{},theme:d.theme||"dark",numberMode:d.numberMode||"default",size:d.size||STATE.size};
  applyTokens(STATE.tokens,STATE.theme);
  rewriteDomAssets(document);
  for(var i=0;i<SUBS.length;i++){try{SUBS[i](STATE);}catch(err){reportError("runtime",err);}}
  if(!MOUNT_COMP)scheduleSnapshot(140);
});
window.addEventListener("load",function(){
  rewriteDomAssets(document);
  post({type:"fish:embed-ready",id:EID});
  scheduleSnapshot(140);
});
})();`;

function buildCsp(allowNetwork: boolean): string {
  if (allowNetwork) {
    return "default-src 'none'; script-src 'unsafe-inline' blob: https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: blob: https:; media-src data: blob: https:; connect-src https:; frame-src https:;";
  }
  return "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:;";
}

function escapeJsonScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function buildImportMap(bareImports: readonly string[]): string {
  const onlyBare = bareImports.filter((pkg) => !/^https?:\/\//i.test(pkg));
  if (onlyBare.length === 0) return "";
  const imports: Record<string, string> = {};
  for (const pkg of onlyBare) {
    imports[pkg] = `https://esm.sh/${pkg}`;
  }
  return `<script type="importmap">${escapeJsonScript({ imports })}</script>`;
}

export interface BuildCodeSrcdocOptions {
  elementId: string;
  module: Pick<CodeModuleDef, "id" | "lang" | "source" | "compiledJs" | "compiledCss" | "allowNetwork">;
  initialState: CodeHostStatePayload;
  cssVars: Record<string, string>;
  bareImports?: readonly string[];
  urlImports?: readonly string[];
}

export function buildCodeSrcdoc(opts: BuildCodeSrcdocOptions): string {
  const { elementId, module, initialState, cssVars, bareImports = [], urlImports } = opts;
  const allowNetwork = module.allowNetwork === true;
  const csp = buildCsp(allowNetwork);
  const tokenCss = formatTokenCssBlock(cssVars, initialState.theme);
  const initCall = `window.__FISH_INIT__(${escapeJsonScript(elementId)},${escapeJsonScript(module.id)},${escapeJsonScript(initialState)});`;
  const lang: CodeLanguage = module.lang;
  const detectedUrls = lang === "tsx" ? (urlImports ?? extractUrlImports(module.source)) : [];
  const allExternal = [...new Set([...bareImports, ...detectedUrls])];
  const importMap = allowNetwork && allExternal.length > 0 ? buildImportMap(allExternal) : "";

  if (lang === "html") {
    const body = module.source || "";
    const headExtras =
      `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
      `<style data-fish-tokens>${tokenCss}</style>` +
      `<script>${PREACT_BUNDLE}\n${RUNTIME_SCRIPT}\n${initCall}</script>`;
    if (/<head\b[^>]*>/i.test(body)) {
      return body.replace(/<head\b[^>]*>/i, (m) => m + headExtras);
    }
    if (/<html\b[^>]*>/i.test(body)) {
      return body.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${headExtras}</head>`);
    }
    return `<!doctype html><html><head><meta charset="utf-8">${headExtras}</head><body>${body}</body></html>`;
  }

  const blockedOfflineImports = !allowNetwork && allExternal.length > 0;
  const compiledCss = (module.compiledCss || "").replace(/<\/style/gi, "<\\/style");
  const scriptType = allowNetwork && allExternal.length > 0 ? ' type="module"' : "";
  const bodyScript = blockedOfflineImports
    ? `(function(){var msg=${escapeJsonScript(
        `External import(s) blocked offline: ${allExternal.join(", ")}. Enable "Allow Network" in the inspector to load packages from esm.sh.`
      )};window.FISH.reportError(new Error(msg));var r=document.getElementById("root");if(r)r.innerHTML='<div style="padding:12px;font:12px ui-monospace,monospace;color:#fbbf24;background:#18181b;height:100%;overflow:auto;white-space:pre-wrap">'+msg.replace(/</g,"&lt;")+'</div>';})();`
    : (module.compiledJs || "").replace(/<\/script/gi, "<\\/script");

  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    importMap +
    `<style data-fish-tokens>${tokenCss}</style>` +
    `<style data-fish-tw>${compiledCss}</style>` +
    `<script>${PREACT_BUNDLE}\n${RUNTIME_SCRIPT}\n${initCall}</script>` +
    `</head><body><div id="root"></div>` +
    `<script${scriptType}>${bodyScript}</script>` +
    `</body></html>`
  );
}
