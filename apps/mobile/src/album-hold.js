import {mobileShellIcon} from './shell-icons.js';

export function showItemActions(root,title,options,style){
 const sheet=document.createElement('dialog'),heading=document.createElement('h2'),actions=document.createElement('section');
 sheet.className='native-sheet album-actions '+style;
 heading.id=style+'-title';heading.dataset.userContent='';heading.textContent=title;
 sheet.setAttribute('aria-labelledby',heading.id);
 for(const {label,icon,data,run} of options){
  const button=document.createElement('button'),caption=document.createElement('span');
  button.type='button';button.className='m7-menu-row';button.setAttribute('aria-label',label);
  Object.assign(button.dataset,data,{icon});button.innerHTML=mobileShellIcon(icon);
  caption.textContent=label;button.append(caption);button.onclick=()=>{sheet.close();run();};actions.append(button);
 }
 let backdrop=false;
 sheet.onpointerdown=e=>{backdrop=e.target===sheet;};sheet.onpointercancel=()=>{backdrop=false;};
 sheet.onclick=e=>{if(backdrop&&e.target===sheet)sheet.close();backdrop=false;};
 sheet.onclose=()=>sheet.remove();sheet.append(heading,actions);root.append(sheet);sheet.showModal();
}

// Keep scrolling and two-finger zoom native until a single touch has actually held.
export function bindAlbumHold(view,{target,menu,drop}){
 let touch=null,timer,ignoreClickUntil=0,over,frame;
 function clear(){
  clearTimeout(timer);cancelAnimationFrame(frame);frame=0;if(touch?.element)delete touch.element.dataset.held;
  over?.classList.remove('album-drop-target');over=null;touch=null;
 }
 function hit(p){return document.elementFromPoint(p.clientX,p.clientY)?.closest('[data-node]');}
 function markTarget(){
  over?.classList.remove('album-drop-target');over=hit(touch.point);
  if(over&&view.contains(over)&&over!==touch.element)over.classList.add('album-drop-target');
 }
 function scrollAtEdge(){
  frame=0;const pane=view.closest('.document-content,.native-history');if(!touch?.moved||!pane)return;
  const rect=pane.getBoundingClientRect(),y=touch.point.clientY;
  const delta=y<rect.top+44?-9:y>rect.bottom-44?9:0;
  const before=pane.scrollTop;pane.scrollTop+=delta;
  if(pane.scrollTop!==before){markTarget();frame=requestAnimationFrame(scrollAtEdge);}
 }
 view.addEventListener('touchstart',e=>{
  clear();if(e.touches.length!==1)return;
  const element=target(e.target);if(!element)return;
  const p=e.touches[0];touch={element,x:p.clientX,y:p.clientY,held:false,moved:false};
  timer=setTimeout(()=>{if(!touch)return;touch.held=true;element.dataset.held='true';
   if(!drop){
    // The sheet can appear under the held finger. Cancel that touch's release
    // before the browser synthesizes a click on an action in the new modal.
    const doc=view.ownerDocument,id=p.identifier;
    function release(event){
     if(!Array.from(event.changedTouches).some(point=>point.identifier===id))return;
     if(event.cancelable)event.preventDefault();
     doc.removeEventListener('touchend',release,true);doc.removeEventListener('touchcancel',release,true);
    }
    doc.addEventListener('touchend',release,{capture:true,passive:false});doc.addEventListener('touchcancel',release,true);
    ignoreClickUntil=Date.now()+900;menu(element);clear();
   }
  },480);
 },{passive:true});
 view.addEventListener('touchmove',e=>{
  if(!touch)return;if(e.touches.length!==1){clear();return;}
  const p=e.touches[0],dist=Math.hypot(p.clientX-touch.x,p.clientY-touch.y);
  if(!touch.held){if(dist>9)clear();return;}
  if(e.cancelable)e.preventDefault();if(dist<=9&&!touch.moved)return;
  touch.moved=true;touch.point=p;markTarget();if(!frame)frame=requestAnimationFrame(scrollAtEdge);
 },{passive:false});
 view.addEventListener('touchend',e=>{
  if(touch?.held){
   if(e.cancelable)e.preventDefault();ignoreClickUntil=Date.now()+700;
   const {element,moved}=touch,dest=hit(e.changedTouches[0]);clear();
   if(!moved)menu(element);else if(dest&&view.contains(dest)&&dest!==element)drop?.(element,dest);
  }else clear();
 },{passive:false});
 view.addEventListener('touchcancel',clear);
 view.addEventListener('contextmenu',e=>{
  const element=target(e.target);if(!element)return;e.preventDefault();
  if(!touch&&e.pointerType!=='touch'&&Date.now()>=ignoreClickUntil)menu(element);
 });
 view.addEventListener('click',e=>{if(e.detail&&Date.now()<ignoreClickUntil){e.preventDefault();e.stopImmediatePropagation();}},true);
}
