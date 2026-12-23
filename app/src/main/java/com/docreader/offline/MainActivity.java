package com.docreader.offline;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

public class MainActivity extends Activity {
    private static final String HOST = "app.local";
    private static final String AUTHORITY = "com.docreader.offline.docs";
    private static final int PICK = 1;
    private static final int MAX_RECENTS = 40;
    private static final String CSP = "default-src 'none'; script-src 'self'; worker-src 'self'; "
            + "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; "
            + "connect-src 'self' blob:; media-src blob: data:; base-uri 'none'; form-action 'none'; frame-src 'none'";

    private WebView web;
    private boolean ready;
    private JSONObject pending;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        createWebView();
        if (state == null) handle(getIntent());
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void createWebView() {
        ready = false;
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setFindListener((index, count, done) -> {
            if (done) js("onFind(" + (count == 0 ? 0 : index + 1) + "," + count + ")");
        });
        web.setWebViewClient(new Client());
        setContentView(web);
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handle(intent);
    }

    @Override protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (!ready) { super.onBackPressed(); return; }
        web.evaluateJavascript("onBack()", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }

    private void js(String code) {
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    // ---- Opening documents ----

    @SuppressWarnings("deprecation")
    private void handle(Intent i) {
        if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(i.getAction())) uri = i.getData();
        else if (Intent.ACTION_SEND.equals(i.getAction())) uri = i.getParcelableExtra(Intent.EXTRA_STREAM);
        // Only content:// — a file:// path from another app could point at this app's own data.
        if (uri != null && ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) open(uri, i.getType());
    }

    @SuppressWarnings("deprecation")
    @Override protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        if (req == PICK && result == RESULT_OK && data != null && data.getData() != null) open(data.getData(), null);
    }

    private void open(Uri uri, String type) {
        js("window.onLoading&&onLoading()");
        new Thread(() -> {
            try {
                show(register(uri, type));
            } catch (Exception e) {
                js("window.onOpenError&&onOpenError()");
            }
        }).start();
    }

    private void show(JSONObject doc) {
        runOnUiThread(() -> {
            if (ready) js("onDoc(" + doc + ")");
            else pending = doc;
        });
    }

    private JSONObject register(Uri uri, String type) throws Exception {
        JSONArray list = recents();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.getJSONObject(i);
            if (o.getString("uri").equals(uri.toString())) return touch(o.getString("id"));
        }
        ContentResolver cr = getContentResolver();
        String name = null;
        long size = -1;
        try (Cursor c = cr.query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME), z = c.getColumnIndex(OpenableColumns.SIZE);
                if (n >= 0) name = c.getString(n);
                if (z >= 0 && !c.isNull(z)) size = c.getLong(z);
            }
        } catch (RuntimeException ignored) { }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment() == null ? "Document" : uri.getLastPathSegment();
        name = name.substring(name.lastIndexOf('/') + 1);
        String mime = cr.getType(uri);
        if (mime == null) mime = type;

        String id = UUID.randomUUID().toString().replace("-", "");
        Uri stored = uri;
        try {
            cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException e) {
            // Files handed over by WhatsApp, Gmail etc. are readable only now, so keep a private copy.
            File f = copyFile(id);
            f.getParentFile().mkdirs();
            try (InputStream in = cr.openInputStream(uri); OutputStream out = new FileOutputStream(f)) {
                if (in == null) throw new IOException();
                pipe(in, out);
            } catch (Exception x) {
                f.delete();
                throw x;
            }
            size = f.length();
            stored = new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(id).appendPath(name).build();
        }
        JSONObject o = new JSONObject().put("id", id).put("name", name).put("size", size)
                .put("mime", mime == null ? "" : mime).put("uri", stored.toString()).put("time", System.currentTimeMillis());
        synchronized (this) {
            JSONArray old = recents(), out = new JSONArray().put(o);
            for (int i = 0; i < old.length(); i++) {
                if (i < MAX_RECENTS - 1) out.put(old.get(i)); else release(old.getJSONObject(i));
            }
            save(out);
        }
        return o;
    }

    private static void pipe(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    private File copyFile(String id) { return new File(new File(getFilesDir(), "docs"), id); }

    private void release(JSONObject o) {
        Uri u = Uri.parse(o.optString("uri"));
        if (AUTHORITY.equals(u.getAuthority())) copyFile(o.optString("id")).delete();
        else try {
            getContentResolver().releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException ignored) { }
    }

    private synchronized JSONArray recents() {
        try {
            return new JSONArray(getSharedPreferences("docs", MODE_PRIVATE).getString("recents", "[]"));
        } catch (JSONException e) { return new JSONArray(); }
    }

    private void save(JSONArray a) {
        getSharedPreferences("docs", MODE_PRIVATE).edit().putString("recents", a.toString()).commit();
    }

    private JSONObject find(String id) {
        JSONArray a = recents();
        for (int i = 0; i < a.length(); i++) if (a.optJSONObject(i).optString("id").equals(id)) return a.optJSONObject(i);
        return null;
    }

    private synchronized JSONObject touch(String id) throws JSONException {
        JSONObject o = find(id);
        if (o == null) return null;
        o.put("time", System.currentTimeMillis());
        JSONArray old = recents(), out = new JSONArray().put(o);
        for (int i = 0; i < old.length(); i++) if (!old.getJSONObject(i).getString("id").equals(id)) out.put(old.get(i));
        save(out);
        return o;
    }

    static String mimeFor(String name, String given) {
        if (given != null && given.contains("/") && !given.equals("application/octet-stream")) return given;
        int dot = name == null ? -1 : name.lastIndexOf('.');
        String m = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(Locale.ROOT));
        return m == null ? "application/octet-stream" : m;
    }

    // ---- Called from the page ----

    private class Bridge {
        @JavascriptInterface public void ready() {
            runOnUiThread(() -> {
                ready = true;
                if (pending != null) { js("onDoc(" + pending + ")"); pending = null; }
            });
        }

        @SuppressWarnings("deprecation")
        @JavascriptInterface public void pick() {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            runOnUiThread(() -> {
                try { startActivityForResult(i, PICK); }
                catch (ActivityNotFoundException e) { toast("No file picker found on this phone"); }
            });
        }

        @JavascriptInterface public String recents() { return MainActivity.this.recents().toString(); }

        @JavascriptInterface public String openRecent(String id) {
            try {
                JSONObject o = touch(id);
                return o == null ? "" : o.toString();
            } catch (JSONException e) { return ""; }
        }

        @JavascriptInterface public void remove(String id) {
            synchronized (MainActivity.this) {
                JSONArray old = MainActivity.this.recents(), out = new JSONArray();
                for (int i = 0; i < old.length(); i++) {
                    JSONObject o = old.optJSONObject(i);
                    if (o.optString("id").equals(id)) release(o); else out.put(o);
                }
                save(out);
            }
        }

        @JavascriptInterface public void send(String id, boolean view) {
            JSONObject o = MainActivity.this.find(id);
            if (o == null) return;
            Uri u = Uri.parse(o.optString("uri"));
            String mime = mimeFor(o.optString("name"), o.optString("mime"));
            Intent i = new Intent(view ? Intent.ACTION_VIEW : Intent.ACTION_SEND);
            if (view) i.setDataAndType(u, mime);
            else i.setType(mime).putExtra(Intent.EXTRA_STREAM, u);
            i.setClipData(ClipData.newRawUri("", u));
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            runOnUiThread(() -> {
                try { startActivity(Intent.createChooser(i, view ? "Open with" : "Share")); }
                catch (RuntimeException e) { toast("Could not hand this file to another app"); }
            });
        }

        @JavascriptInterface public void find(String q) { runOnUiThread(() -> web.findAllAsync(q)); }
        @JavascriptInterface public void findNext(boolean fwd) { runOnUiThread(() -> web.findNext(fwd)); }
        @JavascriptInterface public void clearFind() { runOnUiThread(() -> web.clearMatches()); }

        @SuppressWarnings("deprecation")
        @JavascriptInterface public void bars(boolean dark) {
            runOnUiThread(() -> {
                int c = dark ? 0xFF14191C : 0xFFF4F6F7;
                getWindow().setStatusBarColor(c);
                getWindow().setNavigationBarColor(c);
                web.setBackgroundColor(c);
                getWindow().getDecorView().setSystemUiVisibility(dark ? 0
                        : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            });
        }
    }

    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }

    // ---- Serving the page and documents to the WebView, all from the phone itself ----

    private class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!"https".equals(u.getScheme()) || !HOST.equals(u.getHost())) return status(403);
            List<String> p = u.getPathSegments();
            try {
                if (p.size() == 2 && (p.get(0).equals("doc") || p.get(0).equals("img"))) {
                    JSONObject o = MainActivity.this.find(p.get(1));
                    if (o == null) return status(404);
                    Uri doc = Uri.parse(o.getString("uri"));
                    if (p.get(0).equals("img")) return ok("image/jpeg", decodeImage(doc));
                    InputStream in = getContentResolver().openInputStream(doc);
                    return in == null ? status(404) : ok("application/octet-stream", in);
                }
                String path = u.getPath();
                String mime = path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "text/javascript"
                        : path.endsWith(".css") ? "text/css" : "application/octet-stream";
                return ok(mime, getAssets().open("www" + path));
            } catch (Exception | OutOfMemoryError e) {
                return status(404);
            }
        }

        private InputStream decodeImage(Uri uri) throws IOException {
            Bitmap b;
            if (Build.VERSION.SDK_INT >= 28) {
                b = ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), uri), (d, info, s) -> {
                    d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                    int max = Math.max(info.getSize().getWidth(), info.getSize().getHeight());
                    if (max > 4096) d.setTargetSampleSize((max + 4095) / 4096);
                });
            } else {
                try (InputStream in = getContentResolver().openInputStream(uri)) { b = BitmapFactory.decodeStream(in); }
            }
            if (b == null) throw new IOException();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            b.compress(Bitmap.CompressFormat.JPEG, 92, out);
            b.recycle();
            return new ByteArrayInputStream(out.toByteArray());
        }

        private WebResourceResponse ok(String mime, InputStream in) {
            Map<String, String> h = new HashMap<>();
            h.put("Content-Security-Policy", CSP);
            h.put("X-Content-Type-Options", "nosniff");
            h.put("Cache-Control", "no-store");
            return new WebResourceResponse(mime, mime.startsWith("text/") ? "utf-8" : null, 200, "OK", h, in);
        }

        private WebResourceResponse status(int code) {
            return new WebResourceResponse("text/plain", "utf-8", code, "Unavailable", new HashMap<>(),
                    new ByteArrayInputStream(new byte[0]));
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            String s = u.getScheme() == null ? "" : u.getScheme();
            if (r.hasGesture() && !HOST.equals(u.getHost()) && s.matches("https?|mailto|tel")) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); }
                catch (ActivityNotFoundException e) { toast("No app can open this link"); }
            }
            return true;
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            // A huge document can exhaust the viewer's memory: go back home instead of crashing.
            v.destroy();
            createWebView();
            toast("That document was too big for this phone's memory");
            return true;
        }
    }
}
