import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.file.*;

/**
 * How long a cold start takes: starts the command, looks at the display's middle until something is drawn, then until
 * words are (light pixels), and says both with the memory the program holds five seconds later.
 * Inside stage.py: java Watch.java <times> command...   Each start has a new empty home, removed after.
 */
public class Watch {
    static int light(BufferedImage i) {
        int n = 0;
        for (int y = 0; y < i.getHeight(); y += 2) for (int x = 0; x < i.getWidth(); x++) { int p = i.getRGB(x, y); if (((p >> 16) & 255) > 200 && ((p >> 8) & 255) > 200) n++; }
        return n;
    }

    public static void main(String[] a) throws Exception {
        Robot r = new Robot();
        for (int k = 0; k < Integer.parseInt(a[0]); k++) {
            Path home = Files.createTempDirectory(Path.of(System.getProperty("java.io.tmpdir")), "cold");
            ProcessBuilder b = new ProcessBuilder(java.util.Arrays.copyOfRange(a, 1, a.length)).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD);
            b.environment().put("HOME", home.toString()); b.environment().put("XDG_DATA_HOME", home + "/d"); b.environment().put("XDG_CONFIG_HOME", home + "/c");
            b.environment().put("PATH", "/nonexistent");
            long t0 = System.nanoTime(), drawn = 0, words = 0;
            Process p = b.start();
            while (words == 0 && System.nanoTime() - t0 < 60_000_000_000L) {
                BufferedImage i = r.createScreenCapture(new Rectangle(300, 20, 680, 300));
                long ms = (System.nanoTime() - t0) / 1_000_000;
                if (drawn == 0 && (i.getRGB(340, 150) & 0xffffff) != 0) drawn = ms;
                if (light(i) > 300) words = ms;
                Thread.sleep(5);
            }
            Thread.sleep(5000);
            StringBuilder mem = new StringBuilder();
            java.util.stream.Stream.concat(java.util.stream.Stream.of(p.toHandle()), p.descendants()).forEach(h -> {
                try { for (String l : Files.readAllLines(Path.of("/proc/" + h.pid() + "/status"))) if (l.startsWith("VmRSS")) mem.append(' ').append(l.replaceAll("\\s+", " ")); } catch (Exception e) { }
            });
            System.out.println("start " + (k + 1) + ": window drawn " + drawn + " ms, words " + words + " ms;" + mem);
            p.descendants().forEach(ProcessHandle::destroyForcibly); p.destroyForcibly().waitFor();
            try (var s = Files.walk(home)) { s.sorted(java.util.Comparator.reverseOrder()).map(Path::toFile).forEach(File::delete); }
        }
        System.exit(0);
    }
}
