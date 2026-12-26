#!/usr/bin/env python3
"""Build a fixed-layout EPUB 3 picture book from one image per page.

    python build_fixed_epub.py --config book.json --output book.epub
    python build_fixed_epub.py --verify book.epub

The config file (see references/book.example.json) names the title, the author, the language,
the cover image and the page images in reading order. Every page image must have the same pixel
size. Each page becomes one XHTML file that shows its image full size; the text of the page, if
you give it, becomes the image's alternative text.

What the book contains: the package document with fixed-layout metadata, a navigation document,
an NCX for older readers, one stylesheet, the cover image (in the manifest, not as a page) and
the pages. No fonts are embedded and no text pop-ups are made.

After building, the result is opened again and checked (see verify). That check proves the
file is put together consistently. It does not prove that a shop will accept the book: run
EPUBCheck and the shop's own previewer for that.

Exit code: 0 built or verified, 1 problems found, 2 nothing was built (the input was refused or
the output file could not be written).
Standard library only.

From https://github.com/denizpan/picture-book-kit (commit 631346e), MIT, Copyright (c) 2026 Deniz Arsan;
the licence is in LICENSE beside this file. Changed in kun: "direction": "rtl" turns the pages right to left.
"""
import argparse
import datetime
import json
import os
import pathlib
import re
import sys
import uuid
import xml.etree.ElementTree as ET
import zipfile
import zlib
from xml.sax.saxutils import escape, quoteattr

MEDIA_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}
OPF_NS = {"opf": "http://www.idpf.org/2007/opf", "dc": "http://purl.org/dc/elements/1.1/"}
CONTAINER = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
    '  <rootfiles>\n'
    '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n'
    '  </rootfiles>\n'
    '</container>\n'
)


class ConfigError(Exception):
    pass


def utf8_stdout():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def image_kind(head):
    """'image/png' or 'image/jpeg' from the first bytes of an image; None for anything else."""
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if head[:2] == b"\xff\xd8":
        return "image/jpeg"
    return None


def valid_date(text):
    """2026, 2026-03 or 2026-03-15, and a date that exists."""
    if not re.fullmatch(r"\d{4}(-\d{2}(-\d{2})?)?", text):
        return False
    parts = [int(part) for part in text.split("-")] + [1, 1]
    try:
        datetime.date(parts[0], parts[1], parts[2])
    except ValueError:
        return False
    return True


def same_file(first, second):
    """True when two paths are one file on disk, also through a hard link."""
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False


def image_size(path):
    """Pixel size of a PNG or JPEG file, read from its header."""
    data = pathlib.Path(path).read_bytes()
    if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
        return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if data[:2] == b"\xff\xd8":
        position = 2
        while position + 9 < len(data):
            if data[position] != 0xFF:
                position += 1
                continue
            marker = data[position + 1]
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7 or marker == 0xFF:
                position += 2 if marker != 0xFF else 1
                continue
            length = int.from_bytes(data[position + 2:position + 4], "big")
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                return int.from_bytes(data[position + 7:position + 9], "big"), int.from_bytes(data[position + 5:position + 7], "big")
            position += 2 + length
    raise ConfigError(f"{pathlib.Path(path).name}: not a PNG or JPEG file that can be read")


def load_config(config_path):
    """Read and check the config. Returns a dict with absolute paths and the common page size."""
    config_path = pathlib.Path(config_path).resolve()
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8-sig"))
    except OSError as error:
        raise ConfigError(f"the config file cannot be read ({error.strerror or error})")
    except ValueError as error:
        raise ConfigError(f"the config file is not valid JSON ({error})")
    if not isinstance(raw, dict):
        raise ConfigError("the config file must hold one JSON object")
    base = config_path.parent
    book = {}
    for key in ("title", "author", "language"):
        value = raw.get(key)
        if not isinstance(value, str) or not value.strip():
            raise ConfigError(f"\"{key}\" is missing")
        book[key] = value.strip()
    for key in ("publisher", "description", "date"):
        value = raw.get(key, "")
        if not isinstance(value, str):
            raise ConfigError(f"\"{key}\" must be text")
        book[key] = value.strip()
    if book["date"] and not valid_date(book["date"]):
        raise ConfigError("\"date\" must look like 2026, 2026-03 or 2026-03-15, and be a date that exists")
    if not re.fullmatch(r"[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*", book["language"]):
        raise ConfigError("\"language\" must be a language code such as en, tr or pt-BR")
    identifier = raw.get("identifier", "auto")
    if identifier == "auto":
        identifier = f"urn:uuid:{uuid.uuid4()}"
    if not isinstance(identifier, str) or not re.fullmatch(r"urn:[A-Za-z0-9][A-Za-z0-9-]*:\S+", identifier):
        raise ConfigError("\"identifier\" must be \"auto\" or start with urn: and look like urn:isbn:... or "
                          "urn:uuid:..., with no spaces in it")
    book["identifier"] = identifier
    book["book_type"] = raw.get("book_type")
    if book["book_type"] not in (None, "children", "comic"):
        raise ConfigError("\"book_type\" must be \"children\", \"comic\" or left out")
    book["orientation"] = raw.get("orientation", "auto")
    if book["orientation"] not in ("auto", "portrait", "landscape", "unlocked"):
        raise ConfigError("\"orientation\" must be \"auto\", \"portrait\", \"landscape\" or \"unlocked\"")

    book["direction"] = raw.get("direction", "ltr")
    if book["direction"] not in ("ltr", "rtl"):
        raise ConfigError("\"direction\" must be \"ltr\" or \"rtl\"")

    def image(value, what):
        if not isinstance(value, str) or not value.strip():
            raise ConfigError(f"{what}: no image file given")
        path = (base / value).resolve()
        if not path.is_file():
            raise ConfigError(f"{what}: file not found: {value}")
        if path.suffix.lower() not in MEDIA_TYPES:
            raise ConfigError(f"{what}: {value} is not a PNG or JPEG file")
        with open(path, "rb") as handle:
            kind = image_kind(handle.read(8))
        if kind and kind != MEDIA_TYPES[path.suffix.lower()]:
            raise ConfigError(f"{what}: {value} holds {kind.split('/')[1].upper()} data under another file extension; "
                              f"rename it to {'.jpg' if kind == 'image/jpeg' else '.png'}")
        return path

    book["cover"] = image(raw.get("cover"), "cover")
    pages = raw.get("pages")
    if not isinstance(pages, list) or not pages:
        raise ConfigError("\"pages\" must be a list with at least one page")
    book["pages"] = []
    for number, entry in enumerate(pages, 1):
        if isinstance(entry, str):
            entry = {"image": entry}
        if not isinstance(entry, dict):
            raise ConfigError(f"page {number}: must be a file name or an object with \"image\"")
        for key in ("text", "label"):
            if not isinstance(entry.get(key, ""), str):
                raise ConfigError(f"page {number}: \"{key}\" must be text")
        book["pages"].append({
            "path": image(entry.get("image"), f"page {number}"),
            "text": " ".join(entry.get("text", "").split()),
            "label": entry.get("label", "").strip(),
        })
    cover_data = book["cover"].read_bytes()
    for number, page in enumerate(book["pages"], 1):
        if page["path"] == book["cover"] or (page["path"].stat().st_size == len(cover_data)
                                             and page["path"].read_bytes() == cover_data):
            raise ConfigError(f"page {number} is the cover image; it goes into the book once, as the cover, "
                              "so take it out of \"pages\"")
    sizes = {}
    for number, page in enumerate(book["pages"], 1):
        sizes.setdefault(image_size(page["path"]), []).append(number)
    if len(sizes) > 1:
        listing = "; ".join(f"{w}x{h}: pages {', '.join(map(str, numbers[:6]))}{' ...' if len(numbers) > 6 else ''}"
                            for (w, h), numbers in sorted(sizes.items(), key=lambda item: -len(item[1])))
        raise ConfigError(f"the page images do not all have the same pixel size ({listing})")
    book["width"], book["height"] = next(iter(sizes))
    if book["orientation"] == "auto":
        book["orientation"] = "portrait" if book["height"] >= book["width"] else "landscape"
    book["cover_size"] = image_size(book["cover"])
    return book


def page_xhtml(book, number, image_name, title, alt):
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<!DOCTYPE html>\n'
        f'<html xmlns="http://www.w3.org/1999/xhtml" lang={quoteattr(book["language"])} xml:lang={quoteattr(book["language"])} dir="{book["direction"]}">\n'
        '<head>\n'
        '  <meta charset="UTF-8"/>\n'
        f'  <title>{escape(title)}</title>\n'
        f'  <meta name="viewport" content="width={book["width"]}, height={book["height"]}"/>\n'
        '  <link rel="stylesheet" type="text/css" href="style.css"/>\n'
        '</head>\n'
        '<body>\n'
        f'  <div class="page" id="page-{number:04d}">\n'
        f'    <img src="images/{image_name}" alt={quoteattr(alt)} width="{book["width"]}" height="{book["height"]}"/>\n'
        '  </div>\n'
        '</body>\n'
        '</html>\n'
    )


def build(book, output, modified=None):
    """Write the EPUB. Returns the list of archive names in the order they were written."""
    modified = modified or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", modified):
        raise ConfigError("--modified must look like 2026-03-15T12:00:00Z")
    width, height = book["width"], book["height"]
    css = (
        "html, body { margin: 0; padding: 0; }\n"
        f"body, .page {{ width: {width}px; height: {height}px; overflow: hidden; }}\n"
        f".page img {{ display: block; width: {width}px; height: {height}px; margin: 0; padding: 0; }}\n"
    )
    cover_name = "cover" + book["cover"].suffix.lower()
    manifest = ['    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
                '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
                '    <item id="css" href="style.css" media-type="text/css"/>',
                f'    <item id="cover-image" href="images/{cover_name}" media-type="{MEDIA_TYPES[book["cover"].suffix.lower()]}" properties="cover-image"/>']
    spine, files, toc = [], [], []
    for number, page in enumerate(book["pages"], 1):
        suffix = page["path"].suffix.lower()
        image_name, page_name = f"page-{number:04d}{suffix}", f"page-{number:04d}.xhtml"
        title = page["label"] or f"Page {number}"
        manifest.append(f'    <item id="img-{number:04d}" href="images/{image_name}" media-type="{MEDIA_TYPES[suffix]}"/>')
        manifest.append(f'    <item id="page-{number:04d}" href="{page_name}" media-type="application/xhtml+xml"/>')
        spine.append(f'    <itemref idref="page-{number:04d}" properties="rendition:page-spread-center"/>')
        files.append((f"OEBPS/{page_name}", page_xhtml(book, number, image_name, title, page["text"] or title).encode("utf-8")))
        files.append((f"OEBPS/images/{image_name}", page["path"].read_bytes()))
        if page["label"]:
            toc.append((page["label"], page_name))
    if not toc:
        toc.append(("Start", "page-0001.xhtml"))

    metadata = [f'    <dc:identifier id="book-id">{escape(book["identifier"])}</dc:identifier>',
                f'    <dc:title>{escape(book["title"])}</dc:title>',
                f'    <dc:creator>{escape(book["author"])}</dc:creator>',
                f'    <dc:language>{escape(book["language"])}</dc:language>']
    for tag in ("publisher", "description", "date"):
        if book[tag]:
            metadata.append(f'    <dc:{tag}>{escape(book[tag])}</dc:{tag}>')
    metadata += [f'    <meta property="dcterms:modified">{modified}</meta>',
                 '    <meta property="rendition:layout">pre-paginated</meta>',
                 '    <meta property="rendition:spread">none</meta>']
    if book["orientation"] != "unlocked":
        metadata.append(f'    <meta property="rendition:orientation">{book["orientation"]}</meta>')
    metadata += ['    <meta name="fixed-layout" content="true"/>',
                 f'    <meta name="original-resolution" content="{width}x{height}"/>']
    if book["book_type"]:
        metadata.append(f'    <meta name="book-type" content="{book["book_type"]}"/>')
    opf = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"\n'
        '         prefix="rendition: http://www.idpf.org/vocab/rendition/#">\n'
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n' + "\n".join(metadata) + "\n  </metadata>\n"
        "  <manifest>\n" + "\n".join(manifest) + "\n  </manifest>\n"
        '  <spine toc="ncx" page-progression-direction="' + book["direction"] + '">\n' + "\n".join(spine) + "\n  </spine>\n"
        "</package>\n"
    )
    nav = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<!DOCTYPE html>\n'
        f'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang={quoteattr(book["language"])} xml:lang={quoteattr(book["language"])} dir="{book["direction"]}">\n'
        '<head>\n  <meta charset="UTF-8"/>\n'
        f'  <title>{escape(book["title"])}</title>\n</head>\n<body>\n'
        '  <nav epub:type="toc" id="toc">\n    <ol>\n'
        + "".join(f'      <li><a href="{href}">{escape(label)}</a></li>\n' for label, href in toc)
        + "    </ol>\n  </nav>\n</body>\n</html>\n"
    )
    ncx = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n'
        f'  <head>\n    <meta name="dtb:uid" content={quoteattr(book["identifier"])}/>\n    <meta name="dtb:depth" content="1"/>\n'
        '    <meta name="dtb:totalPageCount" content="0"/>\n    <meta name="dtb:maxPageNumber" content="0"/>\n  </head>\n'
        f'  <docTitle><text>{escape(book["title"])}</text></docTitle>\n  <navMap>\n'
        + "".join(f'    <navPoint id="nav-{order}" playOrder="{order}">\n      <navLabel><text>{escape(label)}</text></navLabel>\n'
                  f'      <content src="{href}"/>\n    </navPoint>\n' for order, (label, href) in enumerate(toc, 1))
        + "  </navMap>\n</ncx>\n"
    )
    entries = [("META-INF/container.xml", CONTAINER.encode("utf-8")), ("OEBPS/content.opf", opf.encode("utf-8")),
               ("OEBPS/nav.xhtml", nav.encode("utf-8")), ("OEBPS/toc.ncx", ncx.encode("utf-8")),
               ("OEBPS/style.css", css.encode("utf-8")), (f"OEBPS/images/{cover_name}", book["cover"].read_bytes())] + files
    output = pathlib.Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    stamp = (1980, 1, 1, 0, 0, 0)       # fixed, so the same input gives the same file
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr(zipfile.ZipInfo("mimetype", stamp), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        for name, data in entries:
            archive.writestr(zipfile.ZipInfo(name, stamp), data, compress_type=zipfile.ZIP_DEFLATED)
    return ["mimetype"] + [name for name, _ in entries]


def verify(epub_path):
    """Open an EPUB made by this script and check that it is consistent. Returns (problems, facts).

    Consistent means: every entry can be read back and its checksum matches; "mimetype" is first and
    stored; rendition:layout is pre-paginated, and original-resolution, the modification time, the
    identifier, the title, the language and the author are there; the manifest and the files in the
    archive are the same set; there is one navigation document and one cover image, and the cover is
    not a page; every page is well-formed, has a viewport that matches the original resolution, shows
    one image that is in the archive and gives it alternative text; every image holds PNG or JPEG
    data as its media type says; the navigation files (nav.xhtml and toc.ncx) are well-formed and
    link only to files in the manifest. The other layout fields are not checked. It does not look
    at the pictures and it is not EPUBCheck. Damage that stops the check is reported as a problem:
    this function does not raise."""
    try:
        return _verify(epub_path)
    except Exception as error:      # damage can surface as any error type; none may end in a traceback
        return [f"the file could not be checked: it is damaged, or it was not made by this script "
                f"({type(error).__name__}: {error})"], {}


def _verify(epub_path):
    problems, facts = [], {}
    try:
        archive = zipfile.ZipFile(epub_path)
    except (OSError, zipfile.BadZipFile, NotImplementedError, RuntimeError, ValueError) as error:
        return [f"not a readable EPUB file ({error})"], facts
    with archive:
        infos = archive.infolist()
        names = [info.filename for info in infos]
        try:
            damaged = archive.testzip()      # reads every entry and compares its checksum
        except (zipfile.BadZipFile, zlib.error, OSError, EOFError, ValueError, NotImplementedError, RuntimeError) as error:
            damaged = f"an entry ({error})"
        if damaged:
            return [f"{damaged} is damaged and cannot be read back"], facts
        if not infos or names[0] != "mimetype":
            problems.append("the first entry is not \"mimetype\"")
        elif infos[0].compress_type != zipfile.ZIP_STORED or archive.read("mimetype") != b"application/epub+zip":
            problems.append("\"mimetype\" must be stored uncompressed and hold exactly application/epub+zip")
        try:
            container = ET.fromstring(archive.read("META-INF/container.xml"))
            opf_name = container.find(".//{urn:oasis:names:tc:opendocument:xmlns:container}rootfile").get("full-path")
            package = ET.fromstring(archive.read(opf_name))
        except (KeyError, AttributeError, ET.ParseError) as error:
            return problems + [f"the package document cannot be found or read ({error})"], facts
        folder = opf_name.rsplit("/", 1)[0] + "/" if "/" in opf_name else ""
        properties = {meta.get("property"): (meta.text or "") for meta in package.iterfind(".//opf:meta[@property]", OPF_NS)}
        named = {meta.get("name"): meta.get("content") for meta in package.iterfind(".//opf:meta[@name]", OPF_NS)}
        if properties.get("rendition:layout") != "pre-paginated":
            problems.append("rendition:layout is not pre-paginated")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", properties.get("dcterms:modified", "")):
            problems.append("dcterms:modified is missing or not in the form 2026-03-15T12:00:00Z")
        for tag in ("identifier", "title", "language", "creator"):
            if not (package.findtext(f".//dc:{tag}", "", OPF_NS) or "").strip():
                problems.append(f"dc:{tag} is missing")
        resolution = re.fullmatch(r"(\d+)x(\d+)", named.get("original-resolution") or "")
        if not resolution:
            problems.append("original-resolution is missing")
        items = {item.get("id"): item for item in package.iterfind(".//opf:manifest/opf:item", OPF_NS)}
        if any(not item.get("href") for item in items.values()):
            problems.append("a manifest item has no href")
        items = {key: item for key, item in items.items() if item.get("href")}
        for item in items.values():
            if folder + item.get("href") not in names:
                problems.append(f"the manifest lists {item.get('href')}, which is not in the file")
        listed = {folder + item.get("href") for item in items.values()}
        for name in names:
            if name.endswith("/") or name in ("mimetype", "META-INF/container.xml", opf_name):
                continue
            if not name.startswith(folder) or not folder:
                if name not in listed:
                    problems.append(f"{name} is in the file but is not part of the book")
            elif name not in listed:
                problems.append(f"{name} is in the file but not in the manifest")
        if sum(1 for item in items.values() if "nav" in (item.get("properties") or "").split()) != 1:
            problems.append("there must be exactly one navigation document")
        covers = [item for item in items.values() if "cover-image" in (item.get("properties") or "").split()]
        if len(covers) != 1 or not (covers[0].get("media-type") or "").startswith("image/"):
            problems.append("there must be exactly one cover image in the manifest")
        spine = [ref.get("idref") for ref in package.iterfind(".//opf:spine/opf:itemref", OPF_NS)]
        if not spine:
            problems.append("the spine is empty")
        if covers and covers[0].get("id") in spine:
            problems.append("the cover image must not be a page of its own in the spine")
        for idref in spine:
            item = items.get(idref)
            if item is None:
                problems.append(f"the spine names {idref}, which is not in the manifest")
                continue
            name = folder + item.get("href")
            if name not in names:
                continue
            try:
                page = ET.fromstring(archive.read(name))
            except ET.ParseError as error:
                problems.append(f"{item.get('href')} is not well-formed ({error})")
                continue
            xhtml = "{http://www.w3.org/1999/xhtml}"
            viewport = next((meta.get("content") or "" for meta in page.iter(f"{xhtml}meta") if meta.get("name") == "viewport"), "")
            size = re.fullmatch(r"width=(\d+), height=(\d+)", viewport)
            if not size:
                problems.append(f"{item.get('href')} has no viewport")
            elif resolution and size.groups() != resolution.groups():
                problems.append(f"{item.get('href')}: viewport {viewport} differs from original-resolution")
            images = [img.get("src") for img in page.iter(f"{xhtml}img")]
            if len(images) != 1:
                problems.append(f"{item.get('href')} must show exactly one image")
            elif not images[0]:
                problems.append(f"{item.get('href')}: the image has no src")
            elif folder + images[0] not in names:
                problems.append(f"{item.get('href')} shows {images[0]}, which is not in the file")
            elif covers and images[0] == covers[0].get("href"):
                problems.append(f"{item.get('href')} shows the cover image; the cover must not be repeated as a page")
            if any(not (img.get("alt") or "").strip() for img in page.iter(f"{xhtml}img")):
                problems.append(f"{item.get('href')}: the image has no alternative text")
        # The other files: images hold what their media type says; the navigation files (nav.xhtml and
        # toc.ncx) are well-formed and link only to files in the manifest.
        hrefs = {item.get("href") for item in items.values()}
        for item in items.values():
            name, kind = folder + item.get("href"), item.get("media-type") or ""
            if name not in names or item.get("id") in spine:
                continue
            if kind.startswith("image/"):
                if image_kind(archive.read(name)[:8]) != kind:
                    problems.append(f"{item.get('href')} does not hold the kind of image its media type says ({kind})")
            elif kind in ("application/xhtml+xml", "application/x-dtbncx+xml"):
                try:
                    document = ET.fromstring(archive.read(name))
                except ET.ParseError as error:
                    problems.append(f"{item.get('href')} is not well-formed ({error})")
                    continue
                if "nav" in (item.get("properties") or "").split():
                    targets = [link.get("href") for link in document.iter("{http://www.w3.org/1999/xhtml}a")]
                else:
                    targets = [content.get("src") for content in document.iter("{http://www.daisy.org/z3986/2005/ncx/}content")]
                for target in targets:
                    target = (target or "").split("#")[0]
                    if target and target not in hrefs:
                        problems.append(f"{item.get('href')} links to {target}, which is not in the manifest")
        facts = {"pages": len(spine), "resolution": named.get("original-resolution"), "layout": properties.get("rendition:layout"),
                 "orientation": properties.get("rendition:orientation", "unlocked"),
                 "direction": package.find(".//opf:spine", OPF_NS).get("page-progression-direction", "default"), "book_type": named.get("book-type"),
                 "bytes": sum(info.file_size for info in infos), "title": package.findtext(".//dc:title", "", OPF_NS)}
    return problems, facts


def report(path, problems, facts):
    if facts:
        megabytes = pathlib.Path(path).stat().st_size / (1024 * 1024)
        print(f"Book: {facts['title']}")
        print(f"Pages: {facts['pages']}, page size {facts['resolution']}, orientation {facts['orientation']}, direction {facts['direction']}, "
              f"book type {facts['book_type'] or 'not set'}, file size {megabytes:.1f} MB")
    for problem in problems:
        print(f"PROBLEM  {problem}")
    if problems:
        print(f"RESULT: {len(problems)} problem{'s' if len(problems) != 1 else ''}. The file is not consistent.")
        return 1
    print("RESULT: the file is consistent. Still to do: EPUBCheck, and the shop's previewer at a real device size.")
    return 0


def main(argv=None):
    utf8_stdout()
    parser = argparse.ArgumentParser(description="Build a fixed-layout EPUB 3 picture book from one image per page.")
    parser.add_argument("--config", help="JSON file that describes the book")
    parser.add_argument("--output", help="EPUB file to write")
    parser.add_argument("--verify", metavar="EPUB", help="check an EPUB made by this script, without building")
    parser.add_argument("--modified", help="modification time to write, for example 2026-03-15T12:00:00Z (default: now)")
    args = parser.parse_args(argv)

    if args.verify:
        if args.config or args.output:
            print("Use --verify on its own.", file=sys.stderr)
            return 2
        problems, facts = verify(args.verify)
        return report(args.verify, problems, facts)
    if not args.config or not args.output:
        print("Pass --config and --output, or --verify.", file=sys.stderr)
        return 2
    try:
        book = load_config(args.config)
        output = pathlib.Path(args.output).resolve()
        inputs = [pathlib.Path(args.config).resolve(), book["cover"]] + [page["path"] for page in book["pages"]]
        if any(output == path or same_file(output, path) for path in inputs):
            raise ConfigError("the output path is one of the input files; choose another name for the EPUB")
        build(book, args.output, args.modified)
    except ConfigError as error:
        print(f"Not built: {error}", file=sys.stderr)
        return 2
    except OSError as error:
        print(f"Not built: the output file could not be written ({error.strerror or error}): {args.output}", file=sys.stderr)
        return 2
    print(f"Wrote {args.output}")
    if book["cover_size"][0] * book["height"] != book["cover_size"][1] * book["width"]:
        print(f"Note: the cover is {book['cover_size'][0]}x{book['cover_size'][1]}, a different shape from the pages "
              f"({book['width']}x{book['height']}).")
    without_text = sum(1 for page in book["pages"] if not page["text"])
    if without_text == len(book["pages"]):
        print("Note: no page has \"text\", so each image has only its label or page number as alternative text.")
    elif without_text:
        print(f"Note: {without_text} of {len(book['pages'])} pages {'has' if without_text == 1 else 'have'} no \"text\"; "
              f"{'its' if without_text == 1 else 'their'} alternative text is the label or the page number.")
    problems, facts = verify(args.output)
    return report(args.output, problems, facts)


if __name__ == "__main__":
    sys.exit(main())
