import AppKit
import Foundation

protocol DictationPasteboard {
    var changeCount: Int { get }
    var pasteboardItems: [NSPasteboardItem]? { get }
    var types: [NSPasteboard.PasteboardType]? { get }
    func prepareForNewContents(with options: NSPasteboard.ContentsOptions) -> Int
    func writeObjects(_ objects: [any NSPasteboardWriting]) -> Bool
}
extension NSPasteboard: DictationPasteboard {}

private func snapshot(_ board: some DictationPasteboard) -> [NSPasteboardItem]? {
    guard let items = board.pasteboardItems, !items.isEmpty else { return board.types?.isEmpty == true ? [] : nil }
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

func withDictationClipboard(_ board: some DictationPasteboard, text: String, temporary: Bool, use: (Int) -> Void) -> Bool {
    let previous = board.changeCount
    guard let saved = snapshot(board) else { return false }
    let item = NSPasteboardItem()
    guard item.setString(text, forType: .string),
          item.setData(Data(), forType: .init("org.nspasteboard.TransientType")),
          item.setData(Data(), forType: .init("org.nspasteboard.ConcealedType")) else { return false }
    let ownerType = NSPasteboard.PasteboardType("so.yogurt.dictation-owner")
    let token = UUID().uuidString
    if temporary && !item.setString(token, forType: ownerType) { return false }
    guard board.changeCount == previous else { return false }
    let cleared = board.prepareForNewContents(with: .currentHostOnly)
    let written = board.writeObjects([item])
    let owner = written ? board.changeCount : cleared
    // Another app can write between writeObjects and our first read of its change count.
    if written && temporary {
        guard board.pasteboardItems?.first?.string(forType: ownerType) == token, board.changeCount == owner else { return false }
    }
    if written { use(owner) }
    if (temporary || !written) && board.changeCount == owner {
        _ = board.prepareForNewContents(with: .currentHostOnly)
        if !saved.isEmpty && !board.writeObjects(saved) { return false }
    }
    return written
}
