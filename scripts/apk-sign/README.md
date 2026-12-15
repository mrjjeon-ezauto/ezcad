# Signing the Android APK

CI builds `EZCAD_<v>_android-unsigned.apk` (workflow "Android APK"). Sign it outside CI with the EZCAD key
(kept out of the repo, in the project's key folder `ezcad-keys/android-signing/`):

```sh
curl -fLO https://repo1.maven.org/maven2/com/android/tools/build/apksig/2.3.0/apksig-2.3.0.jar
javac -cp apksig-2.3.0.jar SignApk.java VerifyApk.java
O="--add-exports java.base/sun.security.x509=ALL-UNNAMED --add-exports java.base/sun.security.pkcs=ALL-UNNAMED --add-exports java.base/sun.security.util=ALL-UNNAMED"
java $O -cp apksig-2.3.0.jar:. SignApk <keystore.jks> <keystore.properties> in-unsigned.apk out.apk
java $O -cp apksig-2.3.0.jar:. VerifyApk out.apk
```

APK signature scheme v2 (Android 7+). Always use the same key, or installed apps cannot be updated.
