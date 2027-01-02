import java.awt.EventQueue;
import java.awt.Rectangle;
import java.awt.Robot;
import java.awt.Window;
import java.awt.event.InputEvent;
import java.awt.event.KeyEvent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import javax.accessibility.AccessibleContext;

/**
 * Eyes and a hand in the installed app, on every system: the packages' tries give it to the app's own Java by JAVA_TOOL_OPTIONS=-javaagent:eyes.jar=<folder>.
 * Four times a second it writes the words on the app's windows to <folder>/seen, one a line, as a screen reader finds them. A file <folder>/do is done once
 * and taken away: "enter", or "click <words>". Where nothing could be seen or done, <folder>/missed says why.
 */
public class Eyes {
    private record Seen(String words, Rectangle at) {}

    public static void premain(String folder) {
        Path seen = Path.of(folder, "seen"), todo = Path.of(folder, "do");
        // The first start alone: one that only hands a link on, or was asked by a package, has nothing to show.
        Thread t = new Thread(() -> {
            while (true) {
                try {
                    Thread.sleep(250);
                    if (Window.getWindows().length == 0) continue;
                    List<Seen> all = look();
                    StringBuilder out = new StringBuilder();
                    for (Seen s : all) out.append(s.words.replace('\n', ' ')).append('\n');
                    Path beside = Path.of(folder, "seen." + ProcessHandle.current().pid());
                    Files.writeString(beside, out);
                    Files.move(beside, seen, StandardCopyOption.REPLACE_EXISTING);
                    if (!Files.exists(todo)) continue;
                    String what = Files.readString(todo).strip();
                    Robot robot = new Robot();
                    if (what.equals("enter")) { robot.keyPress(KeyEvent.VK_ENTER); robot.keyRelease(KeyEvent.VK_ENTER); }
                    if (what.startsWith("click ")) for (int i = all.size() - 1; i >= 0; i--) if (all.get(i).words.equals(what.substring(6))) {
                        Rectangle r = all.get(i).at;
                        robot.mouseMove(r.x + r.width / 2, r.y + r.height / 2);
                        robot.mousePress(InputEvent.BUTTON1_DOWN_MASK);
                        robot.mouseRelease(InputEvent.BUTTON1_DOWN_MASK);
                        break;
                    }
                    robot.waitForIdle();
                    Files.delete(todo);
                } catch (Throwable e) {
                    // Mostly a window that is just being made or taken away; looked at again.
                    try { Files.writeString(Path.of(folder, "missed"), e + "\n" + (e.getStackTrace().length > 0 ? e.getStackTrace()[0] : "") + "\n"); } catch (java.io.IOException out) { }
                }
            }
        }, "eyes");
        t.setDaemon(true);
        t.start();
    }

    private static List<Seen> look() throws Exception {
        List<Seen> out = new ArrayList<>();
        EventQueue.invokeAndWait(() -> {
            for (Window w : Window.getWindows()) if (w.isShowing()) walk(w.getAccessibleContext(), 0, out);
        });
        return out;
    }

    private static void walk(AccessibleContext c, int depth, List<Seen> out) {
        if (c == null || depth > 80) return;
        String words = "";
        if (c.getAccessibleName() != null) words = c.getAccessibleName();
        else if (c.getAccessibleDescription() != null) words = c.getAccessibleDescription();
        if (!words.isBlank() && c.getAccessibleComponent() != null) {
            try { out.add(new Seen(words, new Rectangle(c.getAccessibleComponent().getLocationOnScreen(), c.getAccessibleComponent().getSize()))); } catch (RuntimeException e) { }
        }
        for (int i = 0; i < c.getAccessibleChildrenCount(); i++) { var k = c.getAccessibleChild(i); if (k != null) walk(k.getAccessibleContext(), depth + 1, out); }
    }
}
