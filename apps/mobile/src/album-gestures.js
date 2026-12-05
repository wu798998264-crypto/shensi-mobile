// Coordinates are relative to the viewport center so a pinch keeps its focal point.
export function bindAlbumGestures(view,layer,turn){
 let scale=1,x=0,y=0,start=null;
 const limit=(v,max)=>Math.max(-max,Math.min(max,v));
 function paint(){
  x=limit(x,Math.max(0,(layer.offsetWidth*scale-view.clientWidth)/2));
  y=limit(y,Math.max(0,(layer.offsetHeight*scale-view.clientHeight)/2));
  layer.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
 }
 function point(touches){
  const [a,b=a]=touches,r=view.getBoundingClientRect();
  return {x:(a.clientX+b.clientX)/2-r.left-r.width/2,y:(a.clientY+b.clientY)/2-r.top-r.height/2,d:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
 }
 function begin(e,suppressPage=false){
  if(e.target.closest('textarea,button,input,a')||!e.touches.length){start=null;return;}
  const player=e.target.closest('audio,video');
  if(player&&e.touches.length===1&&(player.tagName==='AUDIO'||e.touches[0].clientY>player.getBoundingClientRect().bottom-48)){start=null;return;}
  const p=point(e.touches);
  start={p,x,y,scale,scroll:view.scrollTop,multi:suppressPage||e.touches.length>1};
 }
 view.addEventListener('touchstart',e=>begin(e),{passive:true});
 view.addEventListener('touchmove',e=>{
  if(!start)return;
  const p=point(e.touches),dx=p.x-start.p.x,dy=p.y-start.p.y;
  if(e.touches.length===2&&start.p.d){
   scale=Math.max(1,Math.min(5,start.scale*p.d/start.p.d));
   x=p.x-(start.p.x-start.x)*scale/start.scale;y=p.y-(start.p.y-start.y)*scale/start.scale;paint();
  }else if(scale>1){x=start.x+dx;y=start.y+dy;paint();}
  else if(Math.abs(dx)<Math.abs(dy))view.scrollTop=start.scroll-dy;
  if(e.cancelable)e.preventDefault();
 },{passive:false});
 view.addEventListener('touchend',e=>{
  if(!start)return;
  if(e.touches.length){begin(e,true);return;}
  const p=point(e.changedTouches),dx=p.x-start.p.x,dy=p.y-start.p.y;
  const page=!start.multi&&scale===1&&Math.abs(dx)>55&&Math.abs(dx)>1.6*Math.abs(dy);start=null;
  if(page){if(e.cancelable)e.preventDefault();turn(dx<0?1:-1);}
 },{passive:false});
 view.addEventListener('touchcancel',()=>{start=null;});
 return ()=>{scale=1;x=y=0;view.scrollTop=0;start=null;paint();};
}
