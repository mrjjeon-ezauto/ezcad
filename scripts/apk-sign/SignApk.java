import com.android.apksig.ApkSigner;
import java.io.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.*;

public class SignApk {
  // usage: SignApk <keystore> <propsfile> <in.apk> <out.apk>
  public static void main(String[] a) throws Exception {
    Properties p = new Properties();
    try (FileInputStream f = new FileInputStream(a[1])) { p.load(f); }
    KeyStore ks = KeyStore.getInstance("PKCS12");
    try (FileInputStream f = new FileInputStream(a[0])) { ks.load(f, p.getProperty("storePassword").toCharArray()); }
    String alias = p.getProperty("keyAlias");
    PrivateKey key = (PrivateKey) ks.getKey(alias, p.getProperty("keyPassword").toCharArray());
    X509Certificate cert = (X509Certificate) ks.getCertificate(alias);
    ApkSigner.SignerConfig sc = new ApkSigner.SignerConfig.Builder("EZCAD", key, Collections.singletonList(cert)).build();
    new ApkSigner.Builder(Collections.singletonList(sc))
      .setInputApk(new File(a[2])).setOutputApk(new File(a[3]))
      .setV1SigningEnabled(false).setV2SigningEnabled(true).setMinSdkVersion(24)
      .build().sign();
    System.out.println("signed " + a[3]);
  }
}
