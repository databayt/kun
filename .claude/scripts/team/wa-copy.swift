// wa-copy — the one job: copy the team group's WhatsApp data out of WhatsApp Desktop's container.
//
// Why it exists: background (launchd) jobs may not open WhatsApp Desktop's database (macOS Full
// Disk Access). This tiny app is the only thing that gets that grant, so it can do almost nothing:
//   - no arguments, no network, nothing executed; every path is hardcoded below
//   - reads  ~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite(+wal)
//            and Message/Media/<group jid>/   (the jid comes from ~/.claude/state/team/config.json)
//   - writes ~/.claude/state/team/snap/ChatStorage.sqlite   (reduced to the team group only)
//            ~/.claude/state/team/media/group/<relative path>
//            ~/.claude/state/team/snap/health.json  {ok, reason, at, copied}
// Exit: 0 ok · 77 no access (Full Disk Access not granted) · 1 anything else.
// The copy is reduced before it is renamed into place: the owner's other chats never land in snap/.
// Nothing here ever prints a message, a name or a phone number.

import Foundation
import SQLite3

let fm = FileManager.default
let home = fm.homeDirectoryForCurrentUser.path
let appDir = home + "/Library/Group Containers/group.net.whatsapp.WhatsApp.shared"
let state = home + "/.claude/state/team"
let snapDir = state + "/snap"
let mediaDest = state + "/media/group"
let maxFile: Int64 = 120 * 1024 * 1024

struct Fail: Error { let reason: String; let code: Int32 }

func finish(_ ok: Bool, _ reason: String?, copied: Int, db: Bool = false) -> Never {
    try? fm.createDirectory(atPath: snapDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let iso = ISO8601DateFormatter().string(from: Date())
    let obj: [String: Any] = ["ok": ok, "reason": reason as Any? ?? NSNull(), "at": iso, "copied": copied, "db": db]
    if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) {
        let tmp = snapDir + "/health.json.tmp"
        fm.createFile(atPath: tmp, contents: data, attributes: [.posixPermissions: 0o600])
        _ = rename(tmp, snapDir + "/health.json")
    }
    print("wa-copy: ok=\(ok) reason=\(reason ?? "none") copied=\(copied)")
    exit(ok ? 0 : (reason == "no-access" ? 77 : 1))
}

func mkdir700(_ p: String) throws {
    try fm.createDirectory(atPath: p, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    chmod(p, 0o700) // also tightens a folder an older script created wider
}

// errno of opening a source file for reading: nil = readable.
func probe(_ path: String) -> Int32? {
    let fd = open(path, O_RDONLY)
    if fd >= 0 { close(fd); return nil }
    return errno
}

func mtime(_ path: String) -> Double? {
    var st = stat()
    guard lstat(path, &st) == 0 else { return nil }
    return Double(st.st_mtimespec.tv_sec) + Double(st.st_mtimespec.tv_nsec) / 1e9
}

func copyFile(_ from: String, _ to: String) throws {
    try? fm.removeItem(atPath: to)
    guard fm.createFile(atPath: to, contents: nil, attributes: [.posixPermissions: 0o600]) else { throw Fail(reason: "error", code: 1) }
    guard let r = FileHandle(forReadingAtPath: from), let w = FileHandle(forWritingAtPath: to) else { throw Fail(reason: "no-access", code: 77) }
    defer { try? r.close(); try? w.close() }
    while true {
        let chunk = r.readData(ofLength: 4 * 1024 * 1024)
        if chunk.isEmpty { break }
        w.write(chunk)
    }
    chmod(to, 0o600)
}

// ---- config: the group jid, nothing else is configurable ----
func groupJid() throws -> String {
    guard let data = fm.contents(atPath: state + "/config.json"),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let jid = obj["jid"] as? String,
          jid.range(of: #"^\d+@g\.us$"#, options: .regularExpression) != nil
    else { throw Fail(reason: "error", code: 1) }
    return jid
}

// ---- reduce the copy to the team group ----
func exec(_ db: OpaquePointer?, _ sql: String) throws {
    if sqlite3_exec(db, sql, nil, nil, nil) != SQLITE_OK { throw Fail(reason: "error", code: 1) }
}
func scalar(_ db: OpaquePointer?, _ sql: String) throws -> Int64 {
    var st: OpaquePointer?
    defer { sqlite3_finalize(st) }
    guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK, sqlite3_step(st) == SQLITE_ROW else { throw Fail(reason: "error", code: 1) }
    return sqlite3_column_int64(st, 0)
}

func reduce(_ path: String, jid: String) throws {
    var db: OpaquePointer?
    guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else { throw Fail(reason: "error", code: 1) }
    defer { sqlite3_close(db) }
    // jid is validated ^\d+@g\.us$, so it is safe inside a SQL literal.
    guard let g = try? scalar(db, "SELECT Z_PK FROM ZWACHATSESSION WHERE ZSESSIONTYPE = 1 AND ZCONTACTJID = '\(jid)'") else { throw Fail(reason: "missing", code: 1) }
    try exec(db, "PRAGMA secure_delete = ON")
    try exec(db, "BEGIN IMMEDIATE")
    try exec(db, "CREATE TEMP TABLE mj AS SELECT ZMEMBERJID AS jid FROM ZWAGROUPMEMBER WHERE ZCHATSESSION = \(g) AND ZMEMBERJID IS NOT NULL")
    try exec(db, "DELETE FROM ZWAMESSAGE WHERE ZCHATSESSION IS NOT \(g)")
    try exec(db, "DELETE FROM ZWAMEDIAITEM WHERE NOT (ZMESSAGE IN (SELECT Z_PK FROM ZWAMESSAGE) OR Z_PK IN (SELECT ZMEDIAITEM FROM ZWAMESSAGE WHERE ZMEDIAITEM IS NOT NULL))")
    try exec(db, "DELETE FROM ZWAMESSAGEINFO WHERE NOT (ZMESSAGE IN (SELECT Z_PK FROM ZWAMESSAGE) OR Z_PK IN (SELECT ZMESSAGEINFO FROM ZWAMESSAGE WHERE ZMESSAGEINFO IS NOT NULL))")
    try exec(db, "DELETE FROM ZWAMESSAGEDATAITEM WHERE ZMESSAGE IS NULL OR ZMESSAGE NOT IN (SELECT Z_PK FROM ZWAMESSAGE)")
    try exec(db, "DELETE FROM ZWAVCARDMENTION WHERE ZMEDIAITEM IS NULL OR ZMEDIAITEM NOT IN (SELECT Z_PK FROM ZWAMEDIAITEM)")
    try exec(db, "DELETE FROM ZWACHATSESSION WHERE Z_PK != \(g) AND NOT (ZSESSIONTYPE = 0 AND ZCONTACTJID IN (SELECT jid FROM mj))")
    // One-to-one rows stay only for their saved names: drop everything that quotes a message.
    try exec(db, "UPDATE ZWACHATSESSION SET ZLASTMESSAGE = NULL, ZLASTMESSAGETEXT = NULL, ZSAVEDINPUT = NULL, ZETAG = NULL WHERE Z_PK != \(g)")
    try exec(db, "UPDATE ZWACHATSESSION SET ZLASTMESSAGETEXT = NULL, ZSAVEDINPUT = NULL WHERE Z_PK = \(g)")
    try exec(db, "DELETE FROM ZWAGROUPMEMBER WHERE ZCHATSESSION IS NOT \(g)")
    try exec(db, "DELETE FROM ZWAGROUPINFO WHERE ZCHATSESSION IS NOT \(g)")
    try exec(db, "DELETE FROM ZWACHATPROPERTIES WHERE ZCHATSESSION IS NOT \(g)")
    try exec(db, "DELETE FROM ZWAGROUPMEMBERSCHANGE WHERE ZGROUPJID IS NOT '\(jid)'")
    try exec(db, "DELETE FROM ZWAPROFILEPUSHNAME WHERE ZJID IS NULL OR ZJID NOT IN (SELECT jid FROM mj)")
    try exec(db, "DELETE FROM ZWAPROFILEPICTUREITEM WHERE ZJID IS NULL OR (ZJID NOT IN (SELECT jid FROM mj) AND ZJID != '\(jid)')")
    try exec(db, "DELETE FROM ZWAZ1PAYMENTTRANSACTION")
    try exec(db, "DELETE FROM ZWABLACKLISTITEM")
    try exec(db, "DELETE FROM ZWACHATPUSHCONFIG")
    try exec(db, "COMMIT")
    // Verify before anything is renamed into place.
    let stray = try scalar(db, "SELECT count(*) FROM ZWAMESSAGE WHERE ZCHATSESSION IS NOT \(g)")
    guard stray == 0 else { throw Fail(reason: "error", code: 1) }
    try exec(db, "VACUUM")
    try exec(db, "PRAGMA wal_checkpoint(TRUNCATE)")
    try exec(db, "PRAGMA journal_mode = DELETE")
}

// ---- database: copy, reduce, rename ----
func copyDatabase(jid: String) throws -> Bool {
    let src = appDir + "/ChatStorage.sqlite"
    let parts = ["", "-wal", "-shm"]
    // Unchanged since the last copy? Then the snapshot is already current.
    let stamp = parts.map { mtime(src + $0) ?? 0 }
    let lastPath = snapDir + "/.last.json"
    if let d = fm.contents(atPath: lastPath), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
       (o["jid"] as? String) == jid, (o["mtimes"] as? [Double]) == stamp, fm.fileExists(atPath: snapDir + "/ChatStorage.sqlite") {
        return false
    }
    let tmp = snapDir + "/ChatStorage.tmp-\(getpid())"
    defer { for p in parts + ["-journal"] { try? fm.removeItem(atPath: tmp + p) } }
    try copyFile(src, tmp)
    if fm.fileExists(atPath: src + "-wal") { try copyFile(src + "-wal", tmp + "-wal") }
    // -shm is not copied: SQLite rebuilds the index from the wal on first open.
    try reduce(tmp, jid: jid)
    for p in ["-wal", "-shm", "-journal"] { try? fm.removeItem(atPath: tmp + p) }
    chmod(tmp, 0o600)
    // A leftover wal from an older snapshot would corrupt the new file: clear before the rename.
    for p in ["-wal", "-shm", "-journal"] { try? fm.removeItem(atPath: snapDir + "/ChatStorage.sqlite" + p) }
    guard rename(tmp, snapDir + "/ChatStorage.sqlite") == 0 else { throw Fail(reason: "error", code: 1) }
    let o: [String: Any] = ["jid": jid, "mtimes": stamp]
    if let d = try? JSONSerialization.data(withJSONObject: o) { fm.createFile(atPath: lastPath, contents: d, attributes: [.posixPermissions: 0o600]) }
    return true
}

// ---- media: only new files, regular files only, nothing outside the group's folder ----
func copyMedia(jid: String) throws -> Int {
    let root = appDir + "/Message/Media/" + jid
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: root, isDirectory: &isDir), isDir.boolValue else { return 0 }
    try mkdir700(mediaDest)
    guard let en = fm.enumerator(atPath: root) else { return 0 }
    var n = 0
    for case let rel as String in en {
        let comps = rel.split(separator: "/", omittingEmptySubsequences: false)
        if comps.contains("..") || comps.contains("") || rel.hasPrefix("/") { continue }
        let from = root + "/" + rel
        var st = stat()
        guard lstat(from, &st) == 0 else { continue }
        if (st.st_mode & S_IFMT) == S_IFLNK { en.skipDescendants(); continue }
        if (st.st_mode & S_IFMT) == S_IFDIR {
            try? mkdir700(mediaDest + "/" + rel)
            continue
        }
        guard (st.st_mode & S_IFMT) == S_IFREG, Int64(st.st_size) <= maxFile else { continue }
        let to = mediaDest + "/" + rel
        if fm.fileExists(atPath: to) { continue }
        try mkdir700((to as NSString).deletingLastPathComponent)
        let tmp = to + ".part"
        do { try copyFile(from, tmp) } catch { try? fm.removeItem(atPath: tmp); continue }
        if rename(tmp, to) == 0 { n += 1 } else { try? fm.removeItem(atPath: tmp) }
    }
    return n
}

// ---- main ----
umask(0o077)
do {
    guard CommandLine.arguments.count == 1 else { throw Fail(reason: "error", code: 1) } // no arguments are accepted
    try mkdir700(state); try mkdir700(snapDir)
    let jid = try groupJid()
    let src = appDir + "/ChatStorage.sqlite"
    if let e = probe(src) {
        throw Fail(reason: e == ENOENT ? "missing" : (e == EPERM || e == EACCES ? "no-access" : "error"), code: 1)
    }
    let dbDone = try copyDatabase(jid: jid)
    let media = try copyMedia(jid: jid)
    finish(true, nil, copied: media + (dbDone ? 1 : 0), db: dbDone)
} catch let f as Fail {
    finish(false, f.reason, copied: 0)
} catch {
    finish(false, "error", copied: 0)
}
