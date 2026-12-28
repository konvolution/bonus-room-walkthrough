export const vertex = `#version 300 es
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
uniform vec3 eye, right, up, forward;
uniform vec2 lens, rugScale, rugCenter;
uniform vec4 crop, rugBounds;
uniform bool remap;
uniform vec3 curtainSpan;
uniform float curtain;
uniform int curtainPart;
out vec3 world, normal;
out vec2 uv;

void main(){
  world=aPosition;
  world.xz=rugCenter+(world.xz-rugCenter)*rugScale;
  normal=aNormal;
  float left=curtainSpan.x,rightEdge=curtainSpan.y,panel=curtainSpan.z;
  bool eyelet=curtainPart==2&&abs(aPosition.x-4.67)<.006&&
              aPosition.y>2.16&&aPosition.z>=left&&aPosition.z<=rightEdge;
  if(curtainPart==1||eyelet){
    bool farPanel=world.z>(left+rightEdge)*.5;
    float edge=farPanel?rightEdge:left;
    float distanceFromEdge=world.z-edge;
    if(eyelet){
      float slot=panel/8.;
      distanceFromEdge=sign(distanceFromEdge)*(floor(abs(distanceFromEdge)/slot)+.5)*slot;
    }
    float extension=((rightEdge-left)*.5+.010)/panel-1.;
    world.z+=distanceFromEdge*extension*curtain;
    if(curtainPart==1)world.x=mix(world.x,4.697+(world.x-4.697)*.68,curtain);
  }
  vec2 coordinates=remap?(aPosition.xz-rugBounds.xy)/rugBounds.zw:aUV;
  uv=mix(crop.xy,crop.zw,coordinates);
  if(curtainPart==1){
    float panelStart=aPosition.z>(left+rightEdge)*.5?rightEdge-panel:left;
    uv=clamp(vec2((aPosition.z-panelStart)/panel,(aUV.y-.24)/.56),0.,1.);
  }
  vec3 delta=world-eye;
  float depth=dot(delta,forward);
  gl_Position=vec4(dot(delta,right)*lens.x,dot(delta,up)*lens.y,1.0008*depth-.05,depth);
}`;

export const fragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec3 world, normal;
in vec2 uv;
uniform sampler2D surface, baseLight;
uniform sampler3D volume;
uniform vec3 eye, tint;
uniform int kind;
uniform float curtain;
out vec4 color;
float sat(float x){return clamp(x,0.,1.);}

void main(){
  vec3 p=world;
  vec3 n=normalize(normal);
  if(dot(n,eye-p)<0.)n=-n;
  vec3 site=(p+n*.046)/vec3(4.85,2.33,3.65);
  vec2 baked=texture(volume,site).rg;
  vec3 dx=vec3(.014,0,0),dz=vec3(0,0,.018);
  baked.x=.36*baked.x+.16*(texture(volume,site+dx).r+texture(volume,site-dx).r+
                            texture(volume,site+dz).r+texture(volume,site-dz).r);
  if(p.y<.012&&n.y>.7)baked=texture(baseLight,site.xz).rg;
  vec3 win=vec3(4.86,1.32,1.91)-p;
  float d=length(win);
  vec3 l=win/max(.01,d);
  float light=baked.x*(.28+.72*sat(dot(n,l)))/(1.+.11*d*d);
  float ao=smoothstep(.24,1.,baked.y);
  vec2 tex=uv;
  if(kind==9){
    vec3 q=vec3(tex,1);
    tex=vec2(dot(q,vec3(.66892224,.54823086,-.003)),dot(q,vec3(-.11530242,.99081044,.136)))/
        dot(q,vec3(-.10010508,.8174362,1));
    tex.x=max(tex.x,.002);
  }
  vec3 base=texture(surface,tex).rgb*tint;
  if(kind==6)base=mix(base,vec3(.99,.87,.74),.365);
  vec3 ambient=mix(vec3(.96,.89,.80),vec3(1.02,1,.97),sat(n.y*.55+.55));
  vec3 c=pow(max(base*(ambient*(.57+.32*ao)+light*vec3(.48,.48,.51))*(.69+.31*ao),.0001),vec3(.87));
  if(kind==5)c=mix(base,vec3(.99),.09)*(.78+.14*ao+.07*light+.07*abs(n.x));
  if(kind==1)c+=.2*pow(sat(dot(n,normalize(l+normalize(eye-p)))),18.);
  if(kind==7){
    vec3 ray=reflect(normalize(p-eye),n);
    vec3 wall=mix(vec3(.28,.30,.32),vec3(.68,.71,.73),smoothstep(-.25,.38,ray.y));
    float horizon=1.-smoothstep(.02,.23,abs(ray.y+.035));
    c=wall*(1.-.42*horizon)+smoothstep(.80,.98,ray.x)*.49;
    c+=.20*pow(sat(ray.y),7.)+.39*pow(sat(dot(ray,normalize(vec3(-.26,.32,-.91)))),24.);
    c+=.15*pow(1.-sat(dot(n,normalize(eye-p))),4.);
  }
  if(kind==2)c=base*1.25;
  if(kind==4)c*=.95+.1*fract(52.982*fract(dot(floor(p.xz*440.),vec2(.06711,.005837))));
  if(p.z<0.){
    float hall=.84+.095*sin(3.*p.z)+.085*n.y;
    c=mix(c,base*hall*vec3(1.02,.99,.95),sat(-p.z*1.9));
  }
  if(kind==8&&p.z<.04&&p.x>2.18&&p.x<3.97){
    c=min(c,1.)*mix(.80,1.02,sat(.5+.56*n.y+.32*n.x))*(p.z<-.053?.92:1.);
  }
  if(p.z<0.&&p.x<1.031){
    float side=smoothstep(0.,.19,min(p.x,1.03-p.x));
    c*=mix(1.,(.89+.13*n.y-.04*n.x)*(.84+.16*side),smoothstep(0.,.16,-p.z)*(1.-smoothstep(.02,.28,p.y)));
  }
  float interior=1.-smoothstep(-.25,.30,-p.z);
  c*=mix(1.,.81,curtain*interior);
  if(kind==5)c+=.05*curtain;
  color=vec4(c,1.);
}`;

export const skyVertex = `#version 300 es
out vec2 ndc;
void main(){
  ndc=vec2((gl_VertexID==1)?3.:-1.,(gl_VertexID==2)?3.:-1.);
  gl_Position=vec4(ndc,0.99999,1.);
}`;

export const skyFragment = `#version 300 es
precision highp float;
in vec2 ndc;
uniform sampler2D garden;
uniform vec3 right, up, forward;
uniform vec2 lens;
out vec4 color;
void main(){
  vec3 dir=normalize(forward+right*ndc.x/lens.x+up*ndc.y/lens.y);
  color=texture(garden,vec2(.5-atan(dir.z,dir.x)/6.283185,.5+asin(dir.y)/3.141593));
}`;

