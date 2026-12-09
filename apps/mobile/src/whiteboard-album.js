import {renderMarkdown} from '../../../packages/mobile/rich-text.mjs';
import {mobileShellIcon as icon} from './shell-icons.js';
import {bindAlbumGestures} from './album-gestures.js';
import {bindAlbumHold} from './album-hold.js';
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
// Desktop uploads use type=file + kind, generated cards use type=image/video/audio.
export function whiteboardCardKind(node){
 if(['text','image','video','audio'].includes(node.type))return node.type;
 if(node.type==='file'){
  const mediaKind=node.kind||node.localMedia?.kind;
  if(['image','video','audio'].includes(mediaKind))return mediaKind;
  const ext=String(node.file||node.attachment?.relativePath||'').split('.').pop().toLowerCase();
  if(['png','jpg','jpeg','gif','webp'].includes(ext))return 'image';
  if(['mp4','mov','webm'].includes(ext))return 'video';
  if(['mp3','m4a','ogg','wav'].includes(ext))return 'audio';
 }
 return 'unsupported';
}
const kind=whiteboardCardKind;
export function mountWhiteboardAlbum(root,{document:doc,readOnly=false,resolveMedia,exportCard,saveText,changeCard,boards,onError}){
 let nodes=doc.canvas?.nodes||[];const album=el('section'),filters=el('nav'),grid=el('section');album.className='m3-album mobile-board-album';filters.className='mobile-album-filters m3-filters';filters.setAttribute('aria-label','白板素材分类');grid.className='mobile-album m3-album-grid';
 album.append(el('small','同步白板 · 素材相册'),el('h2',doc.title||'白板'),filters,grid);root.append(album);
 const hint=el('p','轻点查看，长按管理卡片，按住拖动可调整位置。');hint.className='hint';album.append(hint);
 let active='all';
 async function media(node,full=false){
  const type=kind(node);if(!['image','video','audio'].includes(type))throw Error('此卡片格式暂不支持手机预览，原内容已保留。');
  const target=el(type==='image'?'img':type);target.className='mobile-album-media';
  if(type==='image')target.alt=node.name||'白板图片';else{target.controls=full;target.controlsList?.add('nodownload');target.preload='metadata';if(type==='video')target.playsInline=true;}
  // Only the native managed-media resolver may provide a URL. Do not use
  // arbitrary document URLs or local filesystem paths directly in WebView.
  if(!resolveMedia)throw Error('此媒体尚未下载到手机；请先同步附件。');
  target.src=await resolveMedia(node);return target;
 }
 function button(label,key,fn){const b=el('button');b.type='button';b.setAttribute('aria-label',label);b.title=label;b.innerHTML=icon(key);b.onclick=fn;return b;}
 let writing=false;
 async function change(request){
  if(writing)throw Error('正在保存卡片');writing=true;
  try{nodes=await changeCard(request);render();}finally{writing=false;}
 }
 function cardMenu(node,afterChange){
  if(root.querySelector('.album-actions[open]'))return;
  const sheet=el('dialog'),heading=el('h2',node.name||'卡片'),list=el('section'),status=el('p');
  sheet.className='native-sheet album-actions';heading.dataset.userContent='';heading.id='album-actions-title';sheet.setAttribute('aria-labelledby',heading.id);status.setAttribute('role','status');
  sheet.append(heading,list,status);root.append(sheet);sheet.onclose=()=>sheet.remove();let busy=false;
  let subpage=false;
  sheet.oncancel=e=>{if(busy){e.preventDefault();return;}if(subpage){e.preventDefault();subpage=false;heading.textContent=node.name||'卡片';heading.dataset.userContent='';status.textContent='';list.replaceChildren(...mainOptions);}};
  function option(label,key,fn){
   const b=el('button');b.type='button';b.dataset.icon=key;b.innerHTML=icon(key);b.append(el('span',label));b.onclick=async()=>{if(busy)return;busy=true;
    try{await fn();}catch(e){status.textContent=e.message;}finally{busy=false;}
   };list.append(b);return b;
  }
  async function apply(request){await change({nodeId:node.id,...request});sheet.close();afterChange?.(request.action);}
  if(kind(node)!=='unsupported')for(const [label,action] of [['下载','download'],['转发','share']])option(label,action,async()=>{await exportCard(node,action);sheet.close();});
  if(!readOnly&&changeCard){
   option('修改文件名','edit',()=>{subpage=true;delete heading.dataset.userContent;heading.textContent='修改文件名';list.replaceChildren();const input=el('input');input.value=node.name||'';input.maxLength=200;input.setAttribute('aria-label','文件名');list.append(input);const save=option('保存','tick',()=>apply({action:'rename',name:input.value}));input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)save.click();};input.select();});
   option('移动到其他白板','folder',()=>{subpage=true;delete heading.dataset.userContent;heading.textContent='移动到其他白板';list.replaceChildren();const targets=boards();if(!targets.length)status.textContent='当前笔记本没有其他可写白板';for(const board of targets)option(board.title,'board',()=>apply({action:'move',targetId:board.id})).dataset.userContent='';});
   option('删除','trash',()=>{subpage=true;delete heading.dataset.userContent;heading.textContent='删除卡片？';list.replaceChildren();status.textContent=node.name||'卡片';option('确认删除','trash',()=>apply({action:'delete',confirmed:true}));});
  }
  const mainOptions=[...list.children];let pressedBlank=false;
  const blank=target=>!target.closest('button,input,textarea,label');
  sheet.onpointerdown=e=>{pressedBlank=blank(e.target);};
  sheet.onpointercancel=()=>{pressedBlank=false;};
  sheet.onclick=e=>{if(pressedBlank&&blank(e.target)&&!busy)sheet.close();pressedBlank=false;};
  sheet.showModal();
 }
 bindAlbumHold(grid,{target:t=>t.closest('[data-node]'),menu:card=>cardMenu(nodes.find(n=>n.id===card.dataset.node)),
  drop:readOnly?undefined:(card,dest)=>change({action:'reorder',nodeId:card.dataset.node,targetId:dest.dataset.node}).catch(onError)});
 function preview(first){
  let pages=nodes.filter(n=>active==='all'||kind(n)===active);
  let index=pages.indexOf(first),editing=false,busy=false,revision=0,input;
  const d=el('dialog'),body=el('section'),layer=el('div');
  d.className='mobile-album-fullscreen';d.setAttribute('aria-label','白板卡片全屏预览');
  body.className='album-viewport';layer.className='album-layer';
  const guarded=()=>{if(editing)onError(Error('请先保存文本卡片。'));return editing||busy;};
  function turn(delta){const next=index+delta;if(guarded()||next<0||next>=pages.length)return;index=next;draw();}
  const reset=bindAlbumGestures(body,layer,turn);
  const edit=button('编辑文本卡片','edit',toggleEdit);
  function refresh(){
   edit.hidden=kind(pages[index])!=='text'||readOnly;edit.disabled=busy;
   edit.innerHTML=icon(editing?'read':'edit');edit.title=editing?'保存并预览文本卡片':'编辑文本卡片';edit.setAttribute('aria-label',edit.title);
  }
  function manage(){if(guarded())return;cardMenu(pages[index],action=>{
   const id=pages[index].id;pages=nodes.filter(n=>active==='all'||kind(n)===active);
   if(!pages.length){d.close();return;}
   index=action==='rename'?pages.findIndex(n=>n.id===id):Math.min(index,pages.length-1);draw();
  });}
  bindAlbumHold(body,{target:t=>t.closest('textarea,button,input,a')?null:body,menu:manage});
  async function toggleEdit(){
   if(busy)return;
   const node=pages[index];
   if(!editing){
    reset();editing=true;input=el('textarea');input.setAttribute('aria-label','文本卡片正文');input.value=node.text||'';
    layer.replaceChildren(input);refresh();input.focus();return;
   }
   busy=true;input.readOnly=true;refresh();
   try{await saveText(node.id,input.value);node.text=input.value;editing=false;render();draw();}
   catch(error){onError(error);}finally{input.readOnly=false;busy=false;refresh();}
  }
  function stopMedia(){for(const p of layer.querySelectorAll('video,audio')){p.pause();p.removeAttribute('src');p.load();}}
  async function draw(){
   const request=++revision,node=pages[index],type=kind(node);
   stopMedia();layer.replaceChildren();reset();refresh();
   d.dataset.nodeId=node.id;d.dataset.mediaKind=type;
   if(type==='text'){const article=el('article');article.innerHTML=renderMarkdown(node.text||'');layer.append(article);return;}
   try{
    const player=await media(node,true);if(request!==revision||!d.open)return;
    const reportError=()=>{if(request!==revision||!d.open||layer.querySelector('.mobile-media-error'))return;const msg=el('p','当前设备无法读取或解码此媒体，可下载原文件。');msg.className='hint mobile-media-error';msg.setAttribute('role','alert');layer.append(msg);};
    player.addEventListener('error',reportError);if(player.error)reportError();
    layer.append(player);if(type!=='image')await player.play().catch(()=>{if(player.error)reportError();});
   }catch(error){if(request===revision&&d.open)layer.append(el('p',error.message));}
  }
  body.append(layer);d.append(body);if(!readOnly){edit.className='album-text-edit';d.append(edit);}
  d.oncancel=e=>{if(editing||busy){e.preventDefault();if(editing&&!busy)void toggleEdit();}};d.addEventListener('close',()=>{revision++;stopMedia();d.remove();});
  root.append(d);d.showModal();draw();
 }
 function render(){
  grid.replaceChildren();filters.querySelectorAll('button').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.kind===active));b.classList.toggle('active',b.dataset.kind===active);});
  for(const node of nodes.filter(n=>active==='all'||kind(n)===active)){
   const card=el('button');card.type='button';card.className='mobile-album-card m3-asset';card.dataset.node=node.id;card.onclick=()=>preview(node);
   const type=kind(node),label=({text:'文本',image:'图片',video:'视频',audio:'音频',unsupported:'其他'})[type],name=node.name||label+'卡片',thumbnail=el('div'),meta=el('small',label+' · '+(type==='text'?'保存在本机':resolveMedia?'点击全屏查看':'附件待同步'));thumbnail.className='mobile-album-thumbnail';card.setAttribute('aria-label','全屏查看 '+name);
   if(type==='text'){thumbnail.append(el('p',(node.text||'').slice(0,250)));}else if(type==='image'){
    const placeholder=el('span','正在读取预览…');placeholder.className='mobile-album-placeholder';thumbnail.append(placeholder);media(node).then(view=>{if(card.isConnected){placeholder.replaceWith(view);meta.textContent=label+' · 可预览';}}).catch(()=>{placeholder.textContent='附件待同步';meta.textContent=label+' · 附件待同步';});
   }else{const symbol=el('span',type==='video'?'▷':type==='audio'?'♫':'◇');symbol.className='m3-media-symbol';symbol.setAttribute('aria-hidden','true');thumbnail.append(symbol);}
   card.append(thumbnail,el('b',name),meta);grid.append(card);
  }
  if(!grid.childElementCount)grid.append(el('p',nodes.length?'暂无此类卡片':'白板为空，可从电脑同步卡片，或上传手机素材。'));
 }
 for(const [id,label]of [['all','全部'],['text','文本'],['image','图片'],['video','视频'],['audio','音频']]){const b=el('button',label);b.type='button';b.dataset.kind=id;b.onclick=()=>{active=id;render();};filters.append(b);}render();
}
