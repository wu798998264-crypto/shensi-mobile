package studio.hexing.shensi.mobile;

import android.util.Base64;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/** Private immutable media. No arbitrary paths, remote fetches, or public-storage permission. */
@CapacitorPlugin(name="ShensiMedia")
public class ShensiMediaPlugin extends ShensiLocalPlugin {
    private static final int CHUNK=256*1024;
    private final Map<String,JSObject> sessions=new HashMap<>();
    private File root() throws Exception { File r=new File(getContext().getFilesDir(),"whiteboard-media"); if(!r.isDirectory()&&!r.mkdirs())throw new Exception("无法创建附件目录");return r; }
    private File file(String id) throws Exception {
        if(id==null||!id.matches("m-[a-f0-9-]{36}\\.(png|jpg|jpeg|webp|gif|mp4|mov|webm|mp3|wav|m4a|ogg)"))throw new Exception("无效附件身份");
        File r=root(),f=new File(r,id);if(!f.getCanonicalFile().getParentFile().equals(r.getCanonicalFile()))throw new Exception("附件路径无效");return f;
    }
    private long number(PluginCall call,String name) throws Exception { Object n=call.getData().opt(name);if(!(n instanceof Integer||n instanceof Long))throw new Exception("无效文件大小或偏移");return ((Number)n).longValue(); }
    private String[] format(String ext) throws Exception {
        switch(ext){
            case "png":return new String[]{"image","image/png"};case "jpg":case "jpeg":return new String[]{"image","image/jpeg"};case "gif":return new String[]{"image","image/gif"};case "webp":return new String[]{"image","image/webp"};
            case "mp4":return new String[]{"video","video/mp4"};case "mov":return new String[]{"video","video/quicktime"};case "webm":return new String[]{"video","video/webm"};
            case "mp3":return new String[]{"audio","audio/mpeg"};case "wav":return new String[]{"audio","audio/wav"};case "m4a":return new String[]{"audio","audio/mp4"};case "ogg":return new String[]{"audio","audio/ogg"};default:throw new Exception("不支持此媒体格式");
        }
    }
    private boolean ascii(byte[] b,int at,String text){return b.length>=at+text.length()&&new String(b,at,text.length(),StandardCharsets.US_ASCII).equals(text);}
    private boolean signature(byte[] b,String ext){
        switch(ext){
            case "png":return b.length>=8&&(b[0]&255)==137&&ascii(b,1,"PNG\r\n\u001a\n");
            case "jpg":case "jpeg":return b.length>=3&&(b[0]&255)==255&&(b[1]&255)==216&&(b[2]&255)==255;
            case "gif":return ascii(b,0,"GIF87a")||ascii(b,0,"GIF89a");case "webp":return ascii(b,0,"RIFF")&&ascii(b,8,"WEBP");case "wav":return ascii(b,0,"RIFF")&&ascii(b,8,"WAVE");
            case "mp4":case "mov":case "m4a":return ascii(b,4,"ftyp");case "webm":return b.length>=4&&(b[0]&255)==26&&(b[1]&255)==69&&(b[2]&255)==223&&(b[3]&255)==163;
            case "mp3":return ascii(b,0,"ID3")||b.length>=2&&(b[0]&255)==255&&(b[1]&224)==224;case "ogg":return ascii(b,0,"OggS");default:return false;
        }
    }
    private JSObject receipt(String id) throws Exception {
        File f=file(id),meta=new File(f.getPath()+".json");if(!meta.isFile()||meta.length()>4096)throw new Exception("附件记录不存在");
        JSObject r=new JSObject(new String(Files.readAllBytes(meta.toPath()),StandardCharsets.UTF_8));
        if(!r.getString("id").equals(id)||!f.isFile()||f.length()!=r.getLong("bytes"))throw new Exception("附件缺失或大小不一致");return r;
    }
    private String digest(File file) throws Exception {
        MessageDigest digest=MessageDigest.getInstance("SHA-256");try(FileInputStream in=new FileInputStream(file)){byte[] buf=new byte[CHUNK];int n;while((n=in.read(buf))!=-1)digest.update(buf,0,n);}
        StringBuilder hex=new StringBuilder();for(byte b:digest.digest())hex.append(String.format(Locale.ROOT,"%02x",b&255));return hex.toString();
    }
    private JSObject verified(String id) throws Exception { JSObject r=receipt(id);if(!digest(file(id)).equals(r.getString("sha256")))throw new Exception("附件内容已变化，未采用失效回执");return r; }
    private void reject(PluginCall call,Exception e){call.reject(e.getMessage()==null?"附件操作失败，原资料保留":e.getMessage(),"MOBILE_MEDIA_FAILED");}
    @PluginMethod public synchronized void begin(PluginCall call){
        if(!trusted(call))return;
        try{
            String name=call.getString("name");long bytes=number(call,"bytes");
            if(name==null||name.trim().isEmpty()||name.length()>200||name.matches("(?s).*[\\\\/\\p{Cntrl}].*")||bytes<1||bytes>256L*1024*1024)throw new Exception("文件名无效、文件为空或超过256MiB");
            if(sessions.size()>=20)throw new Exception("导入任务过多");String ext=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);String[] fmt=format(ext);JSObject expected=call.getObject("expected");String id=expected==null?"m-"+UUID.randomUUID()+"."+ext:expected.getString("id");file(id);
            if(expected!=null){String hash=expected.getString("sha256");if(hash==null||!hash.matches("[a-f0-9]{64}")||!id.endsWith("."+ext)||!name.equals(expected.getString("name"))||bytes!=expected.getLong("bytes")||!fmt[0].equals(expected.getString("kind"))||!fmt[1].equals(expected.getString("mime")))throw new Exception("同步附件信息不符");}
            if(sessions.containsKey(id))throw new Exception("此附件已有未完成的写入");
            if(expected!=null&&file(id).exists()){JSObject saved=verified(id);if(!expected.getString("sha256").equals(saved.getString("sha256"))||!name.equals(saved.getString("name"))||bytes!=saved.getLong("bytes"))throw new Exception("本机已有不同内容的同名附件，原文件保留");JSObject out=new JSObject();out.put("id",id);out.put("existing",true);out.put("receipt",saved);out.put("chunkBytes",CHUNK);call.resolve(out);return;}
            if(!new File(file(id).getPath()+".part").createNewFile())throw new Exception("无法创建附件");
            JSObject r=new JSObject();r.put("id",id);r.put("name",name);r.put("bytes",bytes);r.put("ext",ext);r.put("kind",fmt[0]);r.put("mime",fmt[1]);r.put("written",0L);sessions.put(id,r);
            if(expected!=null)r.put("expectedSha256",expected.getString("sha256"));
            JSObject out=new JSObject();out.put("id",id);out.put("chunkBytes",CHUNK);call.resolve(out);
        }catch(Exception e){reject(call,e);}
    }
    @PluginMethod public synchronized void write(PluginCall call){
        if(!trusted(call))return;
        try{
            String id=call.getString("id"),encoded=call.getString("base64");file(id);JSObject s=sessions.get(id);if(s==null)throw new Exception("导入会话已失效");long offset=number(call,"offset");
            if(offset!=s.getLong("written"))throw new Exception("分块顺序不符，未重复写入");if(encoded==null||encoded.length()>((CHUNK+2)/3)*4||encoded.length()%4!=0||!encoded.matches("[A-Za-z0-9+/]+={0,2}"))throw new Exception("无效分块");
            byte[] bytes=Base64.decode(encoded,Base64.NO_WRAP);if(bytes.length<1||bytes.length>CHUNK||offset+bytes.length>s.getLong("bytes"))throw new Exception("分块大小不符");if(offset==0&&!signature(bytes,s.getString("ext")))throw new Exception("文件内容与扩展名不一致");
            try(RandomAccessFile f=new RandomAccessFile(file(id).getPath()+".part","rw")){f.seek(offset);f.write(bytes);}
            s.put("written",offset+bytes.length);JSObject out=new JSObject();out.put("written",offset+bytes.length);call.resolve(out);
        }catch(Exception e){reject(call,e);}
    }
    @PluginMethod public synchronized void finish(PluginCall call){
        if(!trusted(call))return;
        try{
            String id=call.getString("id");File finalFile=file(id);JSObject s=sessions.get(id);if(s==null){call.resolve(receipt(id));return;}
            File part=new File(finalFile.getPath()+".part");if(s.getLong("written")!=s.getLong("bytes")||part.length()!=s.getLong("bytes"))throw new Exception("附件尚未完整写入");
            String actualHash=digest(part);if(s.has("expectedSha256")&&!actualHash.equals(s.getString("expectedSha256")))throw new Exception("下载附件整文件摘要不符，未发布");s.put("sha256",actualHash);
            try(RandomAccessFile f=new RandomAccessFile(part,"rw")){f.getFD().sync();}if(finalFile.exists()||!part.renameTo(finalFile))throw new Exception("附件提交失败，未覆盖已有文件");
            JSObject r=new JSObject(s.toString());r.remove("ext");r.remove("written");r.remove("expectedSha256");File metaPart=new File(finalFile.getPath()+".json.part"),meta=new File(finalFile.getPath()+".json");
            try(FileOutputStream out=new FileOutputStream(metaPart)){out.write(r.toString().getBytes(StandardCharsets.UTF_8));out.getFD().sync();}if(!metaPart.renameTo(meta))throw new Exception("附件记录提交失败");sessions.remove(id);call.resolve(receipt(id));
        }catch(Exception e){reject(call,e);}
    }
    @PluginMethod public synchronized void abort(PluginCall call){
        if(!trusted(call))return;try{String id=call.getString("id");File f=file(id);boolean found=sessions.containsKey(id);if(found){File part=new File(f.getPath()+".part");if(part.exists()&&!part.delete())throw new Exception("无法清理未完成分块");sessions.remove(id);}JSObject r=new JSObject();r.put("cancelled",found);call.resolve(r);}catch(Exception e){reject(call,e);}
    }
    @PluginMethod public synchronized void resolve(PluginCall call){
        if(!trusted(call))return;try{String id=call.getString("id");receipt(id);JSObject r=new JSObject();r.put("url",android.net.Uri.fromFile(file(id)).toString());call.resolve(r);}catch(Exception e){reject(call,e);}
    }
    @PluginMethod public synchronized void describe(PluginCall call){
        if(!trusted(call))return;try{call.resolve(verified(call.getString("id")));}catch(Exception e){reject(call,e);}
    }
    private String exportName(String name,String fallback){
        String clean=name==null?"":name.replaceAll("[/\\\\:*?\"<>|\\p{Cntrl}]","_").trim();
        return clean.isEmpty()||clean.equals(".")||clean.equals("..")?fallback:clean;
    }
    @PluginMethod public void exportFile(PluginCall call){
        if(!trusted(call))return;
        try{
            String action=call.getString("action"),id=call.getString("id"),name,mime;
            File source=null;
            if(id!=null){
                JSObject r=receipt(id);source=file(id);name=exportName(call.getString("name",r.getString("name")),id);mime=r.getString("mime");
            }else{
                if(call.getString("text")==null)throw new Exception("没有可导出的内容");
                name=exportName(call.getString("name"),"文档.txt");mime=name.endsWith(".canvas")?"application/json":"text/plain";
            }
            if("download".equals(action)){
                Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime).putExtra(Intent.EXTRA_TITLE,name);
                startActivityForResult(call,save,"savedExport");return;
            }
            if(!"share".equals(action))throw new Exception("无效导出操作");
            if(source==null){
                File dir=new File(getContext().getCacheDir(),"exports");
                if(!dir.isDirectory()&&!dir.mkdirs())throw new Exception("无法暂存分享文件");
                File[] previous=dir.listFiles();if(previous!=null)for(File f:previous)
                    if(f.isFile()&&f.lastModified()<System.currentTimeMillis()-86400000L)f.delete();
                String suffix=name.endsWith(".canvas")?".canvas":name.endsWith(".md")?".md":".txt";
                source=File.createTempFile("note-",suffix,dir);
                try(FileOutputStream stream=new FileOutputStream(source)){stream.write(call.getString("text").getBytes(StandardCharsets.UTF_8));}
            }
            Uri uri=FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".fileprovider",source,name);
            Intent send=new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM,uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newUri(getContext().getContentResolver(),name,uri));
            getActivity().startActivity(Intent.createChooser(send,null));call.resolve();
        }catch(Exception e){reject(call,e);}
    }
    @ActivityCallback private void savedExport(PluginCall call,ActivityResult result){
        if(call==null)return;
        if(result.getResultCode()!=Activity.RESULT_OK){JSObject out=new JSObject();out.put("cancelled",true);call.resolve(out);return;}
        getBridge().execute(()->{
            try{
                Uri target=result.getData()==null?null:result.getData().getData();
                if(target==null||!"content".equals(target.getScheme()))throw new Exception("未收到系统保存位置");
                try(OutputStream out=getContext().getContentResolver().openOutputStream(target,"wt")){
                    if(out==null)throw new Exception("无法写入选择的位置");
                    String id=call.getString("id");
                    if(id==null)out.write(call.getString("text").getBytes(StandardCharsets.UTF_8));
                    else try(FileInputStream in=new FileInputStream(file(id))){
                        byte[] buf=new byte[65536];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);
                    }
                }
                call.resolve();
            }catch(Exception e){reject(call,e);}
        });
    }
    @PluginMethod public synchronized void read(PluginCall call){
        if(!trusted(call))return;try{String id=call.getString("id");JSObject meta=receipt(id);long offset=number(call,"offset"),length=number(call,"length");if(!meta.getString("sha256").equals(call.getString("sha256"))||offset<0||length<1||length>CHUNK||offset>meta.getLong("bytes")-length)throw new Exception("附件读取范围或摘要不符");byte[] bytes=new byte[(int)length];try(RandomAccessFile f=new RandomAccessFile(file(id),"r")){f.seek(offset);f.readFully(bytes);}JSObject out=new JSObject();out.put("id",id);out.put("offset",offset);out.put("bytes",length);out.put("sha256",meta.getString("sha256"));out.put("base64",Base64.encodeToString(bytes,Base64.NO_WRAP));call.resolve(out);}catch(Exception e){reject(call,e);}
    }
}
