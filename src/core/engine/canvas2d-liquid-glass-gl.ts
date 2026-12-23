import type { Matrix2D } from "../geometry/matrix";
import type { AnalyticShape, PackedPathField } from "./glass-path-field";

interface GlGlassState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  canvasW: number;
  canvasH: number;
  buffer: WebGLBuffer;
  srcTex: WebGLTexture;
  fieldTex: WebGLTexture;
  fieldTexCache: Map<Uint8Array, WebGLTexture>;
  fboA: WebGLFramebuffer;
  texA: WebGLTexture;
  fboB: WebGLFramebuffer;
  texB: WebGLTexture;
  fboW: number;
  fboH: number;
  blurProg: WebGLProgram;
  blurPos: number;
  uBlurTex: WebGLUniformLocation | null;
  uBlurDir: WebGLUniformLocation | null;
  uBlurSigma: WebGLUniformLocation | null;
  uBlurStep: WebGLUniformLocation | null;
  uBlurUvScale: WebGLUniformLocation | null;
  uBlurUvClamp: WebGLUniformLocation | null;
  glassProg: WebGLProgram;
  glassPos: number;
  uMode: WebGLUniformLocation | null;
  uSrc: WebGLUniformLocation | null;
  uField: WebGLUniformLocation | null;
  uSrcUvScale: WebGLUniformLocation | null;
  uSrcUvClamp: WebGLUniformLocation | null;
  uRes: WebGLUniformLocation | null;
  uSize: WebGLUniformLocation | null;
  uRadii: WebGLUniformLocation | null;
  uShape: WebGLUniformLocation | null;
  uFieldInfo: WebGLUniformLocation | null;
  uDepth: WebGLUniformLocation | null;
  uPeaks: WebGLUniformLocation | null;
  uChromatic: WebGLUniformLocation | null;
  uInvA: WebGLUniformLocation | null;
  uInvB: WebGLUniformLocation | null;
  uWm: WebGLUniformLocation | null;
  uLight: WebGLUniformLocation | null;
  uOptics: WebGLUniformLocation | null;
}

const VERT_SRC =
  "attribute vec2 aPos;varying vec2 vUv;void main(){vUv=aPos*0.5+0.5;gl_Position=vec4(aPos,0.0,1.0);}";

const BLUR_FRAG_SRC =
  "precision highp float;uniform sampler2D uTex;uniform vec2 uDir;uniform float uSigma;uniform float uStep;" +
  "uniform vec2 uUvScale;uniform vec4 uUvClamp;varying vec2 vUv;" +
  "void main(){vec2 base=clamp(vUv*uUvScale,uUvClamp.xy,uUvClamp.zw);" +
  "float k=0.5/max(1e-4,uSigma*uSigma);vec4 a=texture2D(uTex,base);float ws=1.0;" +
  "for(int i=1;i<=6;i++){float fi=float(i)*uStep;float w=exp(-fi*fi*k);vec2 o=uDir*fi;" +
  "a+=(texture2D(uTex,clamp(base+o,uUvClamp.xy,uUvClamp.zw))+texture2D(uTex,clamp(base-o,uUvClamp.xy,uUvClamp.zw)))*w;ws+=2.0*w;}" +
  "gl_FragColor=a/ws;}";

const GLASS_FRAG_SRC =
  "precision highp float;" +
  "uniform float uMode;uniform sampler2D uSrc;uniform sampler2D uField;" +
  "uniform vec2 uSrcUvScale;uniform vec4 uSrcUvClamp;" +
  "uniform vec2 uRes;uniform vec2 uSize;uniform vec4 uRadii;uniform vec2 uShape;uniform vec4 uFieldInfo;" +
  "uniform float uDepth;uniform vec3 uPeaks;uniform float uChromatic;" +
  "uniform vec3 uInvA;uniform vec3 uInvB;uniform vec4 uWm;" +
  "uniform vec2 uLight;uniform vec3 uOptics;varying vec2 vUv;" +
  "float sp(float q,float w){if(w<=0.0||q>=w)return max(q,0.0);if(q<=-w)return 0.0;float t=q+w;return(t*t)/(4.0*w);}" +
  "float sm01(float a,float b,float x){float t=clamp((x-a)/max(1e-5,b-a),0.0,1.0);return t*t*(3.0-2.0*t);}" +
  "vec2 mapSrc(vec2 uv){return clamp(clamp(uv,vec2(0.0),vec2(1.0))*uSrcUvScale,uSrcUvClamp.xy,uSrcUvClamp.zw);}" +
  "vec3 rrSdf(vec2 p,vec2 sz,vec4 rd,float sm){" +
  "vec2 hs=sz*0.5,c=p-hs;float r=c.x<0.0?(c.y<0.0?rd.x:rd.w):(c.y<0.0?rd.y:rd.z);" +
  "vec2 ac=abs(c),q=ac-(hs-r),a=max(q,0.0),dd=hs-ac;float dm=min(dd.x,dd.y),d;" +
  "if(a.x>0.0||a.y>0.0){if(sm>0.0&&a.x>0.0&&a.y>0.0){float pw=2.0+1.5*min(1.0,sm);d=pow(pow(a.x,pw)+pow(a.y,pw),1.0/pw)-r;}else d=length(a)-r;}" +
  "else{d=max(q.x,q.y)-r;if(d<0.0&&dm>r){float wd=min(dm*0.75,max(2.5,(dm-r)*0.7));float df=wd-abs(dd.x-dd.y);if(df>0.0&&wd>0.0)d+=(df*df)/(4.0*wd);}}" +
  "vec2 n=vec2(0.0);" +
  "if(d<0.0){float cs=dd.x+dd.y+sp(r-(dd.x+dd.y),max(5.0,r*0.35));float rn=min(min(hs.x,hs.y)*0.9,max(r,cs));" +
  "vec2 qn=ac-(hs-rn);float fw=dm>1.0?min(rn*0.3,dm*0.5):0.0;float ax=sp(qn.x,fw),ay=sp(qn.y,fw);" +
  "if(ax>0.0||ay>0.0){float gx=ax,gy=ay;" +
  "if(sm>0.0&&ax>0.0&&ay>0.0){float pw=2.0+1.5*min(1.0,sm);gx=pow(ax,pw-1.0);gy=pow(ay,pw-1.0);}" +
  "else if(dd.x+dd.y>r&&ax>0.0&&ay>0.0){float pf=1.0+0.5*min(1.0,(dd.x+dd.y-r)/max(8.0,r+8.0));gx=pow(ax,pf);gy=pow(ay,pf);}" +
  "float sx=abs(c.x)<2.5?c.x/2.5:(c.x<0.0?-1.0:1.0),sy=abs(c.y)<2.5?c.y/2.5:(c.y<0.0?-1.0:1.0);" +
  "vec2 nr=vec2(sx*gx,sy*gy);float nl=length(nr);return vec3(d,nl>1e-6?nr/nl:vec2(0.0));}}" +
  "else if(a.x>0.0||a.y>0.0){float gx=a.x,gy=a.y;if(sm>0.0&&a.x>0.0&&a.y>0.0){float pw=2.0+1.5*min(1.0,sm);gx=pow(a.x,pw-1.0);gy=pow(a.y,pw-1.0);}" +
  "float nl=length(vec2(gx,gy));if(nl>1e-6)n=vec2((c.x<0.0?-gx:gx)/nl,(c.y<0.0?-gy:gy)/nl);return vec3(d,n);}" +
  "float t=clamp(0.5+(q.x-q.y)/5.0,0.0,1.0),sx=abs(c.x)<2.5?c.x/2.5:(c.x<0.0?-1.0:1.0),sy=abs(c.y)<2.5?c.y/2.5:(c.y<0.0?-1.0:1.0);" +
  "vec2 b=vec2(sx*t,sy*(1.0-t));float bl=length(b);return vec3(d,bl>1e-6?b/bl:vec2(0.0));}" +
  "vec3 elSdf(vec2 p,vec2 sz){" +
  "vec2 ab=max(vec2(0.5),sz*0.5),c=p-ab,ac=abs(c);bool sw=ac.x>ac.y;" +
  "float px=sw?ac.y:ac.x,py=sw?ac.x:ac.y,sa=sw?ab.y:ab.x,sb=sw?ab.x:ab.y,l=sb*sb-sa*sa,cx,cy,d;" +
  "if(abs(l)<1e-5){float hyp=length(vec2(px,py));d=hyp-sa;cx=hyp>1e-6?(px/hyp)*sa:sa;cy=hyp>1e-6?(py/hyp)*sa:0.0;}" +
  "else{float m=(sa*px)/l,m2=m*m,n=(sb*py)/l,n2=n*n,cc=(m2+n2-1.0)/3.0,c3=cc*cc*cc,qq=c3+m2*n2*2.0,dc=c3+m2*n2,g=m+m*n2,co;" +
  "if(dc<0.0){float h=acos(clamp(qq/c3,-1.0,1.0))/3.0,ss=cos(h),tt=sin(h)*1.7320508;" +
  "float rx=sqrt(max(0.0,-cc*(ss+tt+2.0)+m2)),ry=sqrt(max(0.0,-cc*(ss-tt+2.0)+m2)),dn=rx*ry;" +
  "co=(ry+sign(l)*rx+abs(g)/(abs(dn)>1e-6?dn:1.0)-m)*0.5;}" +
  "else{float h=2.0*m*n*sqrt(max(0.0,dc)),ss=sign(qq+h)*pow(abs(qq+h),1.0/3.0),uu=sign(qq-h)*pow(abs(qq-h),1.0/3.0);" +
  "float rx=-ss-uu-cc*4.0+2.0*m2,ry=(ss-uu)*1.7320508,rm=length(vec2(rx,ry)),sq=sqrt(max(0.0,rm-rx));" +
  "co=(ry/(sq>1e-6?sq:1.0)+(2.0*g)/(rm>1e-6?rm:1.0)-m)*0.5;}" +
  "co=clamp(co,0.0,1.0);cx=sa*co;cy=sb*sqrt(max(0.0,1.0-co*co));" +
  "d=length(vec2(px-cx,py-cy))*((px*px)/(sa*sa)+(py*py)/(sb*sb)<=1.0?-1.0:1.0);}" +
  "if(sw){float tm=cx;cx=cy;cy=tm;}" +
  "vec2 nr=vec2((cx/(ab.x*ab.x))*(c.x<0.0?-1.0:1.0),(cy/(ab.y*ab.y))*(c.y<0.0?-1.0:(c.y>0.0?1.0:0.0)));" +
  "float nl=length(nr);return vec3(d,nl>1e-6?nr/nl:vec2(1.0,0.0));}" +
  "vec4 shapeSdf(vec2 lp,float aa){" +
  "if(uShape.x>1.5){vec2 fuv=(lp+vec2(uFieldInfo.x))/max(vec2(1.0),uFieldInfo.yz);" +
  "if(fuv.x<0.0||fuv.x>1.0||fuv.y<0.0||fuv.y>1.0)return vec4(1.0,0.0,0.0,0.0);" +
  "vec4 t=texture2D(uField,fuv);vec2 nr=t.gb*2.0-1.0;float nl=length(nr);return vec4(-t.r*uFieldInfo.w,nl>1e-4?nr/nl:vec2(0.0),t.a);}" +
  "vec3 s=uShape.x>0.5?elSdf(lp,uSize):rrSdf(lp,uSize,uRadii,uShape.y);return vec4(s,clamp(0.5-s.x*aa,0.0,1.0));}" +
  "void main(){" +
  "vec2 uv=vec2(vUv.x,1.0-vUv.y);" +
  "if(uMode>0.5){" +
  "float si=uOptics.x,spr=uOptics.y,aa=uOptics.z;if(si<=0.001){gl_FragColor=vec4(0.0);return;}" +
  "vec4 s=shapeSdf(uv*uSize,aa);float cov=s.w;if(cov<=0.001){gl_FragColor=vec4(0.0);return;}" +
  "float inw=max(0.0,-s.x),dp=max(1e-3,uDepth),t=min(1.0,inw/dp);vec2 n=s.yz;" +
  "float up=max(0.0,-n.y),dn=max(0.0,n.y),lt=max(0.0,-n.x),rt=max(0.0,n.x),bv=dp/0.35,inn=0.1*si;" +
  "float ib=1.0-sm01(0.024*bv,0.19*bv,inw),db=1.0-sm01(0.13*bv,0.73*bv,inw),ra=(inw-0.45*bv)/max(0.26*bv,1e-3),rg=exp(-ra*ra);" +
  "float lin=(1.0-ib*(up+lt*0.6+rt*0.3+dn*0.15)*inn*1.5)*(1.0-db*lt*inn*0.8)*(1.0-rg*(rt*0.9+up*0.5+lt*0.4+dn*0.3)*inn*0.8);" +
  "float da=(1.0-pow(clamp(lin,0.0,1.0),1.0/2.2))*cov;" +
  "float dl=dot(n,uLight),fc=max(0.0,dl),aw=max(0.0,-dl),env=0.035+0.95*fc*fc+0.35*aw*aw;" +
  "float rf=0.1+3.0*spr,ri=max(0.35,rf*0.85),ln=1.0-sm01(0.0,rf,abs(inw-ri)),gw=exp(-inw/max(0.35,rf*1.6))*0.22;" +
  "float eb=1.0-t*t*(3.0-2.0*t),nz=sqrt(max(0.0,1.0-eb*eb*0.82)),fr=pow(1.0-nz,3.0)*0.16*(0.35+0.65*env);" +
  "float rm=(ln*1.1+gw)*env+fr,ca=sm01(0.72,0.98,1.0-t)*dn*0.07,la=clamp((rm+ca)*si,0.0,1.0)*cov;" +
  "float sm=rm+ca,wm=sm>1e-6?ca/sm:0.0;vec3 rgb=vec3(1.0,1.0-0.08*wm,1.0-0.14*wm);" +
  "gl_FragColor=vec4(rgb*la,clamp(la+da*(1.0-la),0.0,1.0));return;}" +
  "if(max(uPeaks.x,max(uPeaks.y,uPeaks.z))<=1e-4){gl_FragColor=texture2D(uSrc,mapSrc(uv));return;}" +
  "vec2 px=uv*uRes,lp=vec2(uInvA.x*px.x+uInvA.y*px.y+uInvA.z,uInvB.x*px.x+uInvB.y*px.y+uInvB.z);" +
  "vec4 s=shapeSdf(lp,1.0);float u=-s.x/max(1e-3,uDepth);" +
  "if(u<=0.0||u>=1.0){gl_FragColor=texture2D(uSrc,mapSrc(uv));return;}" +
  "float pf=pow(max(0.0,1.0-u*u*(3.0-2.0*u)),1.5);if(pf<=0.001){gl_FragColor=texture2D(uSrc,mapSrc(uv));return;}" +
  "vec2 ds=-s.yz*pf,dp=vec2(uWm.x*ds.x+uWm.z*ds.y,uWm.y*ds.x+uWm.w*ds.y),ir=1.0/uRes;" +
  "if(uChromatic>0.5){" +
  "vec4 cG=texture2D(uSrc,mapSrc(uv+dp*uPeaks.y*ir));" +
  "gl_FragColor=vec4(texture2D(uSrc,mapSrc(uv+dp*uPeaks.x*ir)).r,cG.g,texture2D(uSrc,mapSrc(uv+dp*uPeaks.z*ir)).b,cG.a);}" +
  "else gl_FragColor=texture2D(uSrc,mapSrc(uv+dp*uPeaks.y*ir));}";

let glState: GlGlassState | null = null;
let glDisabled = false;

function roundUp64(v: number): number {
  return Math.max(64, Math.ceil(v / 64) * 64);
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(gl: WebGLRenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function createLinearTexture(gl: WebGLRenderingContext): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

function ensureGl(): GlGlassState | null {
  if (glDisabled || typeof document === "undefined") return null;
  if (glState) {
    if (glState.gl.isContextLost()) {
      glState = null;
    } else {
      return glState;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const opts: WebGLContextAttributes = {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true
  };
  const gl =
    (canvas.getContext("webgl2", opts) as WebGLRenderingContext | null) ??
    (canvas.getContext("webgl", opts) as WebGLRenderingContext | null);
  if (!gl) {
    glDisabled = true;
    return null;
  }

  const blurProg = linkProgram(gl, VERT_SRC, BLUR_FRAG_SRC);
  const glassProg = linkProgram(gl, VERT_SRC, GLASS_FRAG_SRC);
  const buffer = gl.createBuffer();
  const srcTex = createLinearTexture(gl);
  const fieldTex = createLinearTexture(gl);
  const texA = createLinearTexture(gl);
  const texB = createLinearTexture(gl);
  const fboA = gl.createFramebuffer();
  const fboB = gl.createFramebuffer();

  if (!blurProg || !glassProg || !buffer || !srcTex || !fieldTex || !texA || !texB || !fboA || !fboB) {
    if (blurProg) gl.deleteProgram(blurProg);
    if (glassProg) gl.deleteProgram(glassProg);
    glDisabled = true;
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  gl.bindTexture(gl.TEXTURE_2D, fieldTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 128, 128, 0]));

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    glState = null;
  });

  const u = (prog: WebGLProgram, name: string) => gl.getUniformLocation(prog, name);
  glState = {
    canvas,
    gl,
    canvasW: 256,
    canvasH: 256,
    buffer,
    srcTex,
    fieldTex,
    fieldTexCache: new Map(),
    fboA,
    texA,
    fboB,
    texB,
    fboW: 0,
    fboH: 0,
    blurProg,
    blurPos: gl.getAttribLocation(blurProg, "aPos"),
    uBlurTex: u(blurProg, "uTex"),
    uBlurDir: u(blurProg, "uDir"),
    uBlurSigma: u(blurProg, "uSigma"),
    uBlurStep: u(blurProg, "uStep"),
    uBlurUvScale: u(blurProg, "uUvScale"),
    uBlurUvClamp: u(blurProg, "uUvClamp"),
    glassProg,
    glassPos: gl.getAttribLocation(glassProg, "aPos"),
    uMode: u(glassProg, "uMode"),
    uSrc: u(glassProg, "uSrc"),
    uField: u(glassProg, "uField"),
    uSrcUvScale: u(glassProg, "uSrcUvScale"),
    uSrcUvClamp: u(glassProg, "uSrcUvClamp"),
    uRes: u(glassProg, "uRes"),
    uSize: u(glassProg, "uSize"),
    uRadii: u(glassProg, "uRadii"),
    uShape: u(glassProg, "uShape"),
    uFieldInfo: u(glassProg, "uFieldInfo"),
    uDepth: u(glassProg, "uDepth"),
    uPeaks: u(glassProg, "uPeaks"),
    uChromatic: u(glassProg, "uChromatic"),
    uInvA: u(glassProg, "uInvA"),
    uInvB: u(glassProg, "uInvB"),
    uWm: u(glassProg, "uWm"),
    uLight: u(glassProg, "uLight"),
    uOptics: u(glassProg, "uOptics")
  };
  return glState;
}

function ensureCanvasAtLeast(st: GlGlassState, w: number, h: number): void {
  if (w <= st.canvasW && h <= st.canvasH) return;
  const nw = Math.max(st.canvasW, roundUp64(w));
  const nh = Math.max(st.canvasH, roundUp64(h));
  st.canvas.width = nw;
  st.canvas.height = nh;
  st.canvasW = nw;
  st.canvasH = nh;
}

function ensureFboAtLeast(st: GlGlassState, w: number, h: number): void {
  if (w <= st.fboW && h <= st.fboH) return;
  const nw = Math.max(st.fboW, roundUp64(w));
  const nh = Math.max(st.fboH, roundUp64(h));
  const { gl, texA, texB, fboA, fboB } = st;
  gl.bindTexture(gl.TEXTURE_2D, texA);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, nw, nh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fboA);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texA, 0);

  gl.bindTexture(gl.TEXTURE_2D, texB);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, nw, nh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fboB);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texB, 0);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  st.fboW = nw;
  st.fboH = nh;
}

function bindQuad(gl: WebGLRenderingContext, buffer: WebGLBuffer, aPos: number): void {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
}

function applyGaussianBlur(
  st: GlGlassState,
  rw: number,
  rh: number,
  sigma: number
): { tex: WebGLTexture; uvScaleX: number; uvScaleY: number; minU: number; minV: number; maxU: number; maxV: number } {
  const { gl, fboA, texA, fboB, texB, srcTex, buffer } = st;
  const down = sigma > 3.0 ? Math.max(0.125, Math.min(1, 3.0 / sigma)) : 1;
  const bw = Math.max(2, Math.round(rw * down));
  const bh = Math.max(2, Math.round(rh * down));
  const effSigma = Math.max(0.4, sigma * down);

  ensureFboAtLeast(st, bw, bh);
  gl.useProgram(st.blurProg);
  bindQuad(gl, buffer, st.blurPos);
  gl.viewport(0, 0, bw, bh);
  gl.uniform1i(st.uBlurTex, 0);
  gl.activeTexture(gl.TEXTURE0);

  const passes: Array<{ s: number; step: number }> = [];
  if (effSigma <= 3.5) {
    passes.push({ s: effSigma, step: 1.0 });
  } else {
    passes.push({ s: 3.5, step: 1.0 });
    const rem = Math.sqrt(Math.max(0.1, effSigma * effSigma - 12.25));
    passes.push({ s: rem, step: Math.max(1.0, rem / 2.4) });
  }

  const uvScaleX = bw / st.fboW;
  const uvScaleY = bh / st.fboH;
  const halfU = 0.5 / st.fboW;
  const halfV = 0.5 / st.fboH;
  const maxU = Math.max(halfU, (bw - 0.5) / st.fboW);
  const maxV = Math.max(halfV, (bh - 0.5) / st.fboH);

  for (let i = 0; i < passes.length; i++) {
    const pass = passes[i];
    gl.uniform1f(st.uBlurSigma, pass.s);
    gl.uniform1f(st.uBlurStep, pass.step);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fboA);
    if (i === 0) {
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.uniform2f(st.uBlurUvScale, 1, 1);
      gl.uniform4f(st.uBlurUvClamp, 0, 0, 1, 1);
      gl.uniform2f(st.uBlurDir, 1 / bw, 0);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, texB);
      gl.uniform2f(st.uBlurUvScale, uvScaleX, uvScaleY);
      gl.uniform4f(st.uBlurUvClamp, halfU, halfV, maxU, maxV);
      gl.uniform2f(st.uBlurDir, 1 / st.fboW, 0);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fboB);
    gl.bindTexture(gl.TEXTURE_2D, texA);
    gl.uniform2f(st.uBlurUvScale, uvScaleX, uvScaleY);
    gl.uniform4f(st.uBlurUvClamp, halfU, halfV, maxU, maxV);
    gl.uniform2f(st.uBlurDir, 0, 1 / st.fboH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex: texB, uvScaleX, uvScaleY, minU: halfU, minV: halfV, maxU, maxV };
}

function uploadShapeUniforms(
  st: GlGlassState,
  analytic: AnalyticShape | null,
  pathField: PackedPathField | null,
  w: number,
  h: number
): void {
  const { gl } = st;
  if (analytic) {
    if (analytic.kind === "ellipse") {
      gl.uniform4f(st.uRadii, 0, 0, 0, 0);
      gl.uniform2f(st.uShape, 1, 0);
    } else {
      const [tl, tr, br, bl] = analytic.radii;
      gl.uniform4f(st.uRadii, tl, tr, br, bl);
      gl.uniform2f(st.uShape, 0, analytic.smoothing);
    }
    gl.uniform4f(st.uFieldInfo, 0, 1, 1, 1);
  } else if (pathField) {
    gl.activeTexture(gl.TEXTURE1);
    let tex = st.fieldTexCache.get(pathField.data);
    if (tex) {
      st.fieldTexCache.delete(pathField.data);
      st.fieldTexCache.set(pathField.data, tex);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    } else {
      tex = createLinearTexture(gl) ?? st.fieldTex;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        pathField.w,
        pathField.h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pathField.data
      );
      if (tex !== st.fieldTex) {
        if (st.fieldTexCache.size >= 16) {
          const oldestKey = st.fieldTexCache.keys().next().value;
          if (oldestKey !== undefined) {
            const oldestTex = st.fieldTexCache.get(oldestKey);
            st.fieldTexCache.delete(oldestKey);
            if (oldestTex) gl.deleteTexture(oldestTex);
          }
        }
        st.fieldTexCache.set(pathField.data, tex);
      }
    }
    gl.uniform4f(st.uRadii, 0, 0, 0, 0);
    gl.uniform2f(st.uShape, 2, 0);
    gl.uniform4f(st.uFieldInfo, pathField.pad, w + pathField.pad * 2, h + pathField.pad * 2, pathField.range);
  } else {
    gl.uniform4f(st.uRadii, 0, 0, 0, 0);
    gl.uniform2f(st.uShape, 0, 0);
    gl.uniform4f(st.uFieldInfo, 0, 1, 1, 1);
  }
}

export function releaseLiquidGlassGl(): void {
  if (!glState) return;
  const { gl, buffer, srcTex, fieldTex, fieldTexCache, texA, texB, fboA, fboB, blurProg, glassProg } = glState;
  try {
    for (const tex of fieldTexCache.values()) gl.deleteTexture(tex);
    fieldTexCache.clear();
    gl.deleteTexture(srcTex);
    gl.deleteTexture(fieldTex);
    gl.deleteTexture(texA);
    gl.deleteTexture(texB);
    gl.deleteFramebuffer(fboA);
    gl.deleteFramebuffer(fboB);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(blurProg);
    gl.deleteProgram(glassProg);
  } catch {
  }
  glState = null;
}

export interface GlGlassBackdropParams {
  srcCanvas: HTMLCanvasElement;
  rw: number;
  rh: number;
  w: number;
  h: number;
  frostPx: number;
  analytic: AnalyticShape | null;
  pathField: PackedPathField | null;
  depth: number;
  peakR: number;
  peakG: number;
  peakB: number;
  chromatic: boolean;
  inv: Matrix2D;
  wm: Matrix2D;
  tileOriginX: number;
  tileOriginY: number;
  tx0: number;
  ty0: number;
  worldScale: number;
  refractScale: number;
}

export function renderLiquidGlassBackdropGl(p: GlGlassBackdropParams): HTMLCanvasElement | null {
  const st = ensureGl();
  if (!st) return null;
  ensureCanvasAtLeast(st, p.rw, p.rh);
  const { canvas, gl, srcTex, buffer } = st;

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, srcTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.srcCanvas);

  const scaledFrost = p.frostPx * p.refractScale;
  const blurred = scaledFrost >= 0.25 ? applyGaussianBlur(st, p.rw, p.rh, scaledFrost) : null;

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.disable(gl.SCISSOR_TEST);
  gl.viewport(0, st.canvasH - p.rh, p.rw, p.rh);
  gl.useProgram(st.glassProg);
  bindQuad(gl, buffer, st.glassPos);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, blurred ? blurred.tex : srcTex);
  gl.uniform1f(st.uMode, 0);
  gl.uniform1i(st.uSrc, 0);
  gl.uniform1i(st.uField, 1);
  if (blurred) {
    gl.uniform2f(st.uSrcUvScale, blurred.uvScaleX, blurred.uvScaleY);
    gl.uniform4f(st.uSrcUvClamp, blurred.minU, blurred.minV, blurred.maxU, blurred.maxV);
  } else {
    gl.uniform2f(st.uSrcUvScale, 1, 1);
    gl.uniform4f(st.uSrcUvClamp, 0, 0, 1, 1);
  }

  uploadShapeUniforms(st, p.analytic, p.pathField, p.w, p.h);

  const invScale = 1 / Math.max(1e-4, p.worldScale * p.refractScale);
  const wx0 = p.tileOriginX + p.tx0 / Math.max(1e-4, p.worldScale);
  const wy0 = p.tileOriginY + p.ty0 / Math.max(1e-4, p.worldScale);
  const effScale = p.worldScale * p.refractScale;

  gl.uniform2f(st.uRes, p.rw, p.rh);
  gl.uniform2f(st.uSize, p.w, p.h);
  gl.uniform1f(st.uDepth, p.depth);
  gl.uniform3f(st.uPeaks, p.peakR, p.peakG, p.peakB);
  gl.uniform1f(st.uChromatic, p.chromatic ? 1 : 0);
  gl.uniform3f(st.uInvA, p.inv.a * invScale, p.inv.c * invScale, p.inv.a * wx0 + p.inv.c * wy0 + p.inv.e);
  gl.uniform3f(st.uInvB, p.inv.b * invScale, p.inv.d * invScale, p.inv.b * wx0 + p.inv.d * wy0 + p.inv.f);
  gl.uniform4f(st.uWm, p.wm.a * effScale, p.wm.b * effScale, p.wm.c * effScale, p.wm.d * effScale);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
}

export interface GlGlassOpticsParams {
  ow: number;
  oh: number;
  w: number;
  h: number;
  aaScale: number;
  analytic: AnalyticShape | null;
  pathField: PackedPathField | null;
  depth: number;
  lx: number;
  ly: number;
  intensity: number;
  spread: number;
}

export function renderLiquidGlassOpticsGl(p: GlGlassOpticsParams): HTMLCanvasElement | null {
  const st = ensureGl();
  if (!st) return null;
  ensureCanvasAtLeast(st, p.ow, p.oh);
  const { canvas, gl, buffer } = st;

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const vy = st.canvasH - p.oh;
  gl.viewport(0, vy, p.ow, p.oh);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, vy, p.ow, p.oh);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.disable(gl.SCISSOR_TEST);

  gl.useProgram(st.glassProg);
  bindQuad(gl, buffer, st.glassPos);
  gl.uniform1f(st.uMode, 1);
  gl.uniform1i(st.uField, 1);

  uploadShapeUniforms(st, p.analytic, p.pathField, p.w, p.h);

  gl.uniform2f(st.uSize, p.w, p.h);
  gl.uniform1f(st.uDepth, p.depth);
  gl.uniform2f(st.uLight, p.lx, p.ly);
  gl.uniform3f(st.uOptics, p.intensity, p.spread, p.aaScale);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
}

export function renderBackdropBlurGl(
  srcCanvas: TexImageSource,
  rw: number,
  rh: number,
  blurPx: number
): HTMLCanvasElement | null {
  const st = ensureGl();
  if (!st || rw < 2 || rh < 2 || blurPx < 0.25) return null;
  ensureCanvasAtLeast(st, rw, rh);
  const { canvas, gl, srcTex, buffer } = st;

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, srcTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);

  const blurred = applyGaussianBlur(st, rw, rh, Math.max(0.4, blurPx * 0.5));

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.disable(gl.SCISSOR_TEST);
  gl.viewport(0, st.canvasH - rh, rw, rh);
  gl.useProgram(st.glassProg);
  bindQuad(gl, buffer, st.glassPos);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, blurred.tex);
  gl.uniform1f(st.uMode, 0);
  gl.uniform1i(st.uSrc, 0);
  gl.uniform2f(st.uSrcUvScale, blurred.uvScaleX, blurred.uvScaleY);
  gl.uniform4f(st.uSrcUvClamp, blurred.minU, blurred.minV, blurred.maxU, blurred.maxV);
  gl.uniform3f(st.uPeaks, 0, 0, 0);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
}
