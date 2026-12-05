import AppKit
import Foundation

private func snapshot(_ board: NSPasteboard) -> [NSPasteboardItem]? {
    guard let items = board.pasteboardItems else { return board.types?.isEmpty == false ? nil : [] }
    var saved: [NSPasteboardItem] = []
    for item in items {
        let copy = NSPasteboardItem()
        for type in item.types {
            guard let data = item.data(forType: type), copy.setData(data, forType: type) else { return nil }
        }
        saved.append(copy)
    }
    return saved
}

// One helper owns the snapshot until its parent closes stdin, including when the parent quits.
func dictationClipboard(_ board: NSPasteboard, temporary: Bool) -> Bool {
    guard let line = readLine(), let text = try? JSONDecoder().decode(String.self, from: Data(line.utf8)) else { return false }
    return withDictationClipboard(board, text: text, temporary: temporary) { owner in
        print(owner)
        fflush(stdout)
        if temporary { _ = readLine() }
    }
}

func withDictationClipboard(_ board: NSPasteboard, text: String, temporary: Bool, use: (Int) -> Void) -> Bool {
    let previous = board.changeCount
    guard let saved = snapshot(board), board.changeCount == previous else { return false }
    let item = NSPasteboardItem()
    guard item.setString(text, forType: .string) else { return false }
    let cleared = board.clearContents()
    let written = board.writeObjects([item])
    let owner = written ? board.changeCount : cleared
    if written { use(owner) }
    if (temporary || !written) && board.changeCount == owner {
        board.clearContents()
        if !saved.isEmpty && !board.writeObjects(saved) { return false }
    }
    return written
}
