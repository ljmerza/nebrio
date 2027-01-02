package nebrio.fakes;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The player for tests of the apps: every sample of the contract, by name, with what the contract says it is. */
public final class Samples {
    /**
     * @param id the file's name without {@code .json}
     * @param message the message's name in the contract
     * @param role {@code one}, {@code request} or {@code answer}
     * @param variant what stands behind {@code ~}, or ""
     * @param kind the kind of message
     * @param unknown holds something the contract doesn't list, on purpose
     */
    public record Sample(String id, String message, String role, String variant, String kind, boolean unknown) {}

    // Names are letters, digits, dots, dashes, underscores and `~`: nothing in the list is ever escaped.
    private static final Pattern ROW = Pattern.compile("\\[\"([^\"]*)\",\"([^\"]*)\",\"([^\"]*)\",\"([^\"]*)\",\"([^\"]*)\",(true|false)\\]");

    private final FakeServer server;
    public final List<Sample> all;

    public Samples(FakeServer server) {
        this.server = server;
        List<Sample> list = new ArrayList<>();
        Matcher m = ROW.matcher(server.ask("samples"));
        while (m.find()) list.add(new Sample(m.group(1), m.group(2), m.group(3), m.group(4), m.group(5), m.group(6).equals("true")));
        all = List.copyOf(list);
    }

    /** The sample as JSON on one line. */
    public String text(String id) {
        return server.ask("sample " + id);
    }

    /** Whether {@code json}, on one line, is that sample again; throws when the contract's reader doesn't take it at all. */
    public boolean same(String id, String json) {
        return server.ask("same " + id + " " + json).equals("true");
    }

    /** Throws with the reason unless the contract's reader takes this message. */
    public void reads(String message, String role, String json) {
        server.ask("reads " + message + " " + role + " " + json);
    }
}
