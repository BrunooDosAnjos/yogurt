import AppKit
import Foundation

// Compile with Clipboard.swift. This test never reads or writes the user's general pasteboard.
@main struct ClipboardTests {
    static func main() {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let binary = NSPasteboard.PasteboardType("example.dictation.fixture")
        let first = NSPasteboardItem(), second = NSPasteboardItem()
        precondition(first.setString("old", forType: .string))
        precondition(first.setData(Data([0, 123, 255]), forType: binary))
        precondition(second.setString("another item", forType: .string))
        precondition(board.writeObjects([first, second]))
        precondition(withDictationClipboard(board, text: "new", temporary: true) { owner in
            precondition(board.changeCount == owner && board.string(forType: .string) == "new")
        })
        precondition(board.pasteboardItems?.count == 2)
        precondition(board.pasteboardItems?[0].data(forType: binary) == Data([0, 123, 255]))
        precondition(board.pasteboardItems?[1].string(forType: .string) == "another item")
        precondition(withDictationClipboard(board, text: "same text", temporary: true) { _ in
            board.clearContents()
            precondition(board.setString("same text", forType: .string))
        })
        precondition(board.string(forType: .string) == "same text")
        precondition(withDictationClipboard(board, text: "explicit copy", temporary: false) { _ in })
        precondition(board.string(forType: .string) == "explicit copy")
        print("Private pasteboard checks passed")
    }
}
