package nebrio.diagram

/**
 * Places on a line, as near to one another as they are wanted and no nearer than they may be: for each [edge],
 * `at[head] - at[tail]` is at least its least distance, and the sum of the distances times their weights is as small as it
 * gets. The method is the network simplex, as Gansner, Koutsofios, North and Vo describe it for graphs ("A Technique for Drawing
 * Directed Graphs", 1993). Both the rows of a graph and the places within them are found so.
 */
internal class Simplex(private val n: Int, private val watch: Watch) {
    private var tail = IntArray(64); private var head = IntArray(64); private var least = IntArray(64); private var weight = IntArray(64)
    private var m = 0

    fun edge(from: Int, to: Int, distance: Int, pull: Int) {
        watch.step()
        if (m == tail.size) { tail = tail.copyOf(m * 2); head = head.copyOf(m * 2); least = least.copyOf(m * 2); weight = weight.copyOf(m * 2) }
        tail[m] = from; head[m] = to; least[m] = distance; weight[m] = pull; m++
    }

    private val at = IntArray(n)
    private fun slack(e: Int) = at[head[e]] - at[tail[e]] - least[e]

    /** Node 0 must reach every other one. The edges must have no circle. */
    fun solve(): IntArray {
        if (n <= 1) return at
        longest()
        val inTree = BooleanArray(m)
        tightTree(inTree)
        val lack = LongArray(n)
        for (e in 0 until m) { lack[tail[e]] += weight[e].toLong(); lack[head[e]] -= weight[e].toLong() }
        val parent = IntArray(n); val via = IntArray(n); val order = IntArray(n); val first = IntArray(n); val last = IntArray(n)
        val sum = LongArray(n)
        // Each round makes it better or leaves it as good; where only the latter goes on, what is there is good enough.
        var idle = 0
        while (idle < 2 * n) {
            hang(inTree, parent, via, order, first, last)
            for (v in 0 until n) sum[v] = lack[v]
            for (i in n - 1 downTo 1) { val v = order[i]; sum[parent[v]] += sum[v] }
            var leave = -1; var worst = 0L
            for (i in 1 until n) { val v = order[i]; val cut = if (tail[via[v]] == v) sum[v] else -sum[v]; if (cut < worst) { worst = cut; leave = v } }
            if (leave < 0) return at
            // The tree falls in two at that edge: the nearest edge that leads the other way joins them again.
            val below = tail[via[leave]] == leave
            var enter = -1; var near = Int.MAX_VALUE
            for (e in 0 until m) {
                if (inTree[e]) continue
                val t = first[tail[e]] in first[leave]..last[leave]; val h = first[head[e]] in first[leave]..last[leave]
                if (t == h || h != below) continue
                val s = slack(e)
                if (s < near) { near = s; enter = e; if (s == 0) break }
            }
            if (enter < 0) return at
            if (near != 0) { idle = 0; val by = if (below) -near else near; for (i in first[leave]..last[leave]) at[order[i]] += by } else idle++
            inTree[via[leave]] = false; inTree[enter] = true
            watch.step()
        }
        return at
    }

    /** Every place as far forward as its edges push it. */
    private fun longest() {
        val open = IntArray(n); val start = IntArray(n + 1); val out = IntArray(m)
        for (e in 0 until m) { open[head[e]]++; start[tail[e] + 1]++ }
        for (v in 0 until n) start[v + 1] += start[v]
        val fill = start.copyOf()
        for (e in 0 until m) out[fill[tail[e]]++] = e
        val queue = IntArray(n); var q = 0; var end = 0
        for (v in 0 until n) if (open[v] == 0) queue[end++] = v
        while (q < end) { watch.step(); val v = queue[q++]
            for (i in start[v] until start[v + 1]) { val e = out[i]; val h = head[e]; at[h] = maxOf(at[h], at[v] + least[e]); if (--open[h] == 0) queue[end++] = h } }
        check(end == n) { "a circle" }
    }

    /** A tree of edges that are as short as they may be; what doesn't hang together yet is moved up to it. */
    private fun tightTree(inTree: BooleanArray) {
        val inside = BooleanArray(n); inside[0] = true
        var size = 1
        while (true) {
            var grew = true
            while (grew) { grew = false
                for (e in 0 until m) { val t = inside[tail[e]]; if (t != inside[head[e]] && slack(e) == 0) { inTree[e] = true; inside[tail[e]] = true; inside[head[e]] = true; size++; grew = true } }
                watch.step()
            }
            if (size == n) return
            var best = -1; var near = Int.MAX_VALUE
            for (e in 0 until m) if (inside[tail[e]] != inside[head[e]] && slack(e) < near) { near = slack(e); best = e }
            check(best >= 0) { "not one piece" }
            val by = if (inside[head[best]]) -near else near
            for (v in 0 until n) if (inside[v]) at[v] += by
        }
    }

    private fun hang(inTree: BooleanArray, parent: IntArray, via: IntArray, order: IntArray, first: IntArray, last: IntArray) {
        val start = IntArray(n + 1); val next = IntArray(2 * (n - 1))
        for (e in 0 until m) if (inTree[e]) { start[tail[e] + 1]++; start[head[e] + 1]++ }
        for (v in 0 until n) start[v + 1] += start[v]
        val fill = start.copyOf()
        for (e in 0 until m) if (inTree[e]) { next[fill[tail[e]]++] = e; next[fill[head[e]]++] = e }
        val stack = IntArray(n); var top = 0; var count = 0
        val turn = start.copyOf()
        stack[top++] = 0; parent[0] = -1; via[0] = -1; first[0] = 0; order[count++] = 0
        while (top > 0) {
            val v = stack[top - 1]
            if (turn[v] == start[v + 1]) { last[v] = count - 1; top--; continue }
            val e = next[turn[v]++]
            if (e == via[v]) continue
            val o = if (tail[e] == v) head[e] else tail[e]
            parent[o] = v; via[o] = e; first[o] = count; order[count++] = o; stack[top++] = o
        }
    }
}
