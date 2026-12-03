import java.io.File;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAKey;
import java.security.interfaces.RSAPrivateKey;
import java.util.Arrays;
import java.util.HexFormat;

class CheckAndroid {
    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isEmpty()) {
            throw new IllegalArgumentException();
        }
        return value;
    }

    public static void main(String[] args) {
        char[] storePassword = null;
        char[] keyPassword = null;
        String stage = "input";
        int exitCode = 0;
        try {
            storePassword = requiredEnvironment("TRIBE_ANDROID_STORE_PASSWORD").toCharArray();
            keyPassword = requiredEnvironment("TRIBE_ANDROID_KEY_PASSWORD").toCharArray();
            String alias = requiredEnvironment("TRIBE_ANDROID_KEY_ALIAS");

            stage = "open_keystore";
            KeyStore store = KeyStore.getInstance(new File(args[0]), storePassword);

            stage = "recover_private_key";
            if (!(store.getKey(alias, keyPassword) instanceof RSAPrivateKey key)) {
                throw new IllegalArgumentException();
            }

            stage = "validate_certificate";
            if (!(store.getCertificate(alias) instanceof X509Certificate cert) ||
                !(cert.getPublicKey() instanceof RSAKey publicKey) ||
                !publicKey.getModulus().equals(key.getModulus()) ||
                publicKey.getModulus().bitLength() < 2048) {
                throw new IllegalArgumentException();
            }
            cert.checkValidity();
            String fingerprint = HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(cert.getEncoded())
            );
            System.out.println("android_upload_private_key_accessible=true");
            System.out.println("android_upload_cert_sha256=" + fingerprint);

            stage = "compare_independent_pin";
            String expected = System.getenv("TRIBE_EXPECTED_UPLOAD_CERT_SHA256");
            if (expected == null || expected.isEmpty()) {
                System.out.println("android_upload_cert_independent_pin=unavailable");
            } else if (expected.matches("[a-f0-9]{64}") && expected.equals(fingerprint)) {
                System.out.println("android_upload_cert_independent_pin=match");
            } else {
                System.out.println("android_upload_cert_independent_pin=mismatch");
                throw new IllegalArgumentException();
            }
        } catch (Exception failure) {
            System.err.println("android_signing_preflight_failed_stage=" + stage);
            exitCode = 1;
        } finally {
            if (storePassword != null) Arrays.fill(storePassword, '\0');
            if (keyPassword != null) Arrays.fill(keyPassword, '\0');
        }
        System.exit(exitCode);
    }
}
