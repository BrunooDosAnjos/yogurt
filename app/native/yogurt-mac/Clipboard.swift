import AppKit
import Carbon.HIToolbox
import Foundation

enum DictationTarget {
    case editable, copyOnly, protected

    static func current() -> Self {
        let target = classify(secureInput: IsSecureEventInputEnabled(), trusted: AXIsProcessTrusted(), focused: focusedControl)
        return IsSecureEventInputEnabled() ? .protected : target
    }

    static func classify(secureInput: Bool, trusted: Bool, focused: () -> Self) -> Self {
        if secureInput { return .protected }
        // Without Accessibility, only the system secure-input signal is available.
        return trusted ? focused() : .copyOnly
    }

    static func control(role: String, subrole: String?, canEdit: () -> Bool) -> Self {
        if role == kAXSecureTextFieldSubrole || subrole == kAXSecureTextFieldSubrole { return .protected }
        return canEdit() ? .editable : .copyOnly
    }

    private static func focusedControl() -> Self {
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.25)
        var focused: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused)
        if status == .noValue { return .copyOnly }
        guard status == .success, let focused, CFGetTypeID(focused) == AXUIElementGetTypeID() else { return .protected }
        let field = focused as! AXUIElement
        AXUIElementSetMessagingTimeout(field, 0.25)
        func attribute(_ name: String, _ value: inout CFTypeRef?) -> AXError {
            AXUIElementCopyAttributeValue(field, name as CFString, &value)
        }
        func writable(_ name: String) -> Bool {
            var settable = DarwinBoolean(false)
            return AXUIElementIsAttributeSettable(field, name as CFString, &settable) == .success && settable.boolValue
        }
        var role: CFTypeRef?, subrole: CFTypeRef?, enabled: CFTypeRef?, editable: CFTypeRef?
        guard attribute(kAXRoleAttribute, &role) == .success, let role = role as? String else { return .protected }
        let sub = attribute(kAXSubroleAttribute, &subrole)
        guard sub == .success || sub == .attributeUnsupported || sub == .noValue else { return .protected }
        if sub == .success && !(subrole is String) { return .protected }
        return control(role: role, subrole: subrole as? String) {
            if attribute(kAXEnabledAttribute, &enabled) == .success && enabled as? Bool == false { return false }
            if attribute(kAXIsEditableAttribute, &editable) == .success, let editable = editable as? Bool { return editable }
            let textRole = [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(role)
            return writable(kAXSelectedTextAttribute) || (textRole && writable(kAXValueAttribute))
        }
    }
}

enum DictationClipboardStatus: Int32 { case ok = 0, failed = 1, protected = 3 }
enum ClipboardReady: Equatable { case written(Int), copyOnly }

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

// EOF, including a parent crash, restores an outstanding temporary write. Only an explicit "keep" leaves it in place.
func dictationClipboard(_ board: NSPasteboard, temporary: Bool) -> DictationClipboardStatus {
    guard let line = readLine(), let text = try? JSONDecoder().decode(String.self, from: Data(line.utf8)) else { return .failed }
    return withDictationClipboard(board, text: text, temporary: temporary, target: DictationTarget.current) { ready in
        switch ready {
        case .copyOnly: print("copy")
        case .written(let owner): print(owner)
        }
        fflush(stdout)
        return !temporary || readLine() == "keep"
    }
}

func withDictationClipboard(_ board: some DictationPasteboard, text: String, temporary: Bool,
                            target: () -> DictationTarget, use: (ClipboardReady) -> Bool) -> DictationClipboardStatus {
    let destination = temporary ? target() : .copyOnly
    guard destination != .protected else { return .protected }
    let previous = board.changeCount
    let saved = snapshot(board)
    if !temporary && saved == nil { return .failed }
    // An uncopyable old format precludes a temporary paste. A confirmed permanent copy can replace it.
    let direct = temporary && (destination == .copyOnly || saved == nil)
    if direct && !use(.copyOnly) { return .failed }
    let item = NSPasteboardItem()
    guard item.setString(text, forType: .string),
          item.setData(Data(), forType: .init("org.nspasteboard.TransientType")),
          item.setData(Data(), forType: .init("org.nspasteboard.ConcealedType")) else { return .failed }
    let ownerType = NSPasteboard.PasteboardType("so.yogurt.dictation-owner")
    let token = UUID().uuidString
    if temporary && !item.setString(token, forType: ownerType) { return .failed }
    if temporary && target() == .protected { return .protected }
    guard board.changeCount == previous else { return .failed }
    let cleared = board.prepareForNewContents(with: .currentHostOnly)
    let written = board.writeObjects([item])
    let owner = written ? board.changeCount : cleared
    func stillOwns() -> Bool {
        (!written || !temporary || board.pasteboardItems?.first?.string(forType: ownerType) == token) && board.changeCount == owner
    }
    guard stillOwns() else { return .failed }
    let keep = written && (direct || use(.written(owner)))
    // Focus or clipboard ownership may have changed while the paste helper was running.
    let protected = temporary && !direct && keep && target() == .protected
    if keep && !protected { return stillOwns() ? .ok : .failed }
    if stillOwns(), let saved {
        _ = board.prepareForNewContents(with: .currentHostOnly)
        if !saved.isEmpty && !board.writeObjects(saved) { return protected ? .protected : .failed }
    }
    if protected { return .protected }
    return written && !direct ? .ok : .failed
}
