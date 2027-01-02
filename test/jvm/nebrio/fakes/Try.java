package nebrio.fakes;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.HexFormat;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedTrustManager;

/** Tries the loader the way an app's test uses it; {@code test/server/serve.test.ts} runs it. */
final class Try {
    public static void main(String[] args) throws Exception {
        try (FakeServer server = new FakeServer(Path.of(args[0]), Path.of(args[1]))) {
            Samples samples = new Samples(server);
            System.out.println("samples " + samples.all.size());
            System.out.println("hello " + hello(server, server.fingerprint).contains("\"product\":\"nebrio\""));
            try {
                hello(server, "0".repeat(64));
                System.out.println("stranger taken");
            } catch (java.io.IOException e) {
                System.out.println("stranger refused");
            }
            System.out.println("same " + samples.same("chat.follow.request", samples.text("chat.follow.request")));
            try {
                server.ask("event nothing");
            } catch (FakeServer.No e) {
                System.out.println("refused " + e.getMessage());
            }
        }
    }

    private static String hello(FakeServer server, String pin) throws Exception {
        SSLContext tls = SSLContext.getInstance("TLS");
        tls.init(null, new TrustManager[] {new Pinned(pin)}, null);
        HttpRequest ask = HttpRequest.newBuilder(URI.create("https://" + server.address + "/v1/hello")).build();
        return HttpClient.newBuilder().sslContext(tls).build().send(ask, HttpResponse.BodyHandlers.ofString()).body();
    }

    /** Trusts one certificate, by its fingerprint, whatever name it is for. */
    private static final class Pinned extends X509ExtendedTrustManager {
        private final String pin;

        Pinned(String pin) {
            this.pin = pin;
        }

        private void check(X509Certificate[] chain) throws CertificateException {
            try {
                if (HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded())).equals(pin)) return;
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new CertificateException(e);
            }
            throw new CertificateException("not the pinned one");
        }

        @Override public void checkServerTrusted(X509Certificate[] c, String a) throws CertificateException { check(c); }
        @Override public void checkServerTrusted(X509Certificate[] c, String a, java.net.Socket s) throws CertificateException { check(c); }
        @Override public void checkServerTrusted(X509Certificate[] c, String a, SSLEngine e) throws CertificateException { check(c); }
        @Override public void checkClientTrusted(X509Certificate[] c, String a) throws CertificateException { check(c); }
        @Override public void checkClientTrusted(X509Certificate[] c, String a, java.net.Socket s) throws CertificateException { check(c); }
        @Override public void checkClientTrusted(X509Certificate[] c, String a, SSLEngine e) throws CertificateException { check(c); }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }
}
