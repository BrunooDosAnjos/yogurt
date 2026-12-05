import AppKit
import Foundation

private final class FixtureBoard: DictationPasteboard {
    var changeCount = 0
    var pasteboardItems: [NSPasteboardItem]? = []
    var competingCopy: NSPasteboardItem?
    var failNextWrite = false
    var types: [NSPasteboard.PasteboardType]? { pasteboardItems?.flatMap(\.types) }
    func prepareForNewContents(with options: NSPasteboard.ContentsOptions) -> Int {
        precondition(options.contains(.currentHostOnly))
        pasteboardItems = []; changeCount += 1
        return changeCount
    }
    func writeObjects(_ objects: [any NSPasteboardWriting]) -> Bool {
        if failNextWrite { failNextWrite = false; return false }
        pasteboardItems = objects as? [NSPasteboardItem]
        if let competingCopy {
            pasteboardItems = [competingCopy]; changeCount += 1; self.competingCopy = nil
        }
        return pasteboardItems != nil
    }
}

@main struct ClipboardTests {
    static func item(_ text: String) -> NSPasteboardItem {
        let item = NSPasteboardItem()
        precondition(item.setString(text, forType: .string))
        return item
    }

    static func checkPrivate(_ board: some DictationPasteboard) {
        let current = board.pasteboardItems!.first!
        precondition(current.string(forType: .string) == "new")
        precondition(current.types.contains(.init("org.nspasteboard.TransientType")))
        precondition(current.types.contains(.init("org.nspasteboard.ConcealedType")))
    }

    static func exercise(_ board: some DictationPasteboard) {
        let binary = NSPasteboard.PasteboardType("example.dictation.fixture")
        let first = item("old"), second = item("another item")
        precondition(first.setData(Data([0, 123, 255]), forType: binary))
        _ = board.prepareForNewContents(with: .currentHostOnly)
        precondition(board.writeObjects([first, second]))
        // EOF after a paste or cancellation restores every item and format.
        let restored = withDictationClipboard(board, text: "new", temporary: true, target: { .editable }) { ready in
            precondition(ready == .written(board.changeCount))
            checkPrivate(board)
            return false
        }
        precondition(restored == .ok && board.pasteboardItems?.count == 2)
        precondition(board.pasteboardItems?[0].data(forType: binary) == Data([0, 123, 255]))
        precondition(board.pasteboardItems?[1].string(forType: .string) == "another item")

        // A newer copy wins even if its text matches the staged text.
        let replaced = withDictationClipboard(board, text: "same text", temporary: true, target: { .editable }) { _ in
            _ = board.prepareForNewContents(with: .currentHostOnly)
            precondition(board.writeObjects([item("same text")]))
            return true
        }
        precondition(replaced == .failed)
        precondition(board.pasteboardItems?.first?.string(forType: .string) == "same text")
        precondition(board.pasteboardItems?.first?.string(forType: .init("so.yogurt.dictation-owner")) == nil)

        let manual = withDictationClipboard(board, text: "new", temporary: false, target: { preconditionFailure() }) { ready in
            precondition(ready == .written(board.changeCount))
            return true
        }
        precondition(manual == .ok)
        checkPrivate(board)
    }

    static func main() {
        for trusted in [false, true] {
            precondition(DictationTarget.classify(secureInput: true, trusted: trusted) { preconditionFailure() } == .protected)
        }
        precondition(DictationTarget.classify(secureInput: false, trusted: false) { preconditionFailure() } == .copyOnly)
        for role in [kAXTextFieldRole, kAXTextAreaRole] {
            let secure = DictationTarget.classify(secureInput: false, trusted: true) {
                .control(role: role, subrole: kAXSecureTextFieldSubrole) { preconditionFailure() }
            }
            precondition(secure == .protected)
            precondition(DictationTarget.control(role: role, subrole: nil) { true } == .editable)
            precondition(DictationTarget.control(role: role, subrole: nil) { false } == .copyOnly)
        }

        let board = FixtureBoard()
        exercise(board)
        // No pasteboard mutation or handshake for a password, including a focus change during snapshot.
        for initial in [DictationTarget.protected, .editable] {
            let original = board.changeCount
            var target = initial
            let status = withDictationClipboard(board, text: "new", temporary: true, target: {
                defer { target = .protected }; return target
            }) { _ in preconditionFailure() }
            precondition(status == .protected && board.changeCount == original)
        }

        // No field, missing Accessibility or an unsupported clipboard format goes straight to a permanent copy.
        for target in [DictationTarget.copyOnly, .editable] {
            if target == .editable { board.pasteboardItems = nil }
            let original = board.changeCount
            let direct = withDictationClipboard(board, text: "new", temporary: true, target: { target }) { ready in
                precondition(ready == .copyOnly && board.changeCount == original)
                return true
            }
            precondition(direct == .ok && board.changeCount == original + 1)
            checkPrivate(board)
        }
        for next in [DictationTarget.copyOnly, .protected] {
            var target = DictationTarget.copyOnly
            let original = board.changeCount
            let result = withDictationClipboard(board, text: "new", temporary: true, target: { target }) { ready in
                precondition(ready == .copyOnly)
                target = next
                return next == .protected // Cancel the ordinary copy, approve the one whose focus changed.
            }
            precondition(result == (next == .protected ? .protected : .failed) && board.changeCount == original)
        }

        // A refused paste keeps the same private write. Entering a password field instead rolls it back.
        for next in [DictationTarget.copyOnly, .protected] {
            board.pasteboardItems = [item("old")]
            let original = board.changeCount
            var target = DictationTarget.editable
            let result = withDictationClipboard(board, text: "new", temporary: true, target: { target }) { ready in
                precondition(ready == .written(board.changeCount))
                target = next
                return true
            }
            if next == .protected {
                precondition(result == .protected && board.pasteboardItems?.first?.string(forType: .string) == "old")
            } else {
                precondition(result == .ok && board.changeCount == original + 1)
                checkPrivate(board)
            }
        }
        board.pasteboardItems = [item("old")]
        board.failNextWrite = true
        let failed = withDictationClipboard(board, text: "new", temporary: true, target: { .copyOnly }) { $0 == .copyOnly }
        precondition(failed == .failed && board.pasteboardItems?.first?.string(forType: .string) == "old")
        board.competingCopy = item("newer copy")
        let raced = withDictationClipboard(board, text: "new", temporary: true, target: { .editable }) { _ in preconditionFailure() }
        precondition(raced == .failed && board.pasteboardItems?.first?.string(forType: .string) == "newer copy")
        print("AppKit secure-field, copy, cancellation, privacy and restoration checks passed")

        // Never touch the general pasteboard. Some build sandboxes cannot reach the pasteboard service.
        let named = NSPasteboard.withUniqueName()
        defer { named.releaseGlobally() }
        named.clearContents()
        guard named.setString("fixture", forType: .string) else { print("Named pasteboard service unavailable"); return }
        exercise(named)
        print("Named pasteboard round trip passed")
    }
}
