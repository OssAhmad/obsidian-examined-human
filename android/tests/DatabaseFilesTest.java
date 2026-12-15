package org.examinedhuman.app;
import java.io.IOException;
import java.util.*;

public class DatabaseFilesTest {
    static final String DB = "Test.db";
    static final byte[] A = new byte[256], B = new byte[512];
    static class Fake implements DatabaseFiles.Folder {
        Map<String,byte[]> files = new HashMap<>();
        Fake backup;
        int reads;
        boolean fail, cleanup;
        public Map<String,DatabaseFiles.Entry> list() {
            Map<String,DatabaseFiles.Entry> map = new HashMap<>();
            files.forEach((name, data) -> map.put(name, new DatabaseFiles.Entry(name, data.length, 1)));
            return map;
        }
        public byte[] read(String name) { if (name.equals(DB)) reads++; return files.get(name); }
        public void create(String name, byte[] bytes) { if(files.putIfAbsent(name,bytes)!=null) throw new AssertionError(); }
        public void rename(String from,String to) throws Exception {
            if(fail && from.endsWith(".new")) throw new IOException("failure");
            if(files.containsKey(to)) throw new AssertionError();
            files.put(to,files.remove(from));
        }
        public void remove(String name) throws Exception {
            if(cleanup) throw new IOException();
            files.remove(name);
        }
        public DatabaseFiles.Folder backups() { if (backup==null) backup=new Fake(); return backup; }
    }
    static void refuses(DatabaseFiles.RunnableCheck check) throws Exception {
        try { check.run(); throw new AssertionError("Should have been rejected"); } catch(IOException expected) { }
    }
    public static void main(String[] args) throws Exception {
        Fake f = new Fake();
        DatabaseFiles files=new DatabaseFiles(f);
        String a=DatabaseFiles.hash(A), b=DatabaseFiles.hash(B);
        files.save(DB,"",A,a,false,0,()->{});
        assert f.files.size()==1 && f.files.get(DB)==A && f.backup==null;
        refuses(()->files.save(DB,"",B,b,false,0,()->{}));
        refuses(()->files.save(DB,b,B,b,false,0,()->{}));
        refuses(()->files.save("../bad.db","",B,b,false,0,()->{}));
        for (String ext:new String[]{"-wal","-journal"}) {
            f.files.put(DB+ext,A);
            int reads=f.reads;
            refuses(()->files.read(DB));
            refuses(()->files.save(DB,a,B,b,false,0,()->{}));
            assert reads==f.reads;
            f.files.remove(DB+ext);
        }
        refuses(()->files.save(DB,a,B,b,false,0,()->f.files.put(DB,B)));
        assert f.files.get(DB)==B && f.files.size()==1;
        f.files.put(DB,A);
        refuses(()->files.save(DB,a,B,b,false,0,()->{throw new IOException("note changed");}));
        f.fail=true;
        refuses(()->files.save(DB,a,B,b,false,0,()->{}));
        assert f.files.size()==1 && f.files.get(DB)==A;
        f.fail=false;
        f.backups();
        f.backup.files.put("unrelated.db",B);
        f.backup.files.put("Test.before-daily-import-20200101000000000.db",B);
        DatabaseFiles.Saved result=files.save(DB,a,B,b,true,1,()->{});
        assert f.files.size()==1 && f.files.get(DB)==B;
        assert f.backup.files.size()==2 && f.backup.files.get(result.backup)==A && f.backup.files.containsKey("unrelated.db");
        f.backup.cleanup=true;
        Thread.sleep(15);
        result=files.save(DB,b,A,a,true,1,()->{});
        assert !result.warning.isEmpty() && f.files.get(DB)==A;
        System.out.println("Storage guard, rollback, backup and retention tests passed");
    }
}
