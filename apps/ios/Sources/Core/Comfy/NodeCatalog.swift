import Foundation

/// What Portal knows about the inputs of about a hundred node classes: their names, order, units and choices
/// in words, and which of them matter only together with another. The table is the one the React Native app
/// shows its editors from. A server's own definition always has the last word on
/// ranges and options; a class that is not listed here is drawn from that definition alone.
enum NodeCatalog {
    struct Field: Decodable {
        enum Kind: String, Decodable { case int, float, boolean, combo, string, text }

        let key: String
        let title: String
        var kind: Kind?
        var min: Double?
        var max: Double?
        var step: Double?
        /// A tick on the ruler, where the server's own step is too fine to be of use.
        var tick: Double?
        var `default`: Literal?
        var options: [String]?
        var labels: [String: String]?
        var unit: String?
        /// What a zero stands for.
        var zero: String?
        var hint: String?
        var placeholder: String?
        var advanced: Bool?
        var advancedWhen: [Condition]?
        var color: Bool?
        var secure: Bool?
        var models: [String]?
        var pair: String?
        var when: [Condition]?
        /// Inputs that an option brings with it, stored as `<key>.<child>`.
        var children: [String: [String]]?
        /// Inputs that an option brings with it, stored beside the others.
        var widgets: [String: [Field]]?

        /// What a new node starts with. A float stays one, whatever JSON makes of "8".
        var value: NodeValue? {
            guard kind == .float, let number = `default`?.value.doubleValue else { return `default`?.value }
            return .double(number)
        }
    }

    /// A value as JSON writes it. A saved workflow keeps its values in a form of its own.
    struct Literal: Decodable {
        let value: NodeValue

        init(from decoder: Decoder) throws {
            let container = try decoder.singleValueContainer()
            if let flag = try? container.decode(Bool.self) {
                value = .bool(flag)
            } else if let whole = try? container.decode(Int.self) {
                value = .int(whole)
            } else if let number = try? container.decode(Double.self) {
                value = .double(number)
            } else {
                value = .string(try container.decode(String.self))
            }
        }
    }

    /// Another input decides whether this one matters. Values are compared as they read: "true", "crop".
    struct Condition: Decodable {
        var key: String?
        var `is`: [String]?
        var not: [String]?
        var like: [String]?
        var unlike: [String]?
        /// Any input whose name starts like this.
        var any: String?

        func holds(_ inputs: [String: NodeValue]) -> Bool {
            if let any { return inputs.keys.contains { $0.hasPrefix(any) } }
            guard let key else { return true }
            let value = inputs[key].flatMap { $0.isLink ? nil : $0.boolValue.map(String.init) ?? $0.stringValue }
            if let `is` { return value.map(`is`.contains) ?? false }
            if let not { return value.map { !not.contains($0) } ?? true }
            // A linked or missing value could be anything, so the input stays in sight.
            if let like { return value.map { value in like.contains { value.hasPrefix($0) } } ?? true }
            if let unlike { return value.map { value in !unlike.contains { value.hasPrefix($0) } } ?? true }
            return true
        }
    }

    private struct Table: Decodable {
        let linkOnly: [String]
        let classes: [String: [Field]]
    }

    private struct Entry {
        let fields: [String: Field]
        let order: [String: Int]
        let schemas: [String: NodeInputSchema]
    }

    private static let table: Table = {
        guard let url = Bundle.main.url(forResource: "NodeCatalog", withExtension: "json"),
              let data = try? Data(contentsOf: url), let table = try? JSONDecoder().decode(Table.self, from: data)
        else {
            assertionFailure("NodeCatalog.json is missing or damaged")
            return Table(linkOnly: [], classes: [:])
        }
        return table
    }()

    private static let entries: [String: Entry] = table.classes.mapValues { fields in
        var all: [String: Field] = [:], order: [String: Int] = [:]
        for field in fields {
            order[field.key] = order.count
            all[field.key] = field
        }
        // The inputs of a format stand right after it.
        for field in fields {
            for (index, extra) in (field.widgets?.values.flatMap { $0 } ?? []).enumerated() where all[extra.key] == nil {
                all[extra.key] = extra
                order[extra.key] = (order[field.key] ?? 0) * 1000 + index + 1
            }
        }
        if fields.contains(where: { $0.widgets != nil }) {
            for field in fields { order[field.key] = (order[field.key] ?? 0) * 1000 }
        }
        return Entry(fields: all, order: order, schemas: fields.reduce(into: [:]) { schemas, field in
            if field.kind != nil { schemas[field.key] = schema(field, among: all) }
        })
    }

    // MARK: Asking

    static var classes: [String] { Array(table.classes.keys) }
    /// Known nodes that only pass on what is wired into them.
    static var linkOnly: [String] { table.linkOnly }

    static func field(_ key: String, of classType: String) -> Field? { entries[classType]?.fields[key] }

    static func fields(of classType: String) -> [Field] { table.classes[classType] ?? [] }

    /// Decodes the table before the first workflow is opened.
    static func warmUp() { _ = entries.count }

    /// The server's definition, filled in where it says nothing. A field that Portal shows as text although the
    /// server lists choices keeps its text: such a list is only a placeholder.
    static func completed(_ server: [String: NodeInputSchema]?, for classType: String) -> [String: NodeInputSchema] {
        guard let known = entries[classType] else { return server ?? [:] }
        guard var schemas = server, !schemas.isEmpty else { return known.schemas }
        for (key, own) in known.schemas {
            guard let theirs = schemas[key] else {
                schemas[key] = own
                continue
            }
            if theirs.kind == .link || !isSameKind(theirs.kind, own.kind) {
                schemas[key] = own
            } else {
                if theirs.options.isEmpty { schemas[key]?.options = own.options }
                if theirs.dynamicChildren == nil { schemas[key]?.dynamicChildren = own.dynamicChildren }
                if theirs.optionWidgets == nil { schemas[key]?.optionWidgets = own.optionWidgets }
                if theirs.displayHint == nil, own.displayHint != nil, theirs.min == 0, theirs.max == 0xFFFFFF {
                    schemas[key]?.displayHint = own.displayHint
                }
            }
        }
        return schemas
    }

    static func isShown(_ key: String, of classType: String, inputs: [String: NodeValue]) -> Bool {
        field(key, of: classType)?.when?.allSatisfy { $0.holds(inputs) } ?? true
    }

    static func isAdvanced(_ key: String, of classType: String, schema: NodeInputSchema?, inputs: [String: NodeValue]) -> Bool {
        let field = field(key, of: classType)
        if let when = field?.advancedWhen, when.allSatisfy({ $0.holds(inputs) }) { return true }
        return field?.advanced ?? (schema?.advanced == true)
    }

    /// Known inputs in the order they are thought about, the rest as the node has them.
    static func sorted(_ keys: [String], of classType: String) -> [String] {
        guard let order = entries[classType]?.order, !order.isEmpty else { return keys }
        return keys.enumerated().sorted { a, b in
            let first = order[a.element] ?? .max, second = order[b.element] ?? .max
            return first == second ? a.offset < b.offset : first < second
        }.map(\.element)
    }

    static func label(_ choice: String, for key: String, of classType: String) -> String? {
        field(key, of: classType)?.labels?[choice]
    }

    // MARK: Building

    private static func isSameKind(_ a: InputSchemaKind, _ b: InputSchemaKind) -> Bool {
        func family(_ kind: InputSchemaKind) -> Int {
            switch kind {
            case .int, .float: return 0
            case .string, .multilineString: return 1
            case .combo, .imageUpload: return 2
            case .bool: return 3
            case .link: return 4
            }
        }
        return family(a) == family(b)
    }

    private static func schema(_ field: Field, among all: [String: Field]) -> NodeInputSchema {
        let kind: InputSchemaKind
        switch field.kind {
        case .int: kind = .int
        case .float: kind = .float
        case .boolean: kind = .bool
        case .combo: kind = .combo
        case .text: kind = .multilineString
        case .string, nil: kind = .string
        }
        var schema = NodeInputSchema(
            name: field.key, kind: kind, min: field.min, max: field.max, step: field.step, options: field.options ?? [],
            defaultValue: field.value, isSensitive: field.secure == true, advanced: field.advanced == true,
            labelOn: kind == .bool ? field.labels?["true"] : nil, labelOff: kind == .bool ? field.labels?["false"] : nil,
            displayHint: field.color == true ? "color" : nil
        )
        schema.dynamicChildren = field.children?.mapValues { names in
            names.reduce(into: [:]) { children, name in
                guard var child = all["\(field.key).\(name)"].map({ Self.schema($0, among: all) }) else { return }
                child = NodeInputSchema(
                    name: name, kind: child.kind, min: child.min, max: child.max, step: child.step, options: child.options,
                    defaultValue: child.defaultValue, labelOn: child.labelOn, labelOff: child.labelOff
                )
                children[name] = child
            }
        }
        schema.optionWidgets = field.widgets?.mapValues { extras in
            extras.reduce(into: [:]) { $0[$1.key] = Self.schema($1, among: all) }
        }
        return schema
    }
}
