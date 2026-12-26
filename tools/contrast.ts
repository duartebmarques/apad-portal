// tools/contrast.ts — the eye's minimum on a page as it is drawn (WCAG 2.2: 1.4.3 text 4.5:1, 1.4.11 the edge of a field or a
// choice 3:1), for the tour (every shot) and uicheck. The page itself is measured, so a colour that is right in the sheet but stands
// on the wrong ground is found. Not measured: the terminal (Claude Code's own colours), pictures. The drawing of the Work page: PATH, below.
const MEASURE = `const bad=new Set(),px=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  const rgb=(s)=>{const m=/^rgba?\\(([^)]+)\\)$/.exec(s);if(m){const v=m[1].split(/[ ,/]+/).map(Number);return [v[0],v[1],v[2],v.length>3?v[3]:1]}px.clearRect(0,0,1,1);px.fillStyle=s;px.fillRect(0,0,1,1);const d=px.getImageData(0,0,1,1).data;return [d[0],d[1],d[2],d[3]/255]};
  const mix=(f,b,a=f[3])=>[0,1,2].map((i)=>f[i]*a+b[i]*(1-a)).concat(1),lum=(c)=>{const f=(v)=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])},ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
  const ground=(e)=>{const l=[];for(let a=e;a;a=a.parentElement){const c=rgb(getComputedStyle(a).backgroundColor);if(c[3]>0){l.push(c);if(c[3]===1)break}if(a.matches('dialog'))break}return l.reverse().reduce((b,c)=>mix(c,b),rgb(getComputedStyle(document.documentElement).backgroundColor))};
  const solid=(e)=>{let o=1;for(let a=e;a;a=a.parentElement)o*=Number(getComputedStyle(a).opacity);return o},top=[...document.querySelectorAll('dialog[open]')].pop();`;
export const CONTRAST = `(()=>{${MEASURE}
  const say=(what,q,e)=>bad.add(what+' '+q.toFixed(2)+': '+((e.closest('[id]')||{}).id||'')+' '+(e.className&&e.className.baseVal===undefined?e.className:e.tagName)+' "'+(e.textContent||e.placeholder||'').trim().slice(0,30)+'"');
  for(const e of (top||document.body).querySelectorAll('*')){if(e.closest('.xterm,svg,iframe,#panel.behind')||!e.checkVisibility({visibilityProperty:true,opacityProperty:true}))continue;const s=getComputedStyle(e),r=e.getBoundingClientRect();if(!r.width||!r.height)continue;
    const field=e.matches('input,select,textarea'),mark=e.matches('[type=checkbox],[type=radio]');
    if(field?!mark:[...e.childNodes].some((n)=>n.nodeType===3&&n.data.trim())){const b=ground(e),hint=field&&!e.value&&e.placeholder,c=rgb(hint?getComputedStyle(e,'::placeholder').color:s.color),q=ratio(mix(c,b,c[3]*solid(e)),b);if(q<4.495)say('text',q,e)}
    if(field&&!e.disabled&&!(mark&&e.checked)){const b=ground(e.parentElement),ring=/^(rgba?\\([^)]*\\)|\\S+) .*inset/.exec(s.boxShadow),c=rgb(ring&&!parseFloat(s.borderTopWidth)?ring[1]:s.borderTopColor),q=!ring&&!parseFloat(s.borderTopWidth)?1:ratio(mix(c,b,c[3]*solid(e)),b);if(q<2.995)say('edge',q,e)}}
  return [...bad]})()`;

/** The dark grounds of what is drawn (D3a): none is brown, olive or muddy, a hue of 15 to 130 degrees. Dark: a lightness (HSL) below 35 %,
 *  so the brand's green on a button is none. A near-grey has no hue the eye sees: less than 3 of 255 between its strongest and its weakest
 *  part (the old page #0a0c09 has 3 and counts). Measured as it is drawn: boxes, what stands before and after them, the shapes of a drawing. */
export const GROUNDS = `(()=>{${MEASURE}
  const see=(c,e,what)=>{const [r,g,b]=c.map(Math.round),x=Math.max(r,g,b),n=Math.min(r,g,b),d=x-n;if(d<3||(x+n)/510>=.35)return;const h=60*(x===r?((g-b)/d+6)%6:x===g?(b-r)/d+2:(r-g)/d+4);if(h>=15&&h<=130)bad.add('ground #'+[r,g,b].map((v)=>v.toString(16).padStart(2,'0')).join('')+' of '+h.toFixed(0)+' degrees: '+((e.closest('[id]')||{}).id||'')+' '+(e.getAttribute('class')||e.tagName)+what)};
  for(const e of [document.documentElement,document.body,...(top||document.body).querySelectorAll('*')]){if(e.closest('.xterm,iframe')||!e.checkVisibility({visibilityProperty:true,opacityProperty:true}))continue;const s=getComputedStyle(e);
    if(e instanceof SVGElement){if(e.matches('path,circle,rect,ellipse,polygon')&&s.fill!=='none'&&!e.closest('defs,symbol')){const c=rgb(s.fill);see(mix(c,ground(e.closest('svg').parentElement),c[3]*Number(s.fillOpacity)),e,'')}continue}
    if(rgb(s.backgroundColor)[3])see(ground(e),e,'');for(const p of ['::before','::after']){const q=getComputedStyle(e,p),c=rgb(q.backgroundColor);if(q.content!=='none'&&c[3])see(mix(c,ground(e)),e,p)}}
  return [...bad]})()`;

/** The Work page's drawing (web/orbit.js), as it is drawn: its texts 4.5:1 on their station or the page; ways, heads of arrows, dashed
 *  lines and rings 3:1; the smoke quieter than any way, and never under a label or the head of an arrow; no role in a colour that is
 *  taken for a state's (40 degrees of hue from amber, red, green and lime). A rocket at rest stands on no label and no arrow's head;
 *  each line of a station fits into it. [] = nothing wrong, or no drawing on the page. */
export const PATH = `(()=>{${MEASURE}
  const s=document.getElementById('work-orbit');if(!s||!s.checkVisibility())return [];const page=ground(s.parentElement),C=(e,p)=>rgb(getComputedStyle(e)[p]),say=(what,q,e)=>bad.add(what+' '+(+q).toFixed(2)+': '+(e.textContent||e.dataset.wire||e.getAttribute('class')||'')+' in '+((e.closest('.node')||{getAttribute:()=>''}).getAttribute('class')||'the drawing')),shown=(e)=>e.checkVisibility()&&getComputedStyle(e).display!=='none';
  for(const e of s.querySelectorAll('text')){if(!e.textContent||!shown(e))continue;const n=e.closest('.node'),b=n?C(n.querySelector('.sh'),'fill'):page,c=C(e,'fill'),q=ratio(mix(c,b,c[3]*solid(e)),b);if(q<4.495)say('text',q,e)}
  const wires=[...s.querySelectorAll('.wire')],tip=s.querySelector('.tip'),quiet=Math.min(...wires.map((e)=>ratio(C(e,'stroke'),page)));
  for(const e of [...wires,...s.querySelectorAll('.unknown')]){if(!e.getAttribute('d'))continue;const q=ratio(mix(C(e,'stroke'),page,solid(e)),page);if(q<2.995)say('line',q,e)}
  {const q=ratio(C(tip,'fill'),page);if(q<2.995)say('head of an arrow',q,tip)}
  for(const n of s.querySelectorAll('.node')){const e=n.querySelector('.sh'),r=n.querySelector('.ring');if(getComputedStyle(e).stroke!=='none'){const c=C(e,'stroke');for(const b of [page,C(e,'fill')]){const q=ratio(c,b);if(q<2.995)say('ring',q,e)}}if(shown(r)){const q=ratio(C(r,'stroke'),page);if(q<2.995)say('ring of the chosen',q,r)}}
  const spots=[...s.querySelectorAll('text.way')].map((e)=>{const b=e.getBBox();return {what:'label "'+e.textContent+'"',far:(x,y)=>Math.hypot(Math.max(b.x-x,0,x-b.x-b.width),Math.max(b.y-y,0,y-b.y-b.height))}}).concat(wires.filter((e)=>e.hasAttribute('marker-end')).map((e)=>{const [a,b,x,y]=e.getAttribute('d').match(/-?[\\d.]+/g).map(Number),l=Math.hypot(x-a,y-b)||1,u=(x-a)/l,v=(y-b)/l,P=[[1.2,0],[-4.8,0],[-10.8,6],[-10.8,-6]].map(([f,g])=>[x+u*f-v*g,y+v*f+u*g]);return {what:'head of an arrow at '+x+' '+y,far:(p,q)=>Math.min(...P.map((k)=>Math.hypot(k[0]-p,k[1]-q)))}}));
  for(const e of s.querySelectorAll('.smoke path[fill-opacity]')){const d=e.getAttribute('d');if(!d)continue;const q=ratio(rgb(getComputedStyle(e).fill),page);if(q>quiet)say('smoke as loud as a way',q,e);for(const m of d.matchAll(/M(-?[\\d.]+) (-?[\\d.]+)a([\\d.]+)/g)){const r=+m[3],x=+m[1]+r,y=+m[2];for(const p of spots)if(p.far(x,y)<r-.2)bad.add('smoke under '+p.what)}}
  for(const g of s.querySelectorAll('.rocket.still')){if(g.getAttribute('display')==='none')continue;const [x,y,d,k]=g.getAttribute('transform').match(/-?[\\d.]+/g).map(Number),a=d*Math.PI/180;for(const p of spots)if([[-10,0],[0,0],[13,0],[-9,-9],[-9,9]].some(([u,v])=>p.far(x+k*(u*Math.cos(a)-v*Math.sin(a)),y+k*(u*Math.sin(a)+v*Math.cos(a)))<2))bad.add('rocket on '+p.what)}
  for(const n of s.querySelectorAll('.node')){const b=n.querySelector('.sh').getBBox();for(const e of n.querySelectorAll('text')){if(!e.textContent)continue;const t=e.getBBox();if(t.y<b.y+1||t.y+t.height>b.y+b.height-1||t.x<b.x+1||t.x+t.width>b.x+b.width-1)bad.add('does not fit its station: '+e.textContent)}}
  const hue=(c)=>{const [r,g,b]=c,x=Math.max(r,g,b),d=x-Math.min(r,g,b);return d?60*(x===r?((g-b)/d+6)%6:x===g?(b-r)/d+2:(r-g)/d+4):0},probe=document.createElement('i');s.parentElement.append(probe);const own=(v)=>{probe.style.color=v;return rgb(getComputedStyle(probe).color)},cs=getComputedStyle(s),states=['--warn','--bad','--accent','--st-ok','--st-back'].map((v)=>[v,hue(own(cs.getPropertyValue(v)))]);
  for(const [r,v] of Object.entries(apadOrbit.HUE))for(const [n,h] of states){const f=Math.abs(hue(own(v))-h),q=Math.min(f,360-f);if(q<40)bad.add('role '+r+' looks like '+n+': '+q.toFixed(0)+' degrees')}probe.remove();
  return [...bad].slice(0,12)})()`;
