import {renderMarkdown} from '../../../packages/mobile/rich-text.mjs';
import {mobileShellIcon as icon} from './shell-icons.js';
import {bindAlbumGestures} from './album-gestures.js';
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
export function mountWhiteboardAlbum(root,{document:doc,readOnly=false,resolveMedia,exportCard,saveText,onError}){
 const nodes=doc.canvas?.nodes||[],album=el('section'),filters=el('nav'),grid=el('section');album.className='m3-album mobile-board-album';filters.className='mobile-album-filters m3-filters';filters.setAttribute('aria-label','白板素材分类');grid.className='mobile-album m3-album-grid';
 album.append(el('small','同步白板 · 素材相册'),el('h2',doc.title||'白板'),filters,grid);root.append(album);
 const hint=el('p','点击卡片全屏查看；文本可编辑。媒体预览以本机已同步附件为准。');hint.className='hint';album.append(hint);
 let active='all';
 async function media(node,full=false){
  const type=kind(node);if(!['image','video','audio'].includes(type))throw Error('此卡片格式暂不支持手机预览，原内容已保留。');
  const target=el(type==='image'?'img':type);target.className='mobile-album-media';
  if(type==='image')target.alt=node.name||'白板图片';else{target.controls=full;target.preload='metadata';if(type==='video')target.playsInline=true;}
  // Only the native managed-media resolver may provide a URL. Do not use
  // arbitrary document URLs or local filesystem paths directly in WebView.
  if(!resolveMedia)throw Error('此媒体尚未下载到手机；请先同步附件。');
  target.src=await resolveMedia(node);return target;
 }
 function button(label,key,fn){const b=el('button');b.type='button';b.setAttribute('aria-label',label);b.title=label;b.innerHTML=icon(key);b.onclick=fn;return b;}
 function preview(first){
  const pages=nodes.filter(n=>active==='all'||kind(n)===active);
  let index=pages.indexOf(first),editing=false,busy=false,revision=0,input;
  const d=el('dialog'),head=el('header'),title=el('strong'),controls=el('div'),body=el('section'),layer=el('div'),footer=el('footer'),count=el('small');
  d.className='mobile-album-fullscreen';d.setAttribute('aria-label','白板卡片全屏预览');
  body.className='album-viewport';layer.className='album-layer';footer.className='album-navigation';
  const guarded=()=>{if(editing)onError(Error('请先保存文本卡片。'));return editing||busy;};
  function turn(delta){const next=index+delta;if(guarded()||next<0||next>=pages.length)return;index=next;draw();}
  const reset=bindAlbumGestures(body,layer,turn);
  const action=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=fn;return b;};
  const prev=action('上一张',()=>turn(-1)),next=action('下一张',()=>turn(1));
  const download=action('下载',()=>send('download')),share=action('转发',()=>send('share'));
  const edit=button('编辑文本卡片','edit',toggleEdit);
  function refresh(){
   edit.hidden=kind(pages[index])!=='text'||readOnly;edit.disabled=busy;
   edit.innerHTML=icon(editing?'read':'edit');edit.title=editing?'保存并预览文本卡片':'编辑文本卡片';edit.setAttribute('aria-label',edit.title);
   prev.disabled=editing||busy||index===0;next.disabled=editing||busy||index===pages.length-1;
   share.disabled=download.disabled=editing||busy||kind(pages[index])==='unsupported';
   count.textContent=(index+1)+' / '+pages.length;
  }
  async function send(action){
   if(guarded())return;busy=true;refresh();
   try{await exportCard(pages[index],action);}catch(error){onError(error);}finally{busy=false;refresh();}
  }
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
   title.textContent=node.name||({text:'文本卡片',image:'图片卡片',video:'视频卡片',audio:'音频卡片'})[type]||'卡片';
   if(type==='text'){const article=el('article');article.innerHTML=renderMarkdown(node.text||'');layer.append(article);return;}
   try{
    const player=await media(node,true);if(request!==revision||!d.open)return;
    player.addEventListener('error',()=>{if(request!==revision||!d.open||layer.querySelector('.mobile-media-error'))return;const msg=el('p','当前设备无法读取或解码此媒体，可下载原文件。');msg.className='hint mobile-media-error';msg.setAttribute('role','alert');layer.append(msg);});
    layer.append(player);if(type!=='image')await player.play().catch(()=>{});
   }catch(error){if(request===revision&&d.open)layer.append(el('p',error.message));}
  }
  controls.append(edit,button('关闭预览','close',()=>{if(!guarded())d.close();}));head.append(title,controls);
  body.append(layer);footer.append(prev,count,next,download,share);d.append(head,body,footer);
  d.oncancel=e=>{if(guarded())e.preventDefault();};d.addEventListener('close',()=>{revision++;stopMedia();d.remove();});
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
