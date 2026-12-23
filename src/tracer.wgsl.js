// The whole renderer: one product, one paper backdrop, up to four soft boxes.
// Rays live in studio space. The product turns by rotating the ray, so spinning it never rebuilds anything.
export const TRACE = /* wgsl */`
struct Light { c:vec4f, u:vec4f, v:vec4f, n:vec4f, e:vec4f }            // centre, half sides, facing, colour; c.w = area
struct Uni {
  size:vec2u, rows:vec2u, n:u32, seed:u32, bounces:u32, lights:u32,
  eye:vec4f, cx:vec4f, cy:vec4f, cz:vec4f,                              // camera; cx, cy scaled by the lens; cz.w = pixel angle
  turn:vec4f,                                                           // cos, sin, room light, floor gloss
  paper:vec4f,                                                          // backdrop colour as the product sees it
  L:array<Light,4>,
}
@group(0) @binding(0) var<uniform> U:Uni;
@group(0) @binding(1) var<storage,read> nodes:array<vec4f>;
@group(0) @binding(2) var<storage,read> tris:array<vec4f>;              // corner + material, edge 1, edge 2
@group(0) @binding(3) var<storage,read> verts:array<vec4u>;             // normal, uv, colour for each corner
@group(0) @binding(4) var<storage,read> mats:array<vec4f>;
@group(0) @binding(5) var<storage,read_write> film:array<vec4f>;        // 2 per pixel: product, backdrop
@group(0) @binding(6) var srgbTex:texture_2d_array<f32>;
@group(0) @binding(7) var dataTex:texture_2d_array<f32>;
@group(0) @binding(8) var smp:sampler;
@group(0) @binding(9) var<storage,read_write> albs:array<vec4f>;        // plain colour and direction of what each pixel sees, for the cleaner
@group(0) @binding(10) var<storage,read_write> nors:array<vec4f>;
const PI=3.14159265; const FAR=1e8; const MS=16u;

var<private> st:u32; var<private> px:u32; var<private> dim:u32;
fn pcg()->u32{ st=st*747796405u+2891336453u; let w=((st>>((st>>28u)+4u))^st)*277803737u; return (w>>22u)^w; }
fn rn()->f32{ return f32(pcg()>>8u)/16777216.; }
// Each pixel walks an evenly spread sequence from its own random start: far less grain than plain random numbers.
fn q2()->vec2f{
  let keep=st; st=px+dim*7919u; pcg(); let h=vec2f(rn(),rn()); st=keep;
  var g=vec2f(.5385972572,.8812714616);
  switch(dim%6u){ case 0u{g=vec2f(.7548776662,.5698402909);} case 1u{g=vec2f(.8191725134,.6710436067);} case 2u{g=vec2f(.5497004779,.8566748838);} case 3u{g=vec2f(.7338918566,.6287067210);} case 4u{g=vec2f(.8566748839,.7338918567);} default{} }
  dim++; return fract(h+f32(U.n)*g);
}
fn turnIn(v:vec3f)->vec3f{ return vec3f(U.turn.x*v.x-U.turn.y*v.z, v.y, U.turn.y*v.x+U.turn.x*v.z); }
fn turnOut(v:vec3f)->vec3f{ return vec3f(U.turn.x*v.x+U.turn.y*v.z, v.y, -U.turn.y*v.x+U.turn.x*v.z); }
fn lum(c:vec3f)->f32{ return dot(c,vec3f(.2126,.7152,.0722)); }

struct Hit { t:f32, tri:i32, uv:vec2f, side:f32 }
fn slab(lo:vec3f,hi:vec3f,ro:vec3f,iv:vec3f,best:f32)->f32{
  let a=(lo-ro)*iv; let b=(hi-ro)*iv; let mn=min(a,b); let mx=max(a,b);
  let n=max(max(mn.x,mn.y),max(mn.z,0.)); let f=min(min(mx.x,mx.y),min(mx.z,best)); return select(FAR,n,n<=f);
}
var<private> stackN:array<u32,32>; var<private> stackD:array<f32,32>; var<private> through:vec3f;
// shadow=false finds the nearest surface. shadow=true only asks whether light gets past; glass lets most of it through.
fn trace(ro0:vec3f,rd0:vec3f,tmax:f32,shadow:bool)->Hit{
  let ro=turnIn(ro0); let rd=turnIn(rd0); let iv=1./select(rd,vec3f(1e-9),abs(rd)<vec3f(1e-9));
  var h=Hit(tmax,-1,vec2f(0.),1.); through=vec3f(1.); var sp=0u; var nd=0u; var a=nodes[0]; var b=nodes[1];
  if(slab(a.xyz,b.xyz,ro,iv,tmax)>=FAR){ return h; }
  for(var guard=0u;guard<900u;guard++){
    var pop=true;
    if(a.w>.5){
      let s=u32(b.w); let e=s+u32(a.w);
      for(var i=s;i<e;i++){
        let A=tris[i*3u]; let E1=tris[i*3u+1u].xyz; let E2=tris[i*3u+2u].xyz;
        let P=cross(rd,E2); let dt=dot(E1,P); let S=ro-A.xyz; let u=dot(S,P)/dt; let Q=cross(S,E1); let v=dot(rd,Q)/dt; let t=dot(E2,Q)/dt;
        if(u>=0.&&v>=0.&&u+v<=1.&&t>0.&&t<h.t){
          if(shadow){
            let clear=tris[i*3u+1u].w;
            if(clear<=0.){ through=vec3f(0.); h.tri=i32(i); return h; }
            through*=mix(vec3f(1.),mats[u32(A.w)*MS].rgb,.5)*clear;
          }else{ h=Hit(t,i32(i),vec2f(u,v),select(-1.,1.,dt>0.)); }
        }
      }
    }else{
      let l=nd+1u; let r=u32(b.w); let a0=nodes[l*2u]; let a1=nodes[l*2u+1u]; let b0=nodes[r*2u]; let b1=nodes[r*2u+1u];
      let ta=slab(a0.xyz,a1.xyz,ro,iv,h.t); let tb=slab(b0.xyz,b1.xyz,ro,iv,h.t);
      if(ta<FAR||tb<FAR){
        pop=false; let left=ta<=tb;
        if(ta<FAR&&tb<FAR&&sp<32u){ stackN[sp]=select(l,r,left); stackD[sp]=select(ta,tb,left); sp++; }
        if(left){ a=a0; b=a1; nd=l; }else{ a=b0; b=b1; nd=r; }
      }
    }
    if(pop){
      var got=false; while(sp>0u){ sp--; if(stackD[sp]<h.t){ got=true; break; } }
      if(!got){ break; } nd=stackN[sp]; a=nodes[nd*2u]; b=nodes[nd*2u+1u];
    }
  }
  return h;
}

// Soft boxes are brighter in the middle, like a lamp behind cloth. That gradient is what makes metal look like metal.
fn glow(q:vec2f)->f32{ let e=smoothstep(vec2f(1.),vec2f(.45),abs(q)); return 1.75*(1.15-.6*dot(q,q)*.5)*e.x*e.y; }
fn room(d:vec3f)->vec3f{ let back=smoothstep(.1,.75,-d.z); return U.turn.z*mix(vec3f(.35+.65*max(d.y,0.)),U.paper.rgb*1.6,back); }
struct Lit { e:vec3f, dir:vec3f, dist:f32, pdf:f32 }
fn sampleLight(p:vec3f,pick:u32,xi:vec2f)->Lit{
  let l=U.L[pick]; let q=xi*2.-1.; let d=l.c.xyz+l.u.xyz*q.x+l.v.xyz*q.y-p; let d2=dot(d,d); let dist=sqrt(d2); let dir=d/dist; let c=-dot(dir,l.n.xyz);
  if(c<=1e-4){ return Lit(vec3f(0.),dir,dist,1.); }
  return Lit(l.e.rgb*glow(q),dir,dist,d2/(c*l.c.w*f32(U.lights)));
}
fn seeLight(ro:vec3f,rd:vec3f,tmax:f32)->vec4f{                         // colour, and the chance sampleLight had of picking this direction
  var best=tmax; var o=vec4f(0.);
  for(var i=0u;i<U.lights;i++){
    let l=U.L[i]; let c=-dot(rd,l.n.xyz); if(c<=1e-4){ continue; }
    let t=dot(ro-l.c.xyz,l.n.xyz)/c; if(t<=0.||t>=best){ continue; }
    let r=ro+rd*t-l.c.xyz; let q=vec2f(dot(r,l.u.xyz)/dot(l.u.xyz,l.u.xyz),dot(r,l.v.xyz)/dot(l.v.xyz,l.v.xyz));
    if(abs(q.x)>1.||abs(q.y)>1.){ continue; }
    best=t; o=vec4f(l.e.rgb*glow(q),t*t/(c*l.c.w*f32(U.lights)));
  }
  return o;
}

struct Surf { f0:vec3f, a:f32, diff:vec3f, cc:f32, sheen:vec3f, acc:f32, pcc:f32, ps:f32, pd:f32, pt:f32 }
fn schlick(f0:vec3f,c:f32)->vec3f{ let k=1.-c; let k2=k*k; return f0+(max(vec3f(0.),vec3f(1.)-f0))*k2*k2*k*saturate(max(f0.x,max(f0.y,f0.z))*50.); }
fn vndf(V:vec3f,a:f32,u:vec2f)->vec3f{ let v=normalize(vec3f(a*V.xy,V.z)); let ph=2.*PI*u.x; let z=(1.-u.y)*(1.+v.z)-v.z; let s=sqrt(clamp(1.-z*z,0.,1.)); let h=vec3f(s*cos(ph),s*sin(ph),z)+v; return normalize(vec3f(a*h.xy,max(1e-6,h.z))); }
fn lam(c:f32,a:f32)->f32{ let c2=c*c; return (-1.+sqrt(1.+a*a*(1.-c2)/c2))*.5; }
fn ggx(V:vec3f,L:vec3f,h:vec3f,a:f32)->vec2f{                           // reflectance without colour, and its probability
  let a2=a*a; let k=h.z*h.z*(a2-1.)+1.; let D=a2/(PI*k*k); let lv=lam(V.z,a); let ll=lam(L.z,a);
  return vec2f(D/(4.*V.z*(1.+lv+ll)), D/(4.*V.z*(1.+lv)));              // already times cos(L)
}
fn bsdf(s:Surf,V:vec3f,L:vec3f)->vec4f{
  if(L.z<=0.){ return vec4f(0.); }
  let h=normalize(V+L); let vh=max(dot(V,h),0.); var f=vec3f(0.); var p=0.; var under=1.;
  if(s.cc>0.){ let F=s.cc*schlick(vec3f(.04),vh).x; let g=ggx(V,L,h,s.acc); f+=F*g.x; p+=s.pcc*g.y; under=1.-s.cc*schlick(vec3f(.04),V.z).x; }
  let F=schlick(s.f0,vh); let g=ggx(V,L,h,s.a); f+=under*F*g.x*(1.+s.f0*s.a*.6); p+=s.ps*g.y;
  let fuzz=s.sheen*pow(1.-V.z,2.5)*.9;
  f+=under*(s.diff*(1.-max(F.x,max(F.y,F.z))*step(.001,s.diff.x+s.diff.y+s.diff.z))+fuzz)*L.z/PI; p+=s.pd*L.z/PI;
  return vec4f(f,p);
}
fn oct(e:u32)->vec3f{ let f=unpack2x16snorm(e); var n=vec3f(f,1.-abs(f.x)-abs(f.y)); let t=max(-n.z,0.); n.x+=select(t,-t,n.x>=0.); n.y+=select(t,-t,n.y>=0.); return normalize(n); }

@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
  let y=id.y+U.rows.x; if(id.x>=U.size.x||y>=U.rows.y){ return; }
  let at=(y*U.size.x+id.x)*2u; px=id.x*1973u+y*9277u*2699u+U.seed*26699u; st=px; pcg(); px=st; st+=U.n*104729u; pcg(); dim=0u;
  let j=q2(); let ndc=(vec2f(f32(id.x),f32(y))+j)/vec2f(U.size)*2.-1.;
  var ro=U.eye.xyz; var rd=normalize(U.cz.xyz+U.cx.xyz*ndc.x-U.cy.xyz*ndc.y);
  var T=vec3f(1.); var L=vec3f(0.); var wo=0.; var kind=0u; var pb=-1.; var first=true; var guide=true; var alb=vec3f(1.); var nor=vec3f(0.,1.,0.);
  var fog=vec3f(0.); var dist0=0.; let pick=(U.n+(px>>7u))%max(U.lights,1u); var real=0u;
  for(var i=0u;i<U.bounces+8u;i++){
    let h=trace(ro,rd,FAR,false); var pend=vec3f(0.); var sd=vec3f(0.,1.,0.); var sdist=0.; var so=vec3f(0.); var end=false; var nrd=rd; var nro=ro;
    if(h.tri<0){
      let tf=select(FAR,-ro.y/rd.y,rd.y<-1e-4);
      if(first){                                                        // the camera sees paper: compare its light with and without the product
        first=false; guide=false; kind=1u; if(tf>40.){ L=vec3f(1.); wo=1.; end=true; }
        else{
          // The low side light (1) skims the paper. Its long shadow would draw a line across the backdrop, so it lights only the product.
          let p=ro+rd*tf; let s=sampleLight(p,pick,q2()); let c=s.e*max(s.dir.y,0.)/(s.pdf*PI)*f32(pick!=1u); wo=lum(c); pend=vec3f(wo); sd=s.dir; sdist=s.dist; so=p+vec3f(0.,1e-3,0.); nro=so;
          let x=q2(); let r=sqrt(x.x); let d=vec3f(r*cos(2.*PI*x.y),sqrt(max(1.-x.x,0.)),r*sin(2.*PI*x.y)); let amb=lum(room(d));
          wo+=amb;
          if(U.turn.w>0.&&(U.n&1u)==1u){                                // glossy backdrop: every other pass follows the mirror image
            L+=vec3f(amb); let g=normalize(vec3f(rd.x,-rd.y,rd.z)+(vec3f(rn(),rn(),rn())-.5)*.05); let F=.04+.96*pow(1.-abs(rd.y),5.);
            T=vec3f(2.*U.turn.w*F)*wo/max(lum(U.paper.rgb),.004); nrd=g; pb=-3.;
          }else{ nrd=d; pb=-2.; }
        }
      }else if(pb==-3.){ break; }
      else if(pb==-2.){ L+=T*lum(room(rd)); break; }
      else{
        let s=seeLight(ro,rd,tf);
        if(s.a>0.){ L+=T*s.rgb*select(pb/(pb+s.a),1.,pb<0.); break; }
        if(tf<40.){
          let p=ro+rd*tf; let q=sampleLight(p,pick,q2()); pend=T*U.paper.rgb*q.e*max(q.dir.y,0.)/(q.pdf*PI); sd=q.dir; sdist=q.dist; so=p+vec3f(0.,1e-3,0.);
          L+=T*U.paper.rgb*U.turn.z*.5; end=true;
        }else{ L+=T*room(rd); break; }
      }
    }else{
      let ti=u32(h.tri); let A=tris[ti*3u]; let E1=tris[ti*3u+1u].xyz; let E2=tris[ti*3u+2u].xyz; let mi=u32(A.w)*MS;
      let v0=verts[ti*3u]; let v1=verts[ti*3u+1u]; let v2=verts[ti*3u+2u]; let bc=vec3f(1.-h.uv.x-h.uv.y,h.uv.x,h.uv.y);
      let t0=bitcast<vec2f>(v0.yz); let t1=bitcast<vec2f>(v1.yz); let t2=bitcast<vec2f>(v2.yz); let uv=t0*bc.x+t1*bc.y+t2*bc.z;
      let face=cross(E1,E2); let fl=length(face); var fn_=turnOut(face/max(fl,1e-20))*h.side; let p=ro+rd*h.t; if(first){ dist0=h.t; }
      let col=unpack4x8unorm(v0.w)*bc.x+unpack4x8unorm(v1.w)*bc.y+unpack4x8unorm(v2.w)*bc.z;
      let m0=mats[mi]; let m1=mats[mi+1u]; let m2=mats[mi+2u]; let m3=mats[mi+3u]; let m4=mats[mi+4u]; let m5=mats[mi+5u]; let m6=mats[mi+6u];
      let d1=t1-t0; let d2=t2-t0; let det=d1.x*d2.y-d1.y*d2.x;
      let lod=select(max(0.,.5*log2(max(abs(det)/max(fl,1e-20),1e-12))+log2(m6.w*(dist0+h.t*f32(!first))*U.cz.w)-.7)+f32(!first)*1.5,0.,m6.w==0.);
      var base=m0*vec4f(col.rgb,col.a); let xb=mats[mi+8u]; let yb=mats[mi+9u];
      if(xb.w>=0.){ base*=textureSampleLevel(srgbTex,smp,vec2f(dot(xb.xyz,vec3f(uv,1.)),dot(yb.xyz,vec3f(uv,1.))),i32(xb.w),lod); }
      if((m4.w==1.&&base.a<m4.z)||(m4.w==2.&&rn()>base.a)){ ro=p+rd*1e-4; continue; }
      var metal=m1.x; var rough=m1.y; let xr=mats[mi+10u]; let yr=mats[mi+11u];
      if(xr.w>=0.){ let x=textureSampleLevel(dataTex,smp,vec2f(dot(xr.xyz,vec3f(uv,1.)),dot(yr.xyz,vec3f(uv,1.))),i32(xr.w),lod); metal*=x.b; rough*=x.g; }
      var emit=m2.rgb; let xe=mats[mi+14u]; let ye=mats[mi+15u];
      if(xe.w>=0.){ emit*=textureSampleLevel(srgbTex,smp,vec2f(dot(xe.xyz,vec3f(uv,1.)),dot(ye.xyz,vec3f(uv,1.))),i32(xe.w),lod).rgb; }
      var n=normalize(turnOut(oct(v0.x)*bc.x+oct(v1.x)*bc.y+oct(v2.x)*bc.z)); if(dot(n,fn_)<0.){ n=-n; } var ns=n;
      let xn=mats[mi+12u]; let yn=mats[mi+13u];
      if(xn.w>=0.&&abs(det)>1e-14){
        let tg=turnOut((E1*d2.y-E2*d1.y)/det); let bt=turnOut((E2*d1.x-E1*d2.x)/det); let t=normalize(tg-n*dot(n,tg)); let w=select(-1.,1.,dot(cross(n,t),bt)>0.);
        let x=textureSampleLevel(dataTex,smp,vec2f(dot(xn.xyz,vec3f(uv,1.)),dot(yn.xyz,vec3f(uv,1.))),i32(xn.w),lod).xyz*2.-1.;
        ns=normalize(t*x.x*m4.y+cross(n,t)*w*x.y*m4.y*-1.*-1.+n*max(x.z,.05));
      }
      if(dot(ns,rd)>-.01){ ns=normalize(ns-rd*(dot(ns,rd)+.011)); }
      rough=clamp(rough,.03,1.); if(!first&&pb>0.){ rough=max(rough,.12); }  // after a blurry bounce, sharp glints are only noise
      let trans=m1.z*(1.-metal)*f32(m4.w!=2.); let ior=m1.w; let r0=pow((ior-1.)/(ior+1.),2.)*m6.x;
      if(h.side<0.&&any(fog>vec3f(0.))){ T*=exp(-fog*h.t); }
      var s:Surf; s.f0=mix(vec3f(min(r0,1.)),base.rgb,metal); s.a=rough*rough; s.diff=base.rgb*(1.-metal)*(1.-trans); s.cc=m2.w; s.acc=max(m4.x*m4.x,.001); s.sheen=m3.rgb;
      let tU=normalize(select(cross(ns,vec3f(0.,0.,1.)),cross(ns,vec3f(1.,0.,0.)),abs(ns.z)>.9)); let bU=cross(ns,tU);
      let V=vec3f(dot(-rd,tU),dot(-rd,bU),max(dot(-rd,ns),2e-3)); let Fv=schlick(s.f0,V.z);
      s.pcc=s.cc*schlick(vec3f(.04),V.z).x; s.ps=max(lum(Fv),.08*step(.0001,lum(Fv))); s.pd=lum(s.diff+s.sheen*.5); s.pt=trans*(1.-lum(Fv))*max(lum(base.rgb),.2); let sum=max(s.pcc+s.ps+s.pd+s.pt,1e-6);
      s.pcc/=sum; s.ps/=sum; s.pd/=sum; s.pt/=sum;
      L+=T*emit; if(first){ first=false; kind=0u; }
      // Clear glass is not the subject: guide the cleaner with what is behind it, so dials and labels stay sharp.
      if(guide&&!(m1.z>.5&&metal<.5&&m6.y<=0.&&s.a<.05)){ guide=false; alb=clamp(mix(s.diff+trans*.8+s.sheen*.3,s.f0,max(metal,.04)),vec3f(0.),vec3f(1.)); nor=ns; }
      real++; if(real>U.bounces){ break; }
      nro=p+fn_*1e-4; let glassInside=trans>0.&&m6.y>0.&&h.side<0.;
      if(!glassInside){
        let q=sampleLight(p,pick,q2()); let l=vec3f(dot(q.dir,tU),dot(q.dir,bU),dot(q.dir,ns));
        if(l.z>0.&&dot(q.dir,fn_)>0.){ let f=bsdf(s,V,l); pend=T*f.rgb*q.e/(q.pdf+f.a); sd=q.dir; sdist=q.dist; so=nro; }
      }
      let x=q2(); var r=rn(); var l:vec3f;
      if(glassInside||r<s.pt){                                          // light passing through
        let hh=vndf(V,s.a,x); let vh=max(dot(V,hh),0.);
        if(m6.y<=0.){                                                   // thin sheet: straight on, slightly blurred
          let w=reflect(-V,hh); nrd=normalize(tU*w.x+bU*w.y-ns*abs(w.z)); if(s.a<.02){ nrd=rd; } nro=p-fn_*1e-4; T*=base.rgb*trans*(1.-schlick(s.f0,V.z))/s.pt; pb=-1.;
        }else{
          let eta=select(1./ior,ior,h.side<0.); let k=1.-eta*eta*(1.-vh*vh); var F=1.;
          if(k>0.){ let ct=sqrt(k); let r1=(eta*vh-ct)/(eta*vh+ct); let r2=(vh-eta*ct)/(vh+eta*ct); F=.5*(r1*r1+r2*r2); }
          if(glassInside&&rn()<F){ let w=reflect(-V,hh); nrd=normalize(tU*w.x+bU*w.y+ns*abs(w.z)); }
          else{ let w=refract(-V,hh,eta); nrd=normalize(tU*w.x+bU*w.y+ns*w.z); nro=p-fn_*1e-4; T*=base.rgb; if(!glassInside){ T*=trans*(1.-schlick(s.f0,V.z))/s.pt; fog=m5.rgb; }else{ fog=vec3f(0.); } }
          pb=-1.;
        }
      }else{
        r=(r-s.pt)/max(1.-s.pt,1e-6)*(s.pcc+s.ps+s.pd);
        if(r<s.pcc){ l=reflect(-V,vndf(V,s.acc,x)); }
        else if(r<s.pcc+s.ps){ l=reflect(-V,vndf(V,s.a,x)); }
        else{ let rr=sqrt(x.x); l=vec3f(rr*cos(2.*PI*x.y),rr*sin(2.*PI*x.y),sqrt(max(1.-x.x,0.))); }
        let f=bsdf(s,V,l); nrd=normalize(tU*l.x+bU*l.y+ns*l.z);
        if(f.a<=0.||dot(nrd,fn_)<=0.){ end=true; }else{ T*=f.rgb/f.a; pb=f.a; }
      }
      if(real>2u){ let c=min(max(T.x,max(T.y,T.z)),.95); if(rn()>c){ end=true; }else{ T/=c; } }
    }
    if(max(pend.x,max(pend.y,pend.z))>1e-5){ _=trace(so,sd,sdist-2e-3,true); L+=pend*through; }
    if(end){ break; }
    ro=nro; rd=nrd;
  }
  if(!(L.x+L.y+L.z<1e6)){ L=vec3f(0.); }
  let keep=f32(U.n>0u);
  if(kind==0u){ L*=min(1.,10./max(max(L.x,L.y),max(L.z,1e-6))); film[at]=film[at]*keep+vec4f(L,1.); film[at+1u]=film[at+1u]*keep; }
  else{ if(pb!=-3.&&U.turn.w>0.){ L=min(L,vec3f(60.*wo)); } film[at]=film[at]*keep; film[at+1u]=film[at+1u]*keep+vec4f(L,wo); alb=vec3f(1.); }
  albs[at/2u]=albs[at/2u]*keep+vec4f(alb,1.); nors[at/2u]=nors[at/2u]*keep+vec4f(nor,1.);
}`;

// Puts the product on the backdrop. The backdrop stays exactly the colour you asked for; only the shadow touches it.
export const DEVELOP = /* wgsl */`
struct Dev { size:vec2u, mode:u32, passes:u32, paper:vec4f, edge:vec4f, exposure:vec4f }
@group(0) @binding(0) var<uniform> D:Dev;
@group(0) @binding(1) var<storage,read> film:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> col:array<vec4f>;
@group(0) @binding(3) var<storage,read_write> alb:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> nor:array<vec4f>;
// Khronos PBR Neutral: made for product pictures, keeps the product's own colours.
fn neutral(c0:vec3f)->vec3f{ var c=c0; let x=min(c.r,min(c.g,c.b)); c-=select(.04,x-6.25*x*x,x<.08); let p=max(c.r,max(c.g,c.b)); if(p<.76){ return c; } let d=.24; let np=1.-d*d/(p+d-.76); c*=np/p; let g=1.-1./(.15*(p-np)+1.); return mix(c,vec3f(np),g); }
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=D.size)){ return; } let i=id.y*D.size.x+id.x; let P=film[i*2u]; let F=film[i*2u+1u];
  let cov=P.a/f32(D.passes); let uv=(vec2f(id.xy)+.5)/vec2f(D.size)-vec2f(.5,.46); let r=length(uv*vec2f(f32(D.size.x)/f32(D.size.y),1.));
  var paper=mix(D.paper.rgb,D.edge.rgb,smoothstep(.12,.95,r)); if(D.mode==1u){ paper=vec3f(1.); } if(D.mode==2u){ paper=vec3f(0.); }
  let shade=select(vec3f(1.),F.rgb/max(F.a,1e-6),F.a>0.); let s=pow(min(shade,vec3f(60.)),vec3f(D.exposure.y));
  let prod=neutral(P.rgb/max(P.a,1.)*D.exposure.x);
  let floor_=select(paper*s,neutral(paper*s),D.mode==0u&&max(s.r,max(s.g,s.b))>1.3);
  col[i]=vec4f(prod*cov+floor_*(1.-cov),1.); alb[i]/=alb[i].a; nor[i]/=nor[i].a;
}`;

// A small cleaner for machines where the neural one is too slow: averages nearby pixels that belong to the same surface.
export const SMOOTH = /* wgsl */`
struct Sm { size:vec2u, step:i32, last:u32, sigma:f32 }
@group(0) @binding(0) var<uniform> S:Sm;
@group(0) @binding(1) var<storage,read> src:array<vec4f>;
@group(0) @binding(2) var<storage,read> alb:array<vec4f>;
@group(0) @binding(3) var<storage,read> nor:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> dst:array<vec4f>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=S.size)){ return; } let p=vec2i(id.xy); let m=vec2i(S.size); let i=p.y*m.x+p.x; let c=src[i].rgb; let a=alb[i].rgb; let n=nor[i].xyz; let base=a+.02;
  var w=1.; var sum=c/base; let K=array<f32,3>(.375,.25,.0625);
  for(var y=-2;y<=2;y++){ for(var x=-2;x<=2;x++){ if(x==0&&y==0){ continue; } let q=p+vec2i(x,y)*S.step; if(any(q<vec2i(0))||any(q>=m)){ continue; }
    let j=q.y*m.x+q.x; let d=src[j].rgb; let da=alb[j].rgb-a; let dn=nor[j].xyz-n; let dc=d/(alb[j].rgb+.02)-c/base;
    let k=K[abs(x)]*K[abs(y)]*7.11*exp(-dot(da,da)*300.-dot(dn,dn)*30.-dot(dc,dc)/(S.sigma*S.sigma)); w+=k; sum+=k*d/(alb[j].rgb+.02); } }
  dst[i]=vec4f(sum/w*base,1.);
}`;
