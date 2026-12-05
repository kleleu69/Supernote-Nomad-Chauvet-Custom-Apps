package com.boxtodo;

import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.ContentObserver;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Native side of BoxTodo. Runs inside the persistent PluginHost process, so it can
 * talk to the native To-Do app's exported ContentProvider, launch activities, read
 * .note headers and watch which file the note app has open.
 */
public class BoxTodoNativeModule extends ReactContextBaseJavaModule {
    private static final String TAG = "BoxTodo";
    private static final Uri TASKS = Uri.parse("content://com.ratta.supernote.task.provider/tasks_table");
    private static final String LOG_PATH = "/storage/emulated/0/MyStyle/boxtodo-log.txt";
    private static final long LOG_CAP = 262_144;
    private final Handler main = new Handler(Looper.getMainLooper());
    private ContentObserver taskObserver;
    private final Runnable notifyTaskChange = () -> {
        ReactApplicationContext ctx = getReactApplicationContext();
        if (ctx.hasActiveReactInstance()) {
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit("boxtodo_tasks_changed", null);
        }
    };

    public BoxTodoNativeModule(ReactApplicationContext ctx) {
        super(ctx);
    }

    @Override
    public String getName() {
        return "BoxTodoNative";
    }

    // ---- Logging / files ---------------------------------------------------

    @ReactMethod
    public void appendLog(String text, Promise promise) {
        Log.i(TAG, text);
        try {
            File f = new File(LOG_PATH);
            // Plugins may not delete files, so cap by truncating in place.
            boolean truncate = f.length() > LOG_CAP;
            try (FileOutputStream out = new FileOutputStream(f, !truncate)) {
                out.write((text + "\n").getBytes(StandardCharsets.UTF_8));
            }
            promise.resolve(true);
        } catch (Exception e) {
            promise.resolve(false);
        }
    }

    @ReactMethod
    public void readText(String path, Promise promise) {
        try {
            File f = new File(path);
            if (!f.exists()) {
                promise.resolve(null);
                return;
            }
            try (FileInputStream in = new FileInputStream(f)) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                promise.resolve(new String(bos.toByteArray(), StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            promise.reject("READ_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    @ReactMethod
    public void noteRevision(String path, Promise promise) {
        try {
            File file = new File(path);
            if (!file.isFile() || !file.canRead()) {
                promise.reject("NOTE_UNAVAILABLE", "Cannot read note metadata");
                return;
            }
            promise.resolve(file.length() + ":" + file.lastModified());
        } catch (Exception e) {
            promise.reject("NOTE_UNAVAILABLE", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    @ReactMethod
    public void writeText(String path, String text, Promise promise) {
        try (FileOutputStream out = new FileOutputStream(new File(path), false)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("WRITE_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    @ReactMethod
    public void writeDigestTextAtomic(String expected, String text, Promise promise) {
        synchronized (BoxTodoNativeModule.class) {
            File target = new File("/storage/emulated/0/MyStyle/producteev-digests.json");
            File temporary = null;
            try {
                byte[] current = target.exists() ? Files.readAllBytes(target.toPath()) : null;
                byte[] original = expected == null ? null : expected.getBytes(StandardCharsets.UTF_8);
                if (!Arrays.equals(current, original)) {
                    throw new IllegalStateException("The index changed; refresh and try again");
                }
                temporary = File.createTempFile("producteev-digests-", ".tmp", target.getParentFile());
                try (FileOutputStream out = new FileOutputStream(temporary)) {
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                    out.getFD().sync();
                }
                Files.move(temporary.toPath(), target.toPath(),
                        StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                promise.resolve(true);
            } catch (Exception e) {
                promise.reject("DIGEST_WRITE_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
            } finally {
                if (temporary != null && temporary.exists() && !temporary.delete()) {
                    Log.w(TAG, "Could not remove temporary digest index");
                }
            }
        }
    }

    @ReactMethod
    public void exportTasks(String text, Promise promise) {
        try {
            File dir = new File("/storage/emulated/0/MyStyle");
            if (!dir.isDirectory()) throw new IllegalStateException("MyStyle folder is unavailable");
            File file = File.createTempFile("ProducteeV-tasks-", ".txt", dir);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
            }
            promise.resolve(file.getAbsolutePath());
        } catch (Exception e) {
            promise.reject("EXPORT_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    // ---- .note identifiers -------------------------------------------------

    /**
     * FILE_ID of a note and PAGEID of a 1-based page, read from the .note file:
     * the header holds FILE_ID; the last 4 bytes point to the footer, whose
     * PAGEn tags point to length-prefixed page blocks holding PAGEID.
     */
    @ReactMethod
    public void noteIds(String path, int page1, Promise promise) {
        WritableMap out = Arguments.createMap();
        out.putString("fileId", "");
        out.putString("pageId", "");
        try (RandomAccessFile raf = new RandomAccessFile(path, "r")) {
            long size = raf.length();
            byte[] head = new byte[(int) Math.min(size, 4096)];
            raf.readFully(head);
            Matcher fm = Pattern.compile("<FILE_ID:([^>]*)>").matcher(new String(head, StandardCharsets.ISO_8859_1));
            if (fm.find()) out.putString("fileId", fm.group(1));

            raf.seek(size - 4);
            long footerAddr = readU32(raf);
            String footer = readBlock(raf, footerAddr, size);
            Matcher pm = Pattern.compile("<PAGE" + page1 + ":(\\d+)>").matcher(footer);
            if (pm.find()) {
                String block = readBlock(raf, Long.parseLong(pm.group(1)), size);
                Matcher im = Pattern.compile("<PAGEID:([^>]*)>").matcher(block);
                if (im.find()) out.putString("pageId", im.group(1));
            }
        } catch (Exception e) {
            Log.w(TAG, "noteIds failed", e);
        }
        promise.resolve(out);
    }

    private static long readU32(RandomAccessFile raf) throws Exception {
        byte[] b = new byte[4];
        raf.readFully(b);
        return (b[0] & 0xFFL) | ((b[1] & 0xFFL) << 8) | ((b[2] & 0xFFL) << 16) | ((b[3] & 0xFFL) << 24);
    }

    private static String readBlock(RandomAccessFile raf, long addr, long size) throws Exception {
        if (addr <= 0 || addr + 4 > size) return "";
        raf.seek(addr);
        long len = readU32(raf);
        if (len <= 0 || addr + 4 + len > size || len > 4_000_000) return "";
        byte[] b = new byte[(int) len];
        raf.readFully(b);
        return new String(b, StandardCharsets.ISO_8859_1);
    }

    // ---- Native To-Do provider ------------------------------------------------

    private static String md5(String s) throws Exception {
        byte[] d = MessageDigest.getInstance("MD5").digest(s.getBytes(StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        for (byte x : d) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    /**
     * Insert a needsAction task into the To-Do inbox, mirroring TaskActivity.createTask.
     * linkJson is the To-Do app's LinkInfo JSON; it is stored Base64-encoded like Utils.compress.
     */
    @ReactMethod
    public void createTask(String title, double dueTime, String linkJson, boolean reminder, Promise promise) {
        try {
            long now = System.currentTimeMillis();
            String t = title.length() > 199 ? title.substring(0, 199) : title;
            String taskId = md5(t + now);
            ContentValues v = new ContentValues();
            v.putNull("taskListId");
            v.put("taskId", taskId);
            v.put("title", t);
            v.putNull("detail");
            v.put("lastModified", now);
            v.putNull("recurrence");
            v.put("isReminderOn", reminder ? 1 : 0);
            v.put("status", "needsAction");
            v.putNull("importance");
            v.put("dueTime", (long) dueTime);
            v.put("completedTime", 0L);
            if (linkJson == null || linkJson.isEmpty()) v.putNull("links");
            else v.put("links", java.util.Base64.getEncoder().encodeToString(linkJson.getBytes(StandardCharsets.UTF_8)));
            v.put("deleted", 0);
            v.put("hasSync", 0);
            v.put("sort", 0);
            v.put("sortCompleted", 0);
            v.put("sortTime", now);
            v.put("plannedSort", 0);
            v.put("plannedSortTime", 0L);
            Uri r = getReactApplicationContext().getContentResolver().insert(TASKS, v);
            if (r == null) {
                promise.reject("INSERT_FAILED", "provider returned null");
                return;
            }
            promise.resolve(taskId);
        } catch (Exception e) {
            promise.reject("INSERT_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    /** Current state of the given tasks: [{taskId,title,status,deleted,dueTime}] (missing ids omitted). */
    @ReactMethod
    public void getTasks(ReadableArray ids, Promise promise) {
        WritableArray out = Arguments.createArray();
        if (ids == null || ids.size() == 0) {
            promise.resolve(out);
            return;
        }
        StringBuilder where = new StringBuilder("taskId IN (");
        String[] args = new String[ids.size()];
        for (int i = 0; i < ids.size(); i++) {
            where.append(i == 0 ? "?" : ",?");
            args[i] = ids.getString(i);
        }
        where.append(")");
        ContentResolver cr = getReactApplicationContext().getContentResolver();
        try (Cursor c = cr.query(TASKS, new String[]{"taskId", "title", "status", "deleted", "dueTime"},
                where.toString(), args, null)) {
            if (c == null) throw new IllegalStateException("To-Do provider returned no cursor");
            while (c.moveToNext()) {
                WritableMap m = Arguments.createMap();
                m.putString("taskId", c.getString(0));
                m.putString("title", c.getString(1));
                m.putString("status", c.getString(2));
                m.putBoolean("deleted", c.getInt(3) != 0);
                m.putDouble("dueTime", c.getLong(4));
                out.pushMap(m);
            }
            promise.resolve(out);
        } catch (Exception e) {
            promise.reject("QUERY_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    /** Mark a task completed, as ticking it in the To-Do app does. */
    @ReactMethod
    public void completeTask(String taskId, Promise promise) {
        try {
            long now = System.currentTimeMillis();
            ContentValues v = new ContentValues();
            v.put("status", "completed");
            v.put("completedTime", now);
            v.put("lastModified", now);
            v.put("sortCompleted", 0);
            int n = getReactApplicationContext().getContentResolver()
                    .update(TASKS, v, "taskId=? AND status='needsAction'", new String[]{taskId});
            promise.resolve(n > 0);
        } catch (Exception e) {
            promise.reject("UPDATE_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    // ---- Navigation ------------------------------------------------------------

    @ReactMethod
    public void openTodo(String taskId, Promise promise) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setComponent(new ComponentName("com.ratta.supernote.task", "com.ratta.supernote.task.TaskActivity"));
            if (taskId != null && !taskId.isEmpty()) i.putExtra("taskId", taskId);
            i.putExtra("name", "note");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getReactApplicationContext().startActivity(i);
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("OPEN_TODO_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    /** Open a note at a 1-based page. */
    @ReactMethod
    public void openNote(String path, int page1, Promise promise) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setComponent(new ComponentName("com.ratta.supernote.note",
                    "com.ratta.supernote.note.view.NoteInsidePagesActivity"));
            i.putExtra("file_path", path);
            if (page1 > 0) i.putExtra("page", page1);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getReactApplicationContext().startActivity(i);
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("OPEN_NOTE_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    // ---- Event-driven To-Do synchronization ---------------------------------

    @ReactMethod
    public void startTaskObserver(Promise promise) {
        if (taskObserver == null) {
            taskObserver = new ContentObserver(main) {
                @Override
                public void onChange(boolean selfChange) {
                    main.removeCallbacks(notifyTaskChange);
                    main.postDelayed(notifyTaskChange, 1000);
                }
            };
            try {
                getReactApplicationContext().getContentResolver()
                        .registerContentObserver(TASKS, true, taskObserver);
            } catch (Exception e) {
                taskObserver = null;
                promise.reject("OBSERVE_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
                return;
            }
        }
        promise.resolve(true);
    }

    @Override
    public void invalidate() {
        main.removeCallbacks(notifyTaskChange);
        if (taskObserver != null) {
            getReactApplicationContext().getContentResolver().unregisterContentObserver(taskObserver);
            taskObserver = null;
        }
        super.invalidate();
    }
}
