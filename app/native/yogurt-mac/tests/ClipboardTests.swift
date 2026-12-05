import AppKit
import Foundation

private final class FixtureBoard: DictationPasteboard {
    var changeCount = 0
    var pasteboardItems: [NSPasteboardItem]? = []
    var competingCopy: NSPasteboardItem?
    var types: [NSPasteboard.PasteboardType]? { pasteboardItems?.flatMap(\.types) }
    func prepareForNewContents(with options: NSPasteboard.ContentsOptions) -> Int {
        precondition(options.contains(.currentHostOnly))
        pasteboardItems = []; changeCount += 1
        return changeCount
    }
    func writeObjects(_ objects: [any NSPasteboardWriting]) -> Bool {
        pasteboardItems = objects as? [NSPasteboardItem]
        if let competingCopy {
            pasteboardItems = [competingCopy]; changeCount += 1; self.competingCopy = nil
        }
        return pasteboardItems != nil
    }
}

@main struct ClipboardTests {
    static func exercise(_ board: some DictationPasteboard) {
        let binary = NSPasteboard.PasteboardType("example.dictation.fixture")
        let first = NSPasteboardItem(), second = NSPasteboardItem()
        precondition(first.setString("old", forType: .string))
        precondition(first.setData(Data([0, 123, 255]), forType: binary))
        precondition(second.setString("another item", forType: .string))
        _ = board.prepareForNewContents(with: .currentHostOnly)
        precondition(board.writeObjects([first, second]))
        let checkPrivate = { (owner: Int) in
            let item = board.pasteboardItems!.first!
            precondition(board.changeCount == owner && item.string(forType: .string) == "new")
            precondition(item.types.contains(.init("org.nspasteboard.TransientType")))
            precondition(item.types.contains(.init("org.nspasteboard.ConcealedType")))
        }
        precondition(withDictationClipboard(board, text: "new", temporary: true, use: checkPrivate))
        precondition(board.pasteboardItems?.count == 2)
        precondition(board.pasteboardItems?[0].data(forType: binary) == Data([0, 123, 255]))
        precondition(board.pasteboardItems?[1].string(forType: .string) == "another item")
        precondition(withDictationClipboard(board, text: "same text", temporary: true) { _ in
            let newCopy = NSPasteboardItem()
            precondition(newCopy.setString("same text", forType: .string))
            _ = board.prepareForNewContents(with: .currentHostOnly)
            precondition(board.writeObjects([newCopy]))
        })
        precondition(board.pasteboardItems?.first?.string(forType: .string) == "same text")
        precondition(withDictationClipboard(board, text: "new", temporary: false, use: checkPrivate))
        precondition(board.pasteboardItems?.first?.string(forType: .string) == "new")
    }

    static func main() {
        let board = FixtureBoard()
        exercise(board)
        board.pasteboardItems = nil
        let previous = board.changeCount
        precondition(!withDictationClipboard(board, text: "fixture", temporary: true) { _ in preconditionFailure() })
        precondition(board.changeCount == previous)
        board.pasteboardItems = []
        let other = NSPasteboardItem()
        precondition(other.setString("newer copy", forType: .string))
        board.competingCopy = other
        precondition(!withDictationClipboard(board, text: "fixture", temporary: true) { _ in preconditionFailure() })
        precondition(board.pasteboardItems?.first?.string(forType: .string) == "newer copy")
        print("AppKit item, host-only write and restore checks passed")
        // Never touch the general pasteboard. Some build sandboxes cannot reach the pasteboard service.
        let named = NSPasteboard.withUniqueName()
        defer { named.releaseGlobally() }
        named.clearContents()
        guard named.setString("fixture", forType: .string) else { print("Named pasteboard service unavailable"); return }
        exercise(named)
        print("Named pasteboard round trip passed")
    }
}
