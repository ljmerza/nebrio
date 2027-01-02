package nebrio.connection

import nebrio.model.connection.Address
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.never
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LinksTest : Base() {
    private val fp = "5e8f1d2c3b4a59687766554433221100ffeeddccbbaa99887766554433221100"
    private val code = "Q4L4H-YUTRU-2DFFC-WD4GN-U2MY7"
    private fun link(extra: String = "", host: String = "172.26.3.20:6327") = "https://$host/join#speaks=1&proof=$fp&code=$code&at=172.26.3.20:6327,%5Bfd52:8e1:77::3%5D:6327&name=attic-box$extra"

    private fun found(text: String, from: PairingLink.From = PairingLink.From.Pasted): PairingLink =
        (PairingLinks.find(text, from) as LinkFinding.Found).link

    @Test fun `C-4 a link in the middle of a chat message is found`() {
        val l = found("hey, here it is: ${link()}. Tell me if it works!")
        assertEquals("attic-box", l.claimedName)
        assertEquals(code, l.code)
        assertEquals(fp, l.fingerprint)
        assertEquals(listOf(Address("172.26.3.20", 6327), Address("fd52:8e1:77::3", 6327)), l.addresses)
        val h = found("(nebrio://join#speaks=1&proof=$fp&code=$code&at=172.26.3.4:6327&name=attic-box)")
        assertEquals(listOf(Address("172.26.3.4", 6327)), h.addresses)
    }

    @Test fun `the link as the browser has it on the pairing page's other faces is the same link`() {
        for (face in listOf("open", "download")) assertEquals(found(link()), found(link().replace("/join#", "/join?$face#")))
        assertEquals(LinkFinding.NotALink, PairingLinks.find(link().replace("/join#", "/join?elsewhere#"), PairingLink.From.Pasted))
        assertEquals("nothing but the pairing page's address", LinkFinding.NotALink, PairingLinks.find(link().replace("/join#", "/pair#"), PairingLink.From.Pasted))
    }

    @Test fun `C-10 a link of another version of the protocol says which side to update, whatever else is in it`() {
        fun other(speaks: String) = PairingLinks.find("nebrio://join#speaks=$speaks&later=x", PairingLink.From.Scanned)
        assertEquals(LinkFinding.OtherVersion(PairingFailure.VersionsApart.Side.App), other("2,3"))
        assertEquals(LinkFinding.OtherVersion(PairingFailure.VersionsApart.Side.Server), other("0"))
        assertEquals("one of them is ours, and the rest is missing", LinkFinding.NotALink, other("1,2"))
        assertTrue("it goes to pairing, never on as words", PairingLinks.holdsLink("nebrio://join#speaks=2&code=$code"))
        assertFalse(PairingLinks.holdsLink("milk and bread"))
    }

    @Test fun `the code is taken as it is shown, in groups or without, and only at its full length`() {
        assertEquals(code, found(link()).code)
        val whole = code.replace("-", "")
        assertEquals(whole, found(link().replace(code, whole)).code)
        for (bad in listOf(whole.dropLast(1), whole + "A", whole.dropLast(1) + "!")) assertEquals(bad, LinkFinding.NotALink, PairingLinks.find(link().replace(code, bad), PairingLink.From.Pasted))
    }

    @Test fun `C-5 a shopping list holds no link and says so`() {
        val f = PairingLinks.find("eggs\nmilk\nbread\nhttps://shop.example/join", PairingLink.From.Pasted)
        assertEquals(LinkFinding.NotALink, f)
        assertEquals(PairingFailure.NotAPairingLink, f.failure)
    }

    @Test fun `a paste over 4096 characters is turned away for its length`() {
        val f = PairingLinks.find("x".repeat(5000) + link(), PairingLink.From.Pasted)
        assertEquals(LinkFinding.TooLong(4096), f)
    }

    @Test fun `CS-10 without a valid fingerprint or code no address is used`() {
        assertEquals(LinkFinding.NotALink, PairingLinks.find(link().replace(fp, fp.dropLast(1)), PairingLink.From.Pasted))
        assertEquals(LinkFinding.NotALink, PairingLinks.find(link().replace("code=$code&", ""), PairingLink.From.Pasted))
        assertEquals(LinkFinding.NotALink, PairingLinks.find(link().replace(fp, "z".repeat(64)), PairingLink.From.Pasted))
        // A key twice is ambiguous.
        assertEquals(LinkFinding.NotALink, PairingLinks.find(link("&proof=$fp"), PairingLink.From.Pasted))
    }

    @Test fun `CS-10 public addresses are dropped and the claim cleaned`() {
        val l = found(link("&paired=9.9.9.9:6327", host = "198.51.100.24:6327").replace("name=attic-box", "name=attic%E2%80%AEbox%0Aevil%20%20name"))
        assertTrue(l.addresses.none { it.host == "198.51.100.24" })
        assertNull(l.pairedAddress)
        assertEquals("atticbox evil name", l.claimedName)
        // Only public addresses: not a link.
        assertEquals(LinkFinding.NotALink, PairingLinks.find("https://198.51.100.24:1/join#speaks=1&proof=$fp&code=$code&at=8.8.8.8:1", PairingLink.From.Pasted))
    }

    @Test fun `CS-10 a name is cut at 64 characters`() {
        assertEquals(64, PairingLinks.cleanClaim("a".repeat(100), 64).length)
        assertEquals("wet moss", PairingLinks.cleanClaim(" \u200Bwet\u200B\t\u2003 moss\n", 64))
    }

    @Test fun `CS-10 a name keeps the vowels and tones it is written with, and loses what is piled on`() {
        // "House of books" in Hindi, "small room" in Thai, "library" in vowelled Hebrew, and Vietnamese with its marks apart.
        for (name in listOf("किताबों का घर", "ห้องเล็กที่นี่", "סִפְרִיָּה", "Thu\u031B vie\u0323\u0302n", "工具房", "مكتبة")) assertEquals(name, PairingLinks.cleanClaim(name, 64))
        assertEquals("shed\u0301\u0301", PairingLinks.cleanClaim("shed" + "\u0301".repeat(40), 64))
        // The Braille cell without a dot is a blank, and Korean's fillers are nothing.
        assertEquals("a b", PairingLinks.cleanClaim("a\u2800\u2800b\u3164", 64))
        // Cut between whole letters: the last one goes with all its marks.
        assertEquals("ki", PairingLinks.cleanClaim("kie\u0323\u0302t", 4))
        assertEquals("kie\u0323\u0302", PairingLinks.cleanClaim("kie\u0323\u0302t", 5))
    }

    @Test fun `C-6 an outside link with nine addresses shows four and counts five, and backing out sends nothing`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val gates = (1..9).map { s.gate() }
        val text = s.link(gates.map { it.address })
        w.connections.pairing.offer(text, PairingLink.From.Outside)
        val q = w.connections.pairing.question.value!!
        assertEquals(4, q.shownAddresses.size)
        assertEquals(5, q.moreAddresses)
        assertEquals(q.shownAt + 600, q.armedAt)
        w.connections.pairing.decline()
        assertNull(w.connections.pairing.question.value)
        never("anything sent", 300) { s.seen.isNotEmpty() || gates.any { it.accepted.get() > 0 } }
        assertTrue(w.connections.views.value.isEmpty())
        // The code is not spent: pasting it later pairs.
        w.pair(s, gates.take(1).map { it.address }, link = text)
    }

    @Test fun `C-7 CS-16 a press before the question can have been read does nothing`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Outside)
        val q = w.connections.pairing.question.value!!
        assertFalse(w.connections.pairing.agree(q.shownAt + 100))
        assertTrue(s.seen.isEmpty())
        w.clock.advanceBy(600)
        assertTrue(w.connections.pairing.agree())
        eventually { w.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
    }

    @Test fun `a part only a newer server knows may stand there twice, one it reads may not`() {
        assertEquals(found(link()), found(link("&from=mail&from=chat")))
        assertEquals(LinkFinding.NotALink, PairingLinks.find(link("&name=other"), PairingLink.From.Pasted))
    }

    @Test fun `percent decoding is strict`() {
        assertNull(PairingLinks.percentDecode("%"))
        assertNull(PairingLinks.percentDecode("%4"))
        assertNull(PairingLinks.percentDecode("%zz"))
        assertNull(PairingLinks.percentDecode("%C3"))
        assertEquals("é b", PairingLinks.percentDecode("%C3%A9%20b"))
        assertEquals("a plus is a plus: only a web form writes a space so (RFC 3986 §2.1)", "C++ box", PairingLinks.percentDecode("C++%20box"))
        assertEquals("what came unescaped is whole", "\uD83C\uDFE0 é", PairingLinks.percentDecode("\uD83C\uDFE0%20é"))
    }
}
