package org.examinedhuman.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Button;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** Single offline origin, with a private message port delivered only to the top-level page. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String PAGE = ORIGIN + "/index.html";
    private static final int FOLDER = 11, NOTE = 12, AUTH = 13, ENABLE = 14;
    private static final int GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private WebView web;
    private Button unlock;
    private WebMessagePort port;
    private SharedPreferences prefs;
    private int pickerId, lockId;
    private boolean authenticating, locked;
    private Uri note;
    private byte[] transfer;
    private int written;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        prefs = getSharedPreferences("device", MODE_PRIVATE);
        locked = prefs.getBoolean("lock", false);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(17,17,17));
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(17,17,17));
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setSaveEnabled(false);
        WebSettings settings = web.getSettings();
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith(ORIGIN + "/") && "GET".equals(request.getMethod())) {
                    String name = url.substring(ORIGIN.length() + 1);
                    String type = null;
                    switch (name) {
                        case "index.html": type="text/html"; break;
                        case "app.css": type="text/css"; break;
                        case "app.js": case "worker.js": type="application/javascript"; break;
                        case "notices.txt": type="text/plain"; break;
                    }
                    if (type != null) try {
                        return new WebResourceResponse(type, "utf-8", 200, "OK",
                            Collections.singletonMap("Cache-Control", "no-store"), getAssets().open(name,AssetManager.ACCESS_STREAMING));
                    } catch (IOException ignored) { }
                }
                return new WebResourceResponse("text/plain","utf-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!PAGE.equals(url) || port != null) return;
                WebMessagePort[] pair = view.createWebMessageChannel();
                port = pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort channel, WebMessage message) {
                        try { handle(new JSONObject(message.getData())); } catch (Exception ignored) { }
                    }
                });
                view.postWebMessage(new WebMessage("eh",new WebMessagePort[]{pair[1]}),Uri.parse(ORIGIN));
            }
        });
        root.addView(web);
        unlock = new Button(this);
        unlock.setText("Unlock Examined Human");
        unlock.setOnClickListener(v -> authenticate(AUTH));
        root.addView(unlock,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        setContentView(root);
        visibility();
        if (!locked) web.loadUrl(PAGE);
    }

    private void visibility() {
        web.setVisibility(locked ? View.INVISIBLE : View.VISIBLE);
        unlock.setVisibility(locked ? View.VISIBLE : View.GONE);
    }

    private void authenticate(int code) {
        if (authenticating) return;
        KeyguardManager manager = getSystemService(KeyguardManager.class);
        Intent intent = manager.createConfirmDeviceCredentialIntent("Examined Human", "Confirm your screen lock");
        if (!manager.isDeviceSecure() || intent == null) {
            if (code == ENABLE) reply(lockId, null, "Set a screen lock in Android settings first.");
            else unlock.setText("Set an Android screen lock, then tap here");
            return;
        }
        authenticating = true;
        startActivityForResult(intent, code);
    }
    @Override protected void onStop() {
        if (!authenticating && prefs.getBoolean("lock", false)) { locked = true; visibility(); }
        super.onStop();
    }
    @Override public void onBackPressed() {
        if (locked || port == null) { finish(); return; }
        web.evaluateJavascript("window.ehBack && window.ehBack()", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }
    @Override protected void onDestroy() {
        if (port != null) port.close();
        port = null;
        io.shutdown();
        web.destroy();
        super.onDestroy();
    }
    private void reply(int id, Object value, String error) {
        runOnUiThread(() -> {
            if (port == null) return;
            try {
                JSONObject out = new JSONObject().put("id",id);
                if (error == null) out.put("value",value); else out.put("error",error);
                port.postMessage(new WebMessage(out.toString()));
            } catch (Exception ignored) { }
        });
    }
    interface Job { Object run() throws Exception; }
    private void submit(int id, Job job) {
        io.execute(() -> {
            try { reply(id, job.run(), null); }
            catch (Exception e) {
                reply(id, null, e instanceof IOException && e.getMessage()!=null ? e.getMessage()
                    : "Could not access the selected files. Regrant folder access, check free space and retry.");
            }
        });
    }
    private void handle(JSONObject msg) throws Exception {
        int id = msg.getInt("id");
        String action = msg.getString("action");
        switch (action) {
            case "folder": case "note":
                pickerId = id;
                boolean folder = action.equals("folder");
                Intent intent = new Intent(folder ? Intent.ACTION_OPEN_DOCUMENT_TREE : Intent.ACTION_OPEN_DOCUMENT);
                intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                if (folder) intent.addFlags(GRANTS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                else intent.addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(intent, folder ? FOLDER : NOTE);
                return;
            case "lock":
                lockId = id;
                authenticate(ENABLE);
                return;
            default: submit(id, () -> operate(action,msg));
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request,result,data);
        boolean ok = result == RESULT_OK;
        if (request == AUTH || request == ENABLE) {
            authenticating = false;
            if (request == ENABLE) {
                if (ok) prefs.edit().putBoolean("lock",!prefs.getBoolean("lock",false)).commit();
                reply(lockId,prefs.getBoolean("lock",false),null);
            } else if (ok) {
                locked=false;
                visibility();
                if (web.getUrl()==null) web.loadUrl(PAGE);
            }
            return;
        }
        if (pickerId == 0) return;
        final int id = pickerId;
        pickerId=0;
        if (!ok || data == null || data.getData() == null) { reply(id,null,"Selection cancelled."); return; }
        Uri uri = data.getData();
        submit(id, () -> {
            LocalFolder.requireLocal(uri);
            if (request == FOLDER) {
                new LocalFolder(getContentResolver(),uri).list();
                getContentResolver().takePersistableUriPermission(uri,GRANTS);
                String previous = prefs.getString("tree", null);
                if (!uri.toString().equals(previous)) {
                    if (!prefs.edit().putString("tree",uri.toString()).remove("name").commit()) {
                        getContentResolver().releasePersistableUriPermission(uri,GRANTS);
                        throw new IOException("Could not remember this folder. Please check device storage.");
                    }
                    if (previous != null) {
                        try { getContentResolver().releasePersistableUriPermission(Uri.parse(previous),GRANTS); }
                        catch (SecurityException ignored) { /* The previous folder may already have lost access. */ }
                    }
                    transfer=null;
                    note=null;
                }
                return state();
            }
            String docId = DocumentsContract.getDocumentId(uri);
            if (!docId.toLowerCase(java.util.Locale.ROOT).endsWith(".md")) throw new IOException("Choose a Markdown (.md) note.");
            note = uri;
            String root = DocumentsContract.getTreeDocumentId(tree()) + "/";
            String path = docId.startsWith(root) ? docId.substring(root.length()) :
                "@android/" + DatabaseFiles.hash(docId.getBytes("UTF-8")).substring(0,16) + "/" + uri.getLastPathSegment().substring(docId.lastIndexOf('/')+1);
            transfer = readNote();
            return new JSONObject().put("path",path).put("length",transfer.length);
        });
    }

    private byte[] readNote() throws Exception {
        if (note == null) throw new IOException("Pick the Markdown note again.");
        return LocalFolder.readBounded(getContentResolver(),note,4*1024*1024);
    }
    private void forget(Uri except) {
        for (android.content.UriPermission permission : getContentResolver().getPersistedUriPermissions()) {
            if (!permission.getUri().equals(except)) getContentResolver().releasePersistableUriPermission(permission.getUri(),GRANTS);
        }
        prefs.edit().remove("tree").remove("name").commit();
        transfer = null;
        note = null;
    }
    private Uri tree() throws IOException {
        String uri = prefs.getString("tree",null);
        if (uri == null) throw new IOException("Select the folder containing the database.");
        return Uri.parse(uri);
    }
    private JSONObject state() throws Exception {
        JSONObject out = new JSONObject().put("lock",prefs.getBoolean("lock",false)).put("name",prefs.getString("name",""));
        if (prefs.contains("tree")) {
            out.put("folder",DocumentsContract.getTreeDocumentId(tree()));
            TreeSet<String> names = new TreeSet<>();
            for (String file : new LocalFolder(getContentResolver(),tree()).list().keySet()) if (DatabaseFiles.validName(file)) names.add(file);
            out.put("files",new JSONArray(names));
        }
        return out;
    }

    private Object operate(String action, JSONObject msg) throws Exception {
        if (action.equals("forget")) { forget(null); return state(); }
        if (action.equals("close")) { transfer=null; note=null; return true; }
        if (action.equals("state")) return state();
        DatabaseFiles files = new DatabaseFiles(new LocalFolder(getContentResolver(),tree()));
        String name = msg.optString("name","");
        switch (action) {
            case "fingerprint": return files.fingerprint(name);
            case "hash": return DatabaseFiles.hash(files.read(name));
            case "open":
                transfer = files.read(name);
                return new JSONObject().put("length",transfer.length).put("stamp",files.fingerprint(name));
            case "remember":
                if (name.equals(prefs.getString("name",null))) return true;
                files.fingerprint(name);
                return prefs.edit().putString("name",name).commit();
            case "part":
                int offset = msg.getInt("offset");
                int length = Math.min(196608,transfer.length-offset);
                String part = Base64.encodeToString(transfer,offset,length,Base64.NO_WRAP);
                if (offset+length==transfer.length) transfer=null;
                return part;
            case "begin":
                int size = msg.getInt("length");
                if (size>DatabaseFiles.LIMIT || size<100) throw new IOException("Invalid database size.");
                transfer=new byte[size]; written=0;
                return true;
            case "chunk":
                byte[] chunk=Base64.decode(msg.getString("data"),Base64.NO_WRAP);
                if (chunk.length>196608 || written+chunk.length>transfer.length) throw new IOException("Invalid save chunk.");
                System.arraycopy(chunk,0,transfer,written,chunk.length);
                written+=chunk.length;
                return true;
            case "save":
                byte[] bytes=transfer;
                transfer=null;
                if (bytes==null || bytes.length!=written) throw new IOException("Incomplete save.");
                String expected=msg.getString("expected");
                if (!expected.isEmpty() && !name.equals(prefs.getString("name",""))) throw new IOException("Reopen the selected database.");
                String noteHash=msg.optString("noteHash","");
                DatabaseFiles.Saved result=files.save(name,expected,bytes,msg.getString("checksum"),msg.getBoolean("dailyBackup"),
                    msg.optInt("keep",0),()->{
                        if (!noteHash.isEmpty() && !DatabaseFiles.hash(readNote()).equals(noteHash))
                            throw new IOException("The Markdown source changed. Review it again.");
                    });
                note=null;
                return new JSONObject().put("backup",result.backup).put("warning",result.warning);
            default: throw new IOException("Unknown host action.");
        }
    }
}
