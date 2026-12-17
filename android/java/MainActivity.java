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
    private static final int FOLDER = 11, NOTE = 12, AUTH = 13, ENABLE = 14, NOTIFY = 15, NOTE_SAVE = 16;
    /** Route requested by a widget or nudge: practice, daily or daily:YYYY-MM-DD. */
    public static final String EXTRA_ROUTE = "eh.route", EXTRA_FROM_NUDGE = "eh.nudge";
    private static final java.util.regex.Pattern ROUTE = java.util.regex.Pattern.compile("practice|daily(:\\d{4}-\\d{2}-\\d{2})?|coach");
    /** Text shared from another app goes into the coach's message box; the person sends it. */
    private static final int SHARE_LIMIT = 2000;
    private static final int GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private WebView web;
    private Button unlock;
    private WebMessagePort port;
    private SharedPreferences prefs;
    private int pickerId, lockId, notifyId;
    private boolean authenticating, locked;
    private Uri note;
    /** Markdown waiting for the location the person picks (Save as Markdown → Choose a location). */
    private byte[] noteToSave;
    /** Bytes the page saves: filled in order by raw "chunk:" messages on the io thread. */
    private byte[] upload;
    private int written;
    private boolean uploadFailed;
    private final Outbox outbox = new Outbox();

    /** Bytes waiting for the page: fetched once from the page's own origin, or read in Base64 parts. */
    private static final class Outbox {
        private byte[] bytes;
        private String token;
        synchronized String offer(byte[] value) {
            bytes = value;
            token = java.util.UUID.randomUUID().toString();
            return token;
        }
        synchronized byte[] take(String requested) {
            if (token == null || !token.equals(requested)) return null;
            byte[] out = bytes;
            bytes = null;
            token = null;
            return out;
        }
        synchronized String part(int offset) throws IOException {
            if (bytes == null || offset < 0 || offset >= bytes.length) throw new IOException("The transfer expired. Retry.");
            int length = Math.min(196608, bytes.length - offset);
            String part = Base64.encodeToString(bytes, offset, length, Base64.NO_WRAP);
            if (offset + length == bytes.length) { bytes = null; token = null; }
            return part;
        }
        synchronized void clear() { bytes = null; token = null; }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("device", MODE_PRIVATE);
        applyWindowPrivacy();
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
                if (url.startsWith(ORIGIN + "/transfer/") && "GET".equals(request.getMethod())) {
                    byte[] bytes = outbox.take(url.substring(ORIGIN.length() + 10));
                    if (bytes != null) return new WebResourceResponse("application/octet-stream", null, 200, "OK",
                        Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(bytes));
                }
                if (url.startsWith(ORIGIN + "/") && "GET".equals(request.getMethod())) {
                    String name = url.substring(ORIGIN.length() + 1);
                    String type = null;
                    switch (name) {
                        case "index.html": type="text/html"; break;
                        case "app.css": type="text/css"; break;
                        case "app.js": case "worker.js": case "analysis.js": type="application/javascript"; break;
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
                        String data = message.getData();
                        // Save chunks skip JSON: a database arrives as a few large Base64 strings, in order.
                        if (data != null && data.startsWith("chunk:")) { io.execute(() -> append(data)); return; }
                        try { handle(new JSONObject(data)); } catch (Exception ignored) { }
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
        launch(getIntent(), false);
        if (!locked) web.loadUrl(PAGE);
        io.execute(this::publishShortcut);
    }
    /** Long-press the app icon: "Log with coach" opens the coach's message box. */
    private void publishShortcut() {
        try {
            android.content.pm.ShortcutManager manager = getSystemService(android.content.pm.ShortcutManager.class);
            if (manager == null) return;
            Intent open = new Intent(this, MainActivity.class).setAction(Intent.ACTION_VIEW).putExtra(EXTRA_ROUTE, "coach");
            int face = CoachContent.INSTANCE.coachDrawable(this, CoachStore.INSTANCE.coach(this), "calm");
            manager.setDynamicShortcuts(Collections.singletonList(new android.content.pm.ShortcutInfo.Builder(this, "coach")
                .setShortLabel("Log with coach").setLongLabel("Tell the coach what to log")
                .setIcon(android.graphics.drawable.Icon.createWithResource(this, face)).setIntent(open).build()));
        } catch (RuntimeException ignored) { /* Launchers may rate-limit shortcuts; the app works without one. */ }
    }

    /** Remember a widget/nudge route for the page; if the page is already running, tell it now. */
    private void launch(Intent intent, boolean running) {
        if (intent == null) return;
        if (intent.getBooleanExtra(EXTRA_FROM_NUDGE, false)) CoachHost.appOpened(this);
        String route = intent.getStringExtra(EXTRA_ROUTE);
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            CharSequence shared = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            String text = shared == null ? "" : shared.toString().trim();
            if (text.isEmpty()) return;
            route = "share:" + (text.length() > SHARE_LIMIT ? text.substring(0, SHARE_LIMIT) : text);
        } else if (route == null || !ROUTE.matcher(route).matches()) return;
        if (running && port != null && !locked) web.evaluateJavascript("window.ehLaunch && window.ehLaunch(" + JSONObject.quote(route) + ")", null);
        else CoachStore.INSTANCE.setLaunchRoute(this, route);
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        launch(intent, true);
    }
    @Override protected void onResume() {
        super.onResume();
        CoachHost.appOpened(this);
    }
    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != NOTIFY) return;
        CoachHost.markPermissionAsked(this);
        final int id = notifyId;
        submit(id, () -> CoachHost.state(this));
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
    /** One streamed payload of a coach request, tagged with the page's stream number. */
    private void event(int stream, String data) {
        runOnUiThread(() -> {
            if (port == null) return;
            try { port.postMessage(new WebMessage(new JSONObject().put("stream",stream).put("data",data).toString())); }
            catch (Exception ignored) { }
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
            case "secure": {
                // Opt-in: block screenshots and the recent-apps preview. Off by default.
                boolean on = !prefs.getBoolean("secure", false);
                prefs.edit().putBoolean("secure", on).commit();
                runOnUiThread(this::applyWindowPrivacy);
                reply(id, on, null);
                return;
            }
            case "hide-names": {
                // Opt-in: widgets and nudges show streaks without commitment names. Off by default.
                boolean on = !prefs.getBoolean("hideNames", false);
                prefs.edit().putBoolean("hideNames", on).commit();
                CoachHost.refreshWidgets(this);
                reply(id, on, null);
                return;
            }
            case "coach-permission":
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
                        && (!getSharedPreferences("coach", MODE_PRIVATE).getBoolean("askedPermission", false)
                            || shouldShowRequestPermissionRationale(android.Manifest.permission.POST_NOTIFICATIONS))) {
                    notifyId = id;
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, NOTIFY);
                } else submit(id, () -> CoachHost.state(this));
                return;
            case "coach": case "coach-launch": case "coach-set": case "coach-snapshot": case "coach-test":
                submit(id, () -> CoachHost.handle(this, action, msg));
                return;
            // The coach's provider access. Keys stay native; see CoachAgent.
            case "agent-state": submit(id, () -> CoachAgent.state(this)); return;
            case "agent-key": CoachAgent.askForKey(this, msg, (value, error) -> reply(id, value, error)); return;
            case "agent-forget": submit(id, () -> CoachAgent.forget(this, msg)); return;
            case "agent-send": CoachAgent.send(this, msg, this::event, (value, error) -> reply(id, value, error)); return;
            case "agent-cancel": reply(id, CoachAgent.cancel(msg), null); return;
            // Custom dashboards saved as Markdown: next to the database, or wherever the person picks.
            case "note-save": submit(id, () -> saveNoteBesideDatabase(msg)); return;
            case "note-save-as": {
                byte[] text = noteText(msg);
                pickerId = id;
                noteToSave = text;
                Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("text/markdown").putExtra(Intent.EXTRA_TITLE, noteName(msg.optString("fileName")));
                startActivityForResult(create, NOTE_SAVE);
                return;
            }
            default: submit(id, () -> operate(action,msg));
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request,result,data);
        boolean ok = result == RESULT_OK;
        if (request == AUTH || request == ENABLE) {
            authenticating = false;
            if (request == ENABLE) {
                if (ok) {
                    prefs.edit().putBoolean("lock",!prefs.getBoolean("lock",false)).commit();
                    applyWindowPrivacy();
                }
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
        if (!ok || data == null || data.getData() == null) { noteToSave = null; reply(id,null,"Selection cancelled."); return; }
        Uri uri = data.getData();
        if (request == NOTE_SAVE) {
            final byte[] text = noteToSave;
            noteToSave = null;
            submit(id, () -> {
                if (text == null) throw new IOException("Save the dashboard again.");
                try (java.io.OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException("Android could not open the new note for writing.");
                    out.write(text);
                }
                return new JSONObject().put("name", displayName(uri));
            });
            return;
        }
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
                    outbox.clear();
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
            byte[] text = readNote();
            return new JSONObject().put("path",path).put("length",text.length).put("token",outbox.offer(text));
        });
    }

    /** A plain file name ending in .md; Android's picker and the folder both reject paths. */
    private static String noteName(String raw) {
        String name = raw == null ? "" : raw.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        if (name.toLowerCase(java.util.Locale.ROOT).endsWith(".md")) name = name.substring(0, name.length() - 3).trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) name = "EH Dashboard";
        if (name.length() > 100) name = name.substring(0, 100).trim();
        return name + ".md";
    }
    private static byte[] noteText(JSONObject msg) throws Exception {
        byte[] text = msg.getString("text").getBytes("UTF-8");
        if (text.length > 1024 * 1024) throw new IOException("The note is too large to save.");
        return text;
    }
    private String displayName(Uri uri) {
        try (android.database.Cursor cursor = getContentResolver().query(uri, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getString(0);
        } catch (Exception ignored) { }
        return "the chosen location";
    }
    /** Never replaces a file: a taken name gets " (2)", " (3)" and so on. */
    private JSONObject saveNoteBesideDatabase(JSONObject msg) throws Exception {
        byte[] text = noteText(msg);
        LocalFolder folder = new LocalFolder(getContentResolver(), tree());
        java.util.Set<String> taken = folder.list().keySet();
        String name = noteName(msg.optString("fileName")), base = name.substring(0, name.length() - 3);
        for (int i = 2; taken.contains(name); i++) {
            if (i > 99) throw new IOException("Choose another file name.");
            name = base + " (" + i + ").md";
        }
        folder.createText(name, text);
        return new JSONObject().put("name", name).put("folder", DocumentsContract.getTreeDocumentId(tree()));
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
        outbox.clear();
        upload = null;
        note = null;
    }
    private Uri tree() throws IOException {
        String uri = prefs.getString("tree",null);
        if (uri == null) throw new IOException("Select the folder containing the database.");
        return Uri.parse(uri);
    }
    /** Applies the opt-in window protections from Settings → Privacy and notifications; with both off, nothing is blocked. */
    private void applyWindowPrivacy() {
        if (prefs.getBoolean("secure", false)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        // A locked app must not show its content in the recent-apps preview. This hides only that
        // thumbnail; screenshots stay the person's choice.
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!prefs.getBoolean("lock", false));
    }
    private JSONObject state() throws Exception {
        JSONObject out = new JSONObject().put("lock",prefs.getBoolean("lock",false)).put("name",prefs.getString("name",""))
            .put("secure",prefs.getBoolean("secure",false)).put("hideNames",prefs.getBoolean("hideNames",false));
        if (prefs.contains("tree")) {
            out.put("folder",DocumentsContract.getTreeDocumentId(tree()));
            TreeSet<String> names = new TreeSet<>();
            for (String file : new LocalFolder(getContentResolver(),tree()).list().keySet()) if (DatabaseFiles.validName(file)) names.add(file);
            out.put("files",new JSONArray(names));
        }
        return out;
    }

    /** Runs on the io thread, in the order the page sent its chunks; `save` reports any failure. */
    private void append(String data) {
        try {
            if (upload == null || uploadFailed) throw new IOException();
            byte[] chunk = Base64.decode(data.substring(6), Base64.NO_WRAP);
            if (written + chunk.length > upload.length) throw new IOException();
            System.arraycopy(chunk, 0, upload, written, chunk.length);
            written += chunk.length;
        } catch (Exception e) { uploadFailed = true; }
    }

    private Object operate(String action, JSONObject msg) throws Exception {
        if (action.equals("forget")) { forget(null); return state(); }
        if (action.equals("close")) { outbox.clear(); upload=null; note=null; return true; }
        if (action.equals("state")) return state();
        DatabaseFiles files = new DatabaseFiles(new LocalFolder(getContentResolver(),tree()));
        String name = msg.optString("name","");
        switch (action) {
            case "fingerprint": return files.fingerprint(name);
            case "hash": return DatabaseFiles.hash(files.read(name));
            case "open": {
                DatabaseFiles.Loaded file = files.load(name);
                return new JSONObject().put("length",file.bytes.length).put("stamp",file.stamp).put("token",outbox.offer(file.bytes));
            }
            case "remember":
                if (name.equals(prefs.getString("name",null))) return true;
                files.fingerprint(name);
                return prefs.edit().putString("name",name).commit();
            case "part": return outbox.part(msg.getInt("offset"));
            case "begin":
                int size = msg.getInt("length");
                if (size>DatabaseFiles.LIMIT || size<100) throw new IOException("Invalid database size.");
                upload=new byte[size]; written=0; uploadFailed=false;
                return true;
            case "save":
                byte[] bytes=upload;
                upload=null;
                if (bytes==null || uploadFailed || bytes.length!=written) throw new IOException("Incomplete save.");
                String expected=msg.getString("expected");
                if (!expected.isEmpty() && !name.equals(prefs.getString("name",""))) throw new IOException("Reopen the selected database.");
                String noteHash=msg.optString("noteHash","");
                DatabaseFiles.Saved result=files.save(name,expected,msg.optString("stamp",""),bytes,msg.getString("checksum"),msg.getBoolean("dailyBackup"),
                    msg.optInt("keep",0),()->{
                        if (!noteHash.isEmpty() && !DatabaseFiles.hash(readNote()).equals(noteHash))
                            throw new IOException("The Markdown source changed. Review it again.");
                    });
                note=null;
                return new JSONObject().put("backup",result.backup).put("warning",result.warning).put("stamp",result.stamp)
                    .put("timings",new JSONObject(result.timings));
            default: throw new IOException("Unknown host action.");
        }
    }
}
