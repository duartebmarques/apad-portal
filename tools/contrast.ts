// tools/contrast.ts — the eye's minimum on a page as it is drawn (WCAG 2.2: 1.4.3 text 4.5:1, 1.4.11 the edge of a field or a
// choice 3:1), for the tour (every shot) and uicheck. The page itself is measured, so a colour that is right in the sheet but stands
// on the wrong ground is found. Not measured: the terminal (Claude Code's own colours), a drawing's text (web/orbit.js), pictures.
export const CONTRAST = `(()=>{const bad=new Set(),px=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  const rgb=(s)=>{const m=/^rgba?\\(([^)]+)\\)$/.exec(s);if(m){const v=m[1].split(/[ ,/]+/).map(Number);return [v[0],v[1],v[2],v.length>3?v[3]:1]}px.clearRect(0,0,1,1);px.fillStyle=s;px.fillRect(0,0,1,1);const d=px.getImageData(0,0,1,1).data;return [d[0],d[1],d[2],d[3]/255]};
  const mix=(f,b,a=f[3])=>[0,1,2].map((i)=>f[i]*a+b[i]*(1-a)).concat(1),lum=(c)=>{const f=(v)=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])},ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
  const ground=(e)=>{const l=[];for(let a=e;a;a=a.parentElement){const c=rgb(getComputedStyle(a).backgroundColor);if(c[3]>0){l.push(c);if(c[3]===1)break}if(a.matches('dialog'))break}return l.reverse().reduce((b,c)=>mix(c,b),rgb(getComputedStyle(document.documentElement).backgroundColor))};
  const solid=(e)=>{let o=1;for(let a=e;a;a=a.parentElement)o*=Number(getComputedStyle(a).opacity);return o},top=[...document.querySelectorAll('dialog[open]')].pop();
  const say=(what,q,e)=>bad.add(what+' '+q.toFixed(2)+': '+((e.closest('[id]')||{}).id||'')+' '+(e.className&&e.className.baseVal===undefined?e.className:e.tagName)+' "'+(e.textContent||e.placeholder||'').trim().slice(0,30)+'"');
  for(const e of (top||document.body).querySelectorAll('*')){if(e.closest('.xterm,svg,iframe')||!e.checkVisibility({visibilityProperty:true,opacityProperty:true}))continue;const s=getComputedStyle(e),r=e.getBoundingClientRect();if(!r.width||!r.height)continue;
    const field=e.matches('input,select,textarea'),mark=e.matches('[type=checkbox],[type=radio]');
    if(field?!mark:[...e.childNodes].some((n)=>n.nodeType===3&&n.data.trim())){const b=ground(e),hint=field&&!e.value&&e.placeholder,c=rgb(hint?getComputedStyle(e,'::placeholder').color:s.color),q=ratio(mix(c,b,c[3]*solid(e)),b);if(q<4.495)say('text',q,e)}
    if(field&&!e.disabled&&!(mark&&e.checked)){const b=ground(e.parentElement),ring=/^(rgba?\\([^)]*\\)|\\S+) .*inset/.exec(s.boxShadow),c=rgb(ring&&!parseFloat(s.borderTopWidth)?ring[1]:s.borderTopColor),q=!ring&&!parseFloat(s.borderTopWidth)?1:ratio(mix(c,b,c[3]*solid(e)),b);if(q<2.995)say('edge',q,e)}}
  return [...bad]})()`;
