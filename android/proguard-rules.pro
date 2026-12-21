# Widget receivers and alarm receivers are referenced from the manifest; R8 keeps those automatically.
# Nothing is reflected from JavaScript: the WebView talks to the host through a message port only.

# Glance refreshes widgets through WorkManager, which stores its jobs with Room. Both create classes by
# reflection, and their bundled rules (Room 2.2, WorkManager 2.7) predate R8 full mode: a bare
# "-keep class" keeps the name but not the no-argument constructor that reflection needs. Without
# these, a release build crashes at startup ("Failed to create an instance of WorkDatabase") and
# widget refresh jobs cannot create their input merger.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
