package nebrio.testing

/** One made-up diagram of each kind the app draws, as an agent would write it, and sources that try something (SAFETY TS-125). */
object DiagramSamples {
    val flow = """
        flowchart TD
            A[Tide report arrives] --> B{Readable?}
            B -->|yes| C[Store the levels]
            B -- no --> D(Ask the gauge again)
            D --> A
            C --> E[(levels.db)]
            C --> F[[Draw the curve]]
            F & E --> G((Done))
            style A fill:#f9f,stroke:#333
            classDef late fill:#fdd
            class D late
    """.trimIndent()

    val frames = """
        graph LR
            subgraph phone [The phone]
                ui["Chat page"] --> store[(Copy on the phone)]
            end
            subgraph house [At home]
                direction TB
                door{{Way in}} ==> live[Live line]
                live -.-> files[/Project files/]
                subgraph agents [Agents]
                    one([Claude Code]) ~~~ two([Codex])
                end
                live --> one & two
            end
            store -- pinned connection --> door
            phone -.->|now and then| files
    """.trimIndent()

    val sequence = """
        sequenceDiagram
            autonumber
            actor P as Person
            participant A as App
            participant S as Server
            P->>+A: Allow this once
            A->>S: ask.answer
            Note over A,S: bound to what was shown
            alt still open
                S-->>A: done
                A-->>P: It goes on
            else settled elsewhere
                S--xA: gone
                A->>A: put the card away
            end
            loop every minute
                A-)S: ping
            end
            deactivate A
            Note right of S: the server keeps<br/>its answer for 8 days
    """.trimIndent()

    val classes = """
        classDiagram
            direction TB
            class Gauge {
                <<interface>>
                +String name
                +read() Level
            }
            class Buoy~T~ {
                -List~T~ kept
                +read() Level
                +drift(int minutes)
            }
            Gauge <|.. Buoy : is one
            Gauge <|-- Pier
            Harbour "1" *-- "many" Gauge : holds
            Harbour o-- Keeper
            Pier : +int depth
            note for Harbour "One for each coast"
    """.trimIndent()

    val states = """
        stateDiagram-v2
            [*] --> Resting
            Resting --> Working : a message
            state Working {
                [*] --> Thinking
                Thinking --> Asking : needs a yes
                Asking --> Thinking : answered
                Thinking --> [*]
            }
            Working --> Resting : done
            state choice <<choice>>
            Working --> choice
            choice --> Failed : no allowance
            choice --> Resting : stopped
            Failed --> [*]
            note right of Failed : says why
    """.trimIndent()

    val entities = """
        erDiagram
            HARBOUR ||--o{ BOAT : "has a berth for"
            BOAT }o--|| KEEPER : "belongs to"
            BOAT {
                int id PK
                string name "as painted"
                int keeper FK
            }
            KEEPER {
                int id PK
                string name
            }
    """.trimIndent()

    val gantt = """
        gantt
            title Repairs at the pier
            dateFormat YYYY-MM-DD
            excludes weekends
            section Planks
            Measure       :done, m1, 2026-03-02, 2d
            Saw and sand  :active, m2, after m1, 4d
            section Rails
            Order iron    :crit, r1, 2026-03-03, 1w
            Fit the rails :r2, after r1 m2, 3d
            Open again    :milestone, after r2, 0d
    """.trimIndent()

    val pie = """
        pie showData title Where the time went
            "Reading" : 42
            "Writing" : 30.5
            "Tests" : 21
            "Waiting" : 6.5
    """.trimIndent()

    val quadrant = """
        quadrantChart
            title What to mend first
            x-axis Little work --> Much work
            y-axis Seldom met --> Often met
            quadrant-1 Plan it
            quadrant-2 Do it now
            quadrant-3 Leave it
            quadrant-4 Think again
            Slow start: [0.3, 0.8]
            Lost draft: [0.2, 0.9]
            New icons: [0.75, 0.2]
    """.trimIndent()

    val columns = """
        xychart-beta
            title "Boats in the harbour"
            x-axis [Jan, Feb, Mar, Apr, May, Jun]
            y-axis "Boats" 0 --> 60
            bar "This year" [12, 15, 22, 35, 48, 52]
            line "Last year" [10, 18, 20, 30, 41, 57]
    """.trimIndent()

    val mind = """
        mindmap
          root((Release))
            Server
              Packages
              Container
            Apps
              Phone
              [Desktop]
            Papers
    """.trimIndent()

    val times = """
        timeline
            title The pier through the years
            section Wood
                1902 : Built of oak
                1931 : Storm : Half of it rebuilt
            section Iron
                1968 : Iron rails
    """.trimIndent()

    val journey = """
        journey
            title Pairing a phone
            section At the computer
              Install the server: 3: Person
              Show the code: 5: Person, Server
            section On the phone
              Scan it: 5: Person
              Allow notifications: 2: Person
    """.trimIndent()

    val commits = """
        gitGraph
            commit id: "first"
            commit
            branch tides
            checkout tides
            commit id: "curve" type: HIGHLIGHT
            commit id: "colours"
            checkout main
            commit tag: "v3.0"
            merge tides id: "joined"
            branch mend
            cherry-pick id: "curve"
            commit type: REVERSE
    """.trimIndent()

    val each: Map<String, String> = linkedMapOf("flow" to flow, "frames" to frames, "sequence" to sequence, "classes" to classes, "states" to states, "entities" to entities, "gantt" to gantt, "pie" to pie,
        "quadrant" to quadrant, "columns" to columns, "mind" to mind, "times" to times, "journey" to journey, "commits" to commits)

    /** 200 boxes, each with a sentence, in ten frames: what the bounds were reckoned for. */
    val large: String = buildString {
        append("flowchart TD\n")
        for (f in 0 until 10) { append("subgraph f$f [Part ${f + 1} of the harbour]\n"); for (i in 0 until 20) append("n${f * 20 + i}[Step ${f * 20 + i} looks at the tide]\n"); append("end\n") }
        for (i in 1 until 200) append("n${(i - 1) / 2} --> n$i\n")
        for (i in 0 until 180 step 9) append("n$i -->|again| n${i + 17}\n")
    }

    /** Each tries to run, load, open or loosen something. */
    val tricks: Map<String, String> = linkedMapOf(
        "a script in a label" to "flowchart TD\n A[\"<script>fetch('https://tide.example/x')</script>\"] --> B[fine]",
        "a picture by address" to "flowchart TD\n A[\"<img src='https://tide.example/pixel.png' onerror='alert(1)'>\"] --> B",
        "an address at a press" to "flowchart TD\n A[Press me] --> B\n click A \"https://tide.example/\" \"Go\" _blank\n click B call shout()",
        "a loosened setting" to "%%{init: {\"securityLevel\": \"loose\", \"theme\": \"base\", \"themeCSS\": \"@import url(https://tide.example/x.css)\"}}%%\nflowchart TD\n A --> B",
        "a loosened setting before it" to "---\nconfig:\n  securityLevel: loose\n---\nflowchart TD\n A --> B",
        "a link in a class" to "classDiagram\n class Gauge\n link Gauge \"https://tide.example/\" \"Go\"\n callback Gauge \"shout\"",
        "links of a participant" to "sequenceDiagram\n participant A\n link A: Go @ https://tide.example/\n A->>B: [here](javascript:alert)",
    )
}
