package nebrio.fakes;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;

/**
 * The fake server for tests of the apps: starts {@code test/server/serve.ts} with Node and speaks to it line by line. The
 * commands and their answers (JSON as text) are listed there. Plain Java without a library, so that any test can load it.
 *
 * <p>Close it at the end of a test; it also ends by itself when this process does.
 */
public final class FakeServer implements AutoCloseable {
    /** The server refused a command: the test asked for something that isn't there. */
    public static final class No extends RuntimeException {
        private static final long serialVersionUID = 1L;

        No(String why) {
            super(why);
        }
    }

    private final Process process;
    private final BufferedWriter commands;
    private final BufferedReader answers;
    /** {@code host:port}, as a pairing link holds it. */
    public final String address;
    /** SHA-256 of its certificate in hex: what an app pins. */
    public final String fingerprint;

    /**
     * @param node the Node.js program (24 or newer)
     * @param tree the folder that holds {@code test/} (the server's tree), beside which the contract lies
     */
    public FakeServer(Path node, Path tree) throws IOException {
        process = new ProcessBuilder(List.of(node.toString(), tree.resolve("test/server/serve.ts").toString()))
                .redirectError(ProcessBuilder.Redirect.INHERIT)
                .start();
        commands = new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8));
        answers = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8));
        String first = answers.readLine();
        if (first == null || !first.startsWith("ready ")) {
            process.destroy();
            throw new IOException("the fake server didn't start");
        }
        String[] words = first.split(" ");
        address = words[1];
        fingerprint = words[2];
    }

    /** Sends one command and waits for its answer: JSON as text, or "" when there is nothing to say. */
    public synchronized String ask(String command) {
        if (command.indexOf('\n') >= 0) throw new IllegalArgumentException("a command is one line");
        try {
            commands.write(command);
            commands.write('\n');
            commands.flush();
            String answer = answers.readLine();
            if (answer == null) throw new IOException("the fake server is gone");
            if (answer.startsWith("no ")) throw new No(answer.substring(3));
            return answer.length() > 3 ? answer.substring(3) : "";
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public void close() throws IOException {
        commands.close();
        try {
            process.waitFor();
        } catch (InterruptedException e) {
            process.destroy();
            Thread.currentThread().interrupt();
        }
    }
}
