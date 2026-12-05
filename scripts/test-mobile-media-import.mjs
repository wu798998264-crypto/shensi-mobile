import assert from 'node:assert/strict';
import {mkdtemp,readFile,mkdir,writeFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {createMobileMediaStore} from '../apps/mobile/media-store.mjs';
import {createMobileMediaImporter} from '../apps/mobile/src/media-import.js';
import {createMobileDocumentStore} from '../packages/mobile/document-store.mjs';
import {importFileInfo,MEDIA_CHUNK_BYTES,MAX_MEDIA_BYTES} from '../packages/mobile/media-contract.mjs';
const root=await mkdtemp(join(tmpdir(),'shensi-media-test-')),checks=[],pass=x=>{checks.push(x);console.log('PASS '+x);},rows=new Map();
const storage={read:async key=>structuredClone(rows.get(key)||{revision:0,value:null}),list:async()=>[...rows.keys()],compareAndSwap:async(key,revision,value)=>{const old=rows.get(key)||{revision:0};if(old.revision!==revision)throw Error('CAS conflict');const row={revision:revision+1,value};rows.set(key,row);return structuredClone(row);}};
const docs=createMobileDocumentStore({storage});let row=await docs.createNotebook({id:'book',title:'合成文件导入'});row=await docs.createWhiteboard('book',{documentId:'board',title:'素材相册',expectedRevision:row.revision,operationId:'create'});
let files=[],media=createMobileMediaStore(root);const transport={...media,resolve:async({id})=>({url:(await media.receipt(id)).id})},importer=createMobileMediaImporter({transport,pickFiles:async()=>files});
const upload=()=>importer.upload({notebookId:'book',documentId:'board',documents:docs,expectedRevision:row.revision});
assert((await upload()).cancelled);assert.equal((await docs.load('book')).revision,row.revision);pass('取消选择零写入、零历史、零卡片');
for(const input of [{name:'../escape.png',size:1},{name:'evil.html',size:1},{name:'big.mp4',size:MAX_MEDIA_BYTES+1},{name:'empty.png',size:0}])assert.throws(()=>importFileInfo(input));
const original=await readFile('fixtures/p0/representative-v1/assets/pixel.png'),large=Buffer.concat([original,Buffer.alloc(MEDIA_CHUNK_BYTES*2,29)]);
files=[new File([large],'原图.png'),new File(['# 真实文本\n换行与中文'],'笔记.md')];const result=await upload();assert.equal(result.count,2);row=await docs.load('book');assert.equal(row.state.documents.board.canvas.nodes.length,2);assert.equal(row.state.histories.board.length,2);assert(!rows.get('book').value.includes('base64'));
const node=row.state.documents.board.canvas.nodes[0];assert.deepEqual(await readFile(join(root,node.localMedia.id)),large);assert.equal(node.localMedia.sha256,createHash('sha256').update(large).digest('hex'));media=createMobileMediaStore(root);assert.deepEqual(await media.receipt(node.localMedia.id),node.localMedia);pass('多分块实际落盘不覆盖前块，SHA256/长度一致；正文只存引用，前后历史与重开素材回读通过');
const exportsReceived=[];transport.exportFile=async payload=>{exportsReceived.push(payload);return {cancelled:true};};
for(const action of ['download','share']){
 assert((await importer.exportFile({action,node,state:row.state})).cancelled);
 assert.deepEqual(exportsReceived.at(-1),{action,id:node.localMedia.id});
 await importer.exportFile({action,name:'本章.md',text:'第一行\n第二行'});
 assert.deepEqual(exportsReceived.at(-1),{action,name:'本章.md',text:'第一行\n第二行'});
}
assert.throws(()=>importer.exportFile({action:'share',node:{file:'unmanaged'},state:row.state}));
pass('下载和分享传递已校验的媒体身份或完整 UTF-8 文稿，保留系统取消回执');
const session=await media.begin({name:'bad.png',bytes:8});await assert.rejects(media.write({id:session.id,offset:0,base64:Buffer.from('<script>').toString('base64')}),/扩展名/);await media.abort({id:session.id});await assert.rejects(stat(join(root,session.id+'.part')));
const part=await media.begin({name:'short.png',bytes:original.length+1});await media.write({id:part.id,offset:0,base64:original.toString('base64')});await assert.rejects(media.write({id:part.id,offset:0,base64:original.toString('base64')}),/顺序/);await assert.rejects(media.finish({id:part.id}),/完整/);await media.abort({id:part.id});await assert.rejects(media.receipt('../escape'));
pass('伪装格式、空文件/超限、乱序重复块、未完整提交、任意路径均拒绝；仅清理已知未完成临时文件');
const lockReq={documentId:'board',field:'locked',value:true,expectedRevision:row.revision,operationId:'lock'};row=await docs.setDocumentFlag('book',lockReq);files=[new File(['锁定不可导入'],'note.txt')];await assert.rejects(upload(),/锁定/);row=await docs.setDocumentFlag('book',{...lockReq,value:false,expectedRevision:row.revision,operationId:'unlock'});
const request={documentId:'board',expectedRevision:row.revision,operationId:'direct-append',items:[{id:'direct-text',type:'text',name:'附注',text:'原文保留'}]};row=await docs.appendWhiteboardImports('book',request);assert((await docs.appendWhiteboardImports('book',request)).replayed);assert.equal((await docs.load('book')).state.documents.board.canvas.nodes.length,3);
await assert.rejects(docs.appendWhiteboardImports('book',{...request,operationId:'stale-append'}),e=>e.code==='WORKSPACE_STATE_CONFLICT');
files=[new File([Buffer.from([255,254,0,1])],'invalid.txt')];await assert.rejects(upload());assert.equal((await docs.load('book')).revision,row.revision);pass('锁定、陈旧版本、无效UTF8拒绝；追加幂等，不覆盖原卡片或历史');
const server=createServer((req,res)=>{media.serve(req,res,node.localMedia.id).catch(()=>{res.statusCode=400;res.end();});});await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{const url='http://127.0.0.1:'+server.address().port;const full=await fetch(url);assert.deepEqual(Buffer.from(await full.arrayBuffer()),large);const range=await fetch(url,{headers:{range:'bytes=10-99'}});assert.equal(range.status,206);assert.deepEqual(Buffer.from(await range.arrayBuffer()),large.subarray(10,100));assert.equal((await fetch(url,{headers:{range:'bytes=99999999-'}})).status,416);pass('实际HTTP媒体下载与Range分段一致，越界返回416，支持播放器拖动进度');}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
await mkdir('docs/migration/evidence/mobile-whiteboard-upload-20261030',{recursive:true});await writeFile('docs/migration/evidence/mobile-whiteboard-upload-20261030/storage.json',JSON.stringify({passed:true,checks,productionData:false,testRoot:root},null,2));
