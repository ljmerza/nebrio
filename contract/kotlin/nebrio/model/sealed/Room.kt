/**
 * How much disk and memory an isolated session may take (`ts/room.ts`; PROTOCOL.md §11.20). All of it only with a server that
 * announces `isolated_room`.
 */
package nebrio.model.sealed

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.ShortText

/** A size in GB, or no limit. A choice shows [Disk] or [Memory], then [NoLimit]. */
sealed interface RoomSize {
    data class UpTo(val gb: Int) : RoomSize
    data object NoLimit : RoomSize
    /** Shown as "set by a newer app"; nothing is chosen. */
    data class Unrecognised(val kind: String) : RoomSize

    companion object {
        val Disk = listOf(5, 10, 20, 50)
        val Memory = listOf(2, 4, 8, 16)
    }
}

/** What each isolated session may take from its next start on. */
@Immutable data class RoomSettings(val disk: RoomSize, val memory: RoomSize)

sealed interface RoomChange {
    data class Disk(val size: RoomSize) : RoomChange
    data class Memory(val size: RoomSize) : RoomChange
}

/** What one may take and has taken. [usedBytes] null: not counted yet, never "nothing". [memoryStops] null: none that is known. */
@Immutable
data class SealedRoom(
    val disk: RoomSize, val memory: RoomSize, val near: Boolean, val most: List<Most>, val usedBytes: Long? = null, val countedAt: At? = null, val memoryStops: MemoryStops? = null,
) {
    /** [where]: a folder, in the session's words, never a link. */
    @Immutable data class Most(val where: ShortText, val bytes: Long)
    @Immutable data class MemoryStops(val times: Int, val program: ShortText, val at: At)
}

/** How the computer stands now, for the page where the sizes are chosen. [says] is the server's sentence for [roomForOne]. */
@Immutable
data class IsolatedRoom(val readAt: At, val disk: Disk, val memory: Memory, val roomForOne: Boolean, val says: String) {
    /** [takenBytes] null: not counted yet. */
    @Immutable data class Disk(val freeBytes: Long, val keptFreeBytes: Long, val takenBytes: Long?)
    /** [ownMachine]: the numbers are those of the machine Docker has for itself. */
    @Immutable data class Memory(val totalBytes: Long, val freeBytes: Long, val takenBytes: Long, val ownMachine: Boolean, val sizes: List<Fits>)
    /** [fits] 0: it can't be chosen. */
    @Immutable data class Fits(val gb: Int, val fits: Int)
}

/** The session asked for hasn't begun: it stands in the line under [waitId], and begins by itself. */
@Immutable
data class StartWaits(val waitId: String, val waitsFor: WaitsFor)

/** What a start in the line waits for. A word only a newer server knows: shown as "waits". */
enum class WaitsFor(val wire: String) { Internet("internet"), Memory("memory"), Place("place"), Room("room"), Unknown("") }
